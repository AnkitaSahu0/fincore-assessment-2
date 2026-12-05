import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/database.js';
import { requireAuth, requireReauthMiddleware, requireRoles, verifyReauthGrant } from '../../middleware/auth.js';
import { sendSuccess } from '../../middleware/context.js';
import { evaluateTransferRisk, getTransferFeeQuote } from '../../utils/analyticsClient.js';
import { canonicalJsonHash } from '../../utils/crypto.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../utils/errors.js';
import { metrics } from '../../utils/logger.js';
import { formatUnitsToMoney, parseDbNumeric, parseMoneyToUnits } from '../../utils/money.js';
import { recordAudit } from '../audit/audit.service.js';
import {
  ensureSystemAccounts,
  postDoubleEntryTransaction,
  reverseLedgerTransaction,
  type Currency,
  type LedgerEntrySpec,
} from '../ledger/ledger.service.js';
import { dispatchSandboxNotification } from '../notifications/notifications.service.js';

export const transfersRouter = Router();

const createTransferSchema = z.object({
  sourceWalletId: z.string().uuid(),
  destinationWalletId: z.string().uuid().optional(),
  beneficiaryId: z.string().uuid().optional(),
  amount: z.string().regex(/^\d+(\.\d{1,4})?$/),
  memo: z.string().max(240).optional(),
  simulateFailure: z.boolean().optional(),
});

transfersRouter.get('/', requireAuth, async (req, res, next) => {
  try {
    const isStaff = ['support_agent', 'operations_analyst', 'finance_admin', 'platform_admin'].includes(
      req.user!.role,
    );
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const status = typeof req.query.status === 'string' ? req.query.status : null;

    const params: unknown[] = [];
    const conditions: string[] = [];
    if (!isStaff) {
      params.push(req.user!.id);
      conditions.push(`t.user_id = $${params.length}`);
    }
    if (status) {
      params.push(status);
      conditions.push(`t.status = $${params.length}`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    params.push(limit, offset);

    const rows = await query<{
      id: string;
      user_id: string;
      source_wallet_id: string;
      destination_wallet_id: string | null;
      beneficiary_id: string | null;
      amount: string;
      fee_amount: string;
      currency: string;
      status: string;
      memo: string | null;
      failure_reason: string | null;
      reference_code: string | null;
      created_at: string;
    }>(
      `SELECT t.id, t.user_id, t.source_wallet_id, t.destination_wallet_id, t.beneficiary_id,
              t.amount::text, t.fee_amount::text, t.currency, t.status, t.memo, t.failure_reason,
              lt.reference_code, t.created_at
       FROM transfers t
       LEFT JOIN ledger_transactions lt ON lt.id = t.ledger_transaction_id
       ${where}
       ORDER BY t.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );

    sendSuccess(req, res, 200, rows.rows, { limit, offset, count: rows.rows.length });
  } catch (err) {
    next(err);
  }
});

transfersRouter.post('/', requireAuth, async (req, res, next) => {
  try {
    const idempotencyKey = (req.headers['idempotency-key'] as string | undefined)?.trim();
    if (!idempotencyKey || idempotencyKey.length < 4) {
      throw new ValidationError('Idempotency-Key header (minimum 4 chars) is required for transfers');
    }

    const parsed = createTransferSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError('Invalid transfer payload', parsed.error.flatten());
    }
    const d = parsed.data;
    if (!d.destinationWalletId && !d.beneficiaryId) {
      throw new ValidationError('Either destinationWalletId or beneficiaryId must be provided');
    }

    const requestHash = canonicalJsonHash(d);

    // Check idempotency record first
    const existingIdem = await query<{
      request_hash: string;
      status_code: number;
      response_body: Record<string, unknown>;
    }>(
      `SELECT request_hash, status_code, response_body
       FROM idempotency_keys
       WHERE user_id = $1 AND idempotency_key = $2 AND route = 'POST:/transfers'`,
      [req.user!.id, idempotencyKey],
    );
    if (existingIdem.rows[0]) {
      if (existingIdem.rows[0].request_hash !== requestHash) {
        throw new ConflictError(
          'IDEMPOTENCY_KEY_REUSED',
          'Idempotency-Key was already used with a different transfer payload',
        );
      }
      res.status(existingIdem.rows[0].status_code).json({
        ...(existingIdem.rows[0].response_body as object),
        idempotentReplay: true,
        requestId: req.requestId,
      });
      return;
    }

    const amountUnits = parseMoneyToUnits(d.amount);
    if (amountUnits <= 0n) {
      throw new ValidationError('Transfer amount must be positive');
    }

    // High-value sensitive-action re-authentication (>= 5,000.0000)
    if (amountUnits >= parseMoneyToUnits('5000.0000')) {
      const reauthHeader = req.headers['x-reauth-token'] as string | undefined;
      await verifyReauthGrant(req.user!.id, reauthHeader, 'HIGH_VALUE_TRANSFER');
    }

    // Resolve source wallet and destination account
    const srcWalletRes = await query<{
      id: string;
      user_id: string;
      account_id: string;
      currency: Currency;
      daily_transfer_limit: string;
    }>(
      `SELECT id, user_id, account_id, currency, daily_transfer_limit::text FROM wallets WHERE id = $1`,
      [d.sourceWalletId],
    );
    const srcWallet = srcWalletRes.rows[0];
    if (!srcWallet) throw new NotFoundError('Source wallet');
    if (srcWallet.user_id !== req.user!.id) {
      throw new ForbiddenError('You do not own the source wallet');
    }

    if (amountUnits > parseDbNumeric(srcWallet.daily_transfer_limit)) {
      throw new ValidationError(
        `Transfer exceeds wallet daily limit of ${srcWallet.daily_transfer_limit} ${srcWallet.currency}`,
      );
    }

    let channel: 'INTERNAL' | 'EXTERNAL_SANDBOX' = 'INTERNAL';
    let destAccountId: string;
    let resolvedDestWalletId: string | null = null;

    if (d.destinationWalletId) {
      if (d.destinationWalletId === d.sourceWalletId) {
        throw new ValidationError('Source and destination wallets cannot be the same');
      }
      const dstRes = await query<{ id: string; account_id: string; currency: Currency }>(
        `SELECT id, account_id, currency FROM wallets WHERE id = $1`,
        [d.destinationWalletId],
      );
      if (!dstRes.rows[0]) throw new NotFoundError('Destination wallet');
      if (dstRes.rows[0].currency !== srcWallet.currency) {
        throw new ValidationError('Cross-currency transfers are not supported on this route');
      }
      destAccountId = dstRes.rows[0].account_id;
      resolvedDestWalletId = dstRes.rows[0].id;
    } else {
      const benRes = await query<{
        id: string;
        user_id: string;
        destination_type: 'INTERNAL_WALLET' | 'EXTERNAL_SANDBOX';
        target_account_number: string;
        currency: Currency;
      }>(
        `SELECT id, user_id, destination_type, target_account_number, currency FROM beneficiaries WHERE id = $1`,
        [d.beneficiaryId],
      );
      const ben = benRes.rows[0];
      if (!ben || ben.user_id !== req.user!.id) throw new NotFoundError('Beneficiary');
      if (ben.currency !== srcWallet.currency) {
        throw new ValidationError(`Beneficiary currency (${ben.currency}) mismatches wallet (${srcWallet.currency})`);
      }

      if (ben.destination_type === 'INTERNAL_WALLET') {
        const targetAcct = await query<{ id: string; wallet_id: string }>(
          `SELECT a.id, w.id AS wallet_id FROM accounts a JOIN wallets w ON w.account_id = a.id WHERE a.account_number = $1`,
          [ben.target_account_number],
        );
        if (!targetAcct.rows[0]) throw new NotFoundError('Beneficiary internal wallet');
        destAccountId = targetAcct.rows[0].id;
        resolvedDestWalletId = targetAcct.rows[0].wallet_id;
      } else {
        channel = 'EXTERNAL_SANDBOX';
        destAccountId = ''; // Assigned inside transaction via ensureSystemAccounts
      }
    }

    const feeQuote = await getTransferFeeQuote(formatUnitsToMoney(amountUnits), srcWallet.currency, channel);
    const feeUnits = parseMoneyToUnits(feeQuote.feeAmount);

    // Recent user transfers for Python risk analytics scoring
    const recentRes = await query<{ amount: string; created_at: string }>(
      `SELECT amount::text, created_at FROM transfers WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [req.user!.id],
    );
    const recentBenRes = await query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM beneficiaries WHERE user_id = $1 AND created_at > NOW() - INTERVAL '24 hours'`,
      [req.user!.id],
    );

    const riskEval = await evaluateTransferRisk({
      userId: req.user!.id,
      proposedAmount: formatUnitsToMoney(amountUnits),
      currency: srcWallet.currency,
      channel,
      recentTransactions: recentRes.rows.map((r) => ({
        amount: r.amount,
        created_at: new Date(r.created_at).toISOString(),
        channel,
      })),
      newBeneficiariesLast24h: Number(recentBenRes.rows[0]?.cnt ?? 0),
    });

    if (d.simulateFailure) {
      const failedResult = await withTransaction(async (client) => {
        const tRes = await client.query<{ id: string }>(
          `INSERT INTO transfers (user_id, source_wallet_id, destination_wallet_id, beneficiary_id, amount, fee_amount, currency, status, idempotency_key, failure_reason, memo)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'FAILED', $8, 'Simulated clearing failure', $9)
           RETURNING id`,
          [
            req.user!.id,
            srcWallet.id,
            resolvedDestWalletId,
            d.beneficiaryId ?? null,
            formatUnitsToMoney(amountUnits),
            feeQuote.feeAmount,
            srcWallet.currency,
            idempotencyKey,
            d.memo ?? null,
          ],
        );
        const body = {
          success: true,
          data: {
            transferId: tRes.rows[0].id,
            status: 'FAILED',
            amount: formatUnitsToMoney(amountUnits),
            feeAmount: feeQuote.feeAmount,
            currency: srcWallet.currency,
            failureReason: 'Simulated clearing failure',
            riskEvaluation: riskEval,
          },
          error: null,
          meta: null,
        };
        await client.query(
          `INSERT INTO idempotency_keys (user_id, idempotency_key, route, request_hash, status_code, response_body)
           VALUES ($1, $2, 'POST:/transfers', $3, 201, $4::jsonb)`,
          [req.user!.id, idempotencyKey, requestHash, JSON.stringify(body)],
        );
        return body;
      });
      metrics.transfersRejected += 1;
      res.status(201).json({ ...failedResult, requestId: req.requestId });
      return;
    }

    const committed = await withTransaction(async (client) => {
      // Re-check idempotency inside transaction lock
      const sys = await ensureSystemAccounts(client, srcWallet.currency);
      const finalDestAcctId = channel === 'EXTERNAL_SANDBOX' ? sys.settlementId : destAccountId;

      const entries: LedgerEntrySpec[] = [
        { accountId: srcWallet.account_id, entryType: 'DEBIT', amountUnits },
        { accountId: finalDestAcctId, entryType: 'CREDIT', amountUnits },
      ];
      if (feeUnits > 0n) {
        entries.push({ accountId: srcWallet.account_id, entryType: 'DEBIT', amountUnits: feeUnits });
        entries.push({ accountId: sys.feeId, entryType: 'CREDIT', amountUnits: feeUnits });
      }

      const ledgerTx = await postDoubleEntryTransaction(client, {
        txType: 'TRANSFER',
        status: 'SETTLED',
        currency: srcWallet.currency,
        description: d.memo ? `Transfer: ${d.memo}` : `${channel} transfer`,
        correlationId: req.requestId,
        createdBy: req.user!.id,
        entries,
      });

      const transferRes = await client.query<{ id: string }>(
        `INSERT INTO transfers
           (user_id, source_wallet_id, destination_wallet_id, beneficiary_id, ledger_transaction_id,
            amount, fee_amount, currency, status, idempotency_key, memo)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'SETTLED', $9, $10)
         RETURNING id`,
        [
          req.user!.id,
          srcWallet.id,
          resolvedDestWalletId,
          d.beneficiaryId ?? null,
          ledgerTx.transactionId,
          formatUnitsToMoney(amountUnits),
          feeQuote.feeAmount,
          srcWallet.currency,
          idempotencyKey,
          d.memo ?? null,
        ],
      );

      if (riskEval.riskScore >= 25) {
        await client.query(
          `INSERT INTO risk_alerts (user_id, transfer_id, risk_score, severity, flags, disclaimer, status)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, 'OPEN')`,
          [
            req.user!.id,
            transferRes.rows[0].id,
            riskEval.riskScore,
            riskEval.severity,
            JSON.stringify(riskEval.flags),
            riskEval.disclaimer,
          ],
        );
      }

      await recordAudit(
        {
          actorUserId: req.user!.id,
          actorRole: req.user!.role,
          action: 'TRANSFER_SETTLED',
          resourceType: 'transfer',
          resourceId: transferRes.rows[0].id,
          requestId: req.requestId,
          ipAddress: req.ip,
          metadata: {
            amount: formatUnitsToMoney(amountUnits),
            feeAmount: feeQuote.feeAmount,
            currency: srcWallet.currency,
            referenceCode: ledgerTx.referenceCode,
            riskScore: riskEval.riskScore,
          },
        },
        client,
      );

      const responseBody = {
        success: true,
        data: {
          transferId: transferRes.rows[0].id,
          referenceCode: ledgerTx.referenceCode,
          ledgerTransactionId: ledgerTx.transactionId,
          status: 'SETTLED',
          amount: formatUnitsToMoney(amountUnits),
          feeAmount: feeQuote.feeAmount,
          currency: srcWallet.currency,
          riskEvaluation: riskEval,
        },
        error: null,
        meta: null,
      };

      await client.query(
        `INSERT INTO idempotency_keys (user_id, idempotency_key, route, request_hash, status_code, response_body)
         VALUES ($1, $2, 'POST:/transfers', $3, 201, $4::jsonb)`,
        [req.user!.id, idempotencyKey, requestHash, JSON.stringify(responseBody)],
      );

      return responseBody;
    });

    metrics.transfersCommitted += 1;
    await dispatchSandboxNotification(`transfer-${committed.data.transferId}`, {
      userId: req.user!.id,
      channel: 'EMAIL',
      recipient: req.user!.email,
      subject: `Simulated Transfer Settled (${committed.data.referenceCode})`,
      body: `Your simulated transfer of ${committed.data.amount} ${committed.data.currency} (fee ${committed.data.feeAmount}) has settled.`,
      correlationId: req.requestId,
    });

    res.status(201).json({ ...committed, requestId: req.requestId });
  } catch (err) {
    metrics.transfersRejected += 1;
    next(err);
  }
});

// Reverse a settled transfer (Finance/Ops Admin + Reauth)
transfersRouter.post(
  '/:transferId/reverse',
  requireAuth,
  requireRoles('operations_analyst', 'finance_admin', 'platform_admin'),
  requireReauthMiddleware('TRANSFER_REVERSE'),
  async (req, res, next) => {
    try {
      const reason = z.string().min(3).max(200).parse(req.body?.reason ?? 'Administrative reversal');
      const result = await withTransaction(async (client) => {
        const tRes = await client.query<{
          id: string;
          status: string;
          ledger_transaction_id: string | null;
        }>(`SELECT id, status, ledger_transaction_id FROM transfers WHERE id = $1 FOR UPDATE`, [
          req.params.transferId,
        ]);
        const transfer = tRes.rows[0];
        if (!transfer) throw new NotFoundError('Transfer');
        if (transfer.status !== 'SETTLED' || !transfer.ledger_transaction_id) {
          throw new ConflictError('TRANSFER_NOT_REVERSIBLE', `Transfer in status ${transfer.status} cannot be reversed`);
        }

        const reversal = await reverseLedgerTransaction(
          client,
          transfer.ledger_transaction_id,
          reason,
          req.user!.id,
          req.requestId,
        );

        await client.query(`UPDATE transfers SET status = 'REVERSED', updated_at = NOW() WHERE id = $1`, [
          transfer.id,
        ]);

        await recordAudit(
          {
            actorUserId: req.user!.id,
            actorRole: req.user!.role,
            action: 'TRANSFER_REVERSED',
            resourceType: 'transfer',
            resourceId: transfer.id,
            requestId: req.requestId,
            ipAddress: req.ip,
            metadata: { reason, reversalReference: reversal.referenceCode },
          },
          client,
        );

        return { transferId: transfer.id, status: 'REVERSED', reversal };
      });

      sendSuccess(req, res, 200, result);
    } catch (err) {
      next(err);
    }
  },
);
