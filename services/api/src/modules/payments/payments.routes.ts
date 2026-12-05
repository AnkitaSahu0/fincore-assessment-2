import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/database.js';
import { requireAuth, requireRoles } from '../../middleware/auth.js';
import { sendSuccess } from '../../middleware/context.js';
import { signWebhookPayload, verifyWebhookSignature } from '../../utils/crypto.js';
import {
  ConflictError,
  ForbiddenError,
  InvalidSignatureError,
  NotFoundError,
  ValidationError,
} from '../../utils/errors.js';
import { metrics } from '../../utils/logger.js';
import { formatUnitsToMoney, parseDbNumeric, parseMoneyToUnits } from '../../utils/money.js';
import { recordAudit } from '../audit/audit.service.js';
import { ensureSystemAccounts, postDoubleEntryTransaction, type Currency } from '../ledger/ledger.service.js';
import { dispatchSandboxNotification } from '../notifications/notifications.service.js';

export const paymentsRouter = Router();

const createIntentSchema = z.object({
  walletId: z.string().uuid(),
  amount: z.string().regex(/^\d+(\.\d{1,4})?$/),
  description: z.string().max(180).default('Sandbox card top-up'),
});

paymentsRouter.get('/intents', requireAuth, async (req, res, next) => {
  try {
    const isStaff = ['support_agent', 'operations_analyst', 'finance_admin', 'platform_admin'].includes(
      req.user!.role,
    );
    const rows = await query(
      `SELECT id, user_id, wallet_id, provider, provider_intent_id, amount::text, currency,
              status, refunded_amount::text, ledger_transaction_id, metadata, created_at
       FROM payment_intents
       ${isStaff ? '' : 'WHERE user_id = $1'}
       ORDER BY created_at DESC
       LIMIT 50`,
      isStaff ? [] : [req.user!.id],
    );
    sendSuccess(req, res, 200, rows.rows);
  } catch (err) {
    next(err);
  }
});

paymentsRouter.post('/intents', requireAuth, async (req, res, next) => {
  try {
    const parsed = createIntentSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError('Invalid payment intent payload', parsed.error.flatten());
    }
    const { walletId, amount, description } = parsed.data;
    const units = parseMoneyToUnits(amount);
    if (units <= 0n || units > parseMoneyToUnits('50000.0000')) {
      throw new ValidationError('Payment intent amount must be between 0.0001 and 50,000.0000');
    }

    const walletRes = await query<{ id: string; user_id: string; currency: Currency }>(
      `SELECT id, user_id, currency FROM wallets WHERE id = $1`,
      [walletId],
    );
    const wallet = walletRes.rows[0];
    if (!wallet) throw new NotFoundError('Wallet');
    if (wallet.user_id !== req.user!.id) throw new ForbiddenError('Cannot create intent for another user wallet');

    const providerIntentId = `pi_sbx_${crypto.randomBytes(8).toString('hex')}`;
    const created = await query<{ id: string }>(
      `INSERT INTO payment_intents (user_id, wallet_id, provider, provider_intent_id, amount, currency, status, metadata)
       VALUES ($1, $2, 'SANDBOX_PAY', $3, $4, $5, 'REQUIRES_CONFIRMATION', $6::jsonb)
       RETURNING id`,
      [
        req.user!.id,
        wallet.id,
        providerIntentId,
        formatUnitsToMoney(units),
        wallet.currency,
        JSON.stringify({ description }),
      ],
    );

    sendSuccess(req, res, 201, {
      id: created.rows[0].id,
      providerIntentId,
      walletId: wallet.id,
      amount: formatUnitsToMoney(units),
      currency: wallet.currency,
      status: 'REQUIRES_CONFIRMATION',
    });
  } catch (err) {
    next(err);
  }
});

paymentsRouter.post('/intents/:id/confirm', requireAuth, async (req, res, next) => {
  try {
    const simulateFailure = Boolean(req.body?.simulateFailure);
    const result = await withTransaction(async (client) => {
      const piRes = await client.query<{
        id: string;
        user_id: string;
        wallet_id: string;
        provider_intent_id: string;
        amount: string;
        currency: Currency;
        status: string;
      }>(`SELECT * FROM payment_intents WHERE id = $1 FOR UPDATE`, [req.params.id]);
      const pi = piRes.rows[0];
      if (!pi) throw new NotFoundError('Payment intent');
      if (pi.user_id !== req.user!.id) throw new ForbiddenError('Not your payment intent');
      if (pi.status !== 'REQUIRES_CONFIRMATION') {
        throw new ConflictError('INVALID_INTENT_STATE', `Payment intent is already ${pi.status}`);
      }

      if (simulateFailure) {
        await client.query(
          `UPDATE payment_intents SET status = 'FAILED', updated_at = NOW() WHERE id = $1`,
          [pi.id],
        );
        return { id: pi.id, providerIntentId: pi.provider_intent_id, status: 'FAILED' };
      }

      const walletRes = await client.query<{ account_id: string }>(
        `SELECT account_id FROM wallets WHERE id = $1`,
        [pi.wallet_id],
      );
      const sys = await ensureSystemAccounts(client, pi.currency);
      const ledgerTx = await postDoubleEntryTransaction(client, {
        txType: 'PAYMENT',
        status: 'SETTLED',
        currency: pi.currency,
        description: `Sandbox payment intent ${pi.provider_intent_id}`,
        correlationId: req.requestId,
        createdBy: req.user!.id,
        entries: [
          { accountId: sys.settlementId, entryType: 'DEBIT', amountUnits: parseDbNumeric(pi.amount) },
          { accountId: walletRes.rows[0].account_id, entryType: 'CREDIT', amountUnits: parseDbNumeric(pi.amount) },
        ],
      });

      await client.query(
        `UPDATE payment_intents SET status = 'SUCCEEDED', ledger_transaction_id = $2, updated_at = NOW() WHERE id = $1`,
        [pi.id, ledgerTx.transactionId],
      );

      await recordAudit(
        {
          actorUserId: req.user!.id,
          actorRole: req.user!.role,
          action: 'PAYMENT_INTENT_SUCCEEDED',
          resourceType: 'payment_intent',
          resourceId: pi.id,
          requestId: req.requestId,
          ipAddress: req.ip,
          metadata: { providerIntentId: pi.provider_intent_id, amount: pi.amount, currency: pi.currency },
        },
        client,
      );

      return {
        id: pi.id,
        providerIntentId: pi.provider_intent_id,
        status: 'SUCCEEDED',
        ledgerReference: ledgerTx.referenceCode,
      };
    });

    sendSuccess(req, res, 200, result);
  } catch (err) {
    next(err);
  }
});

// Refund (full or partial) via offsetting double-entry ledger transaction
paymentsRouter.post(
  '/intents/:id/refund',
  requireAuth,
  requireRoles('support_agent', 'operations_analyst', 'finance_admin', 'platform_admin'),
  async (req, res, next) => {
    try {
      const amountStr = typeof req.body?.amount === 'string' ? req.body.amount : null;
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : 'Customer requested refund';

      const result = await withTransaction(async (client) => {
        const piRes = await client.query<{
          id: string;
          wallet_id: string;
          provider_intent_id: string;
          amount: string;
          refunded_amount: string;
          currency: Currency;
          status: string;
        }>(`SELECT * FROM payment_intents WHERE id = $1 FOR UPDATE`, [req.params.id]);
        const pi = piRes.rows[0];
        if (!pi) throw new NotFoundError('Payment intent');
        if (!['SUCCEEDED', 'PARTIALLY_REFUNDED'].includes(pi.status)) {
          throw new ConflictError('REFUND_NOT_ALLOWED', `Cannot refund intent in status ${pi.status}`);
        }

        const totalUnits = parseDbNumeric(pi.amount);
        const alreadyRefunded = parseDbNumeric(pi.refunded_amount);
        const remaining = totalUnits - alreadyRefunded;
        const refundUnits = amountStr ? parseMoneyToUnits(amountStr) : remaining;

        if (refundUnits <= 0n || refundUnits > remaining) {
          throw new ValidationError(`Refund amount exceeds remaining refundable balance (${formatUnitsToMoney(remaining)})`);
        }

        const walletRes = await client.query<{ account_id: string }>(
          `SELECT account_id FROM wallets WHERE id = $1`,
          [pi.wallet_id],
        );
        const sys = await ensureSystemAccounts(client, pi.currency);
        const refundTx = await postDoubleEntryTransaction(client, {
          txType: 'REFUND',
          status: 'SETTLED',
          currency: pi.currency,
          description: `Refund for ${pi.provider_intent_id}: ${reason}`,
          correlationId: req.requestId,
          createdBy: req.user!.id,
          entries: [
            { accountId: walletRes.rows[0].account_id, entryType: 'DEBIT', amountUnits: refundUnits },
            { accountId: sys.settlementId, entryType: 'CREDIT', amountUnits: refundUnits },
          ],
        });

        const newRefunded = alreadyRefunded + refundUnits;
        const newStatus = newRefunded === totalUnits ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
        await client.query(
          `UPDATE payment_intents SET refunded_amount = $2, status = $3, updated_at = NOW() WHERE id = $1`,
          [pi.id, formatUnitsToMoney(newRefunded), newStatus],
        );

        await recordAudit(
          {
            actorUserId: req.user!.id,
            actorRole: req.user!.role,
            action: 'PAYMENT_REFUNDED',
            resourceType: 'payment_intent',
            resourceId: pi.id,
            requestId: req.requestId,
            ipAddress: req.ip,
            metadata: { refundAmount: formatUnitsToMoney(refundUnits), newStatus, referenceCode: refundTx.referenceCode },
          },
          client,
        );

        return {
          paymentIntentId: pi.id,
          status: newStatus,
          refundedAmount: formatUnitsToMoney(newRefunded),
          referenceCode: refundTx.referenceCode,
        };
      });

      sendSuccess(req, res, 200, result);
    } catch (err) {
      next(err);
    }
  },
);

const webhookSchema = z.object({
  eventId: z.string().min(4).max(128),
  eventType: z.enum(['payment_intent.succeeded', 'payment_intent.payment_failed', 'settlement.reported']),
  data: z.object({
    providerIntentId: z.string(),
    amount: z.string().regex(/^\d+(\.\d{1,4})?$/),
    currency: z.enum(['USD', 'EUR', 'GBP']),
    batchReference: z.string().optional(),
  }),
});

/**
 * Signed Sandbox Payment Webhook Receiver (Assessment 08 & Assessment 15).
 * Verifies HMAC-SHA256 signature, deduplicates by `provider_event_id`, and reconciles safely.
 */
paymentsRouter.post('/webhooks/sandbox', async (req, res, next) => {
  try {
    const rawPayload = req.rawBody ?? JSON.stringify(req.body);
    const sigHeader = req.headers['x-fincore-signature'] as string | undefined;
    const verification = verifyWebhookSignature(rawPayload, sigHeader);

    if (!verification.valid) {
      await recordAudit({
        action: 'WEBHOOK_SIGNATURE_INVALID',
        resourceType: 'webhook',
        resourceId: String(req.body?.eventId ?? 'unknown'),
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: {
          eventType: String(req.body?.eventType ?? 'unknown'),
          reason: verification.reason ?? 'Invalid signature',
        },
      });
      throw new InvalidSignatureError(verification.reason);
    }

    const parsed = webhookSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError('Invalid webhook payload', parsed.error.flatten());
    }
    const evt = parsed.data;

    const outcome = await withTransaction(async (client) => {
      // Idempotent deduplication via UNIQUE(provider_event_id)
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO webhook_events (provider, provider_event_id, event_type, signature_valid, payload, processing_status, processed_at)
         VALUES ('SANDBOX_PAY', $1, $2, TRUE, $3::jsonb, 'PROCESSED', NOW())
         ON CONFLICT (provider_event_id) DO NOTHING
         RETURNING id`,
        [evt.eventId, evt.eventType, JSON.stringify(evt)],
      );

      if (inserted.rowCount === 0) {
        metrics.webhooksDeduplicated += 1;
        return { deduplicated: true, eventId: evt.eventId, action: 'DUPLICATE_IGNORED' };
      }

      metrics.webhooksProcessed += 1;
      const piRes = await client.query<{
        id: string;
        user_id: string;
        wallet_id: string;
        provider_intent_id: string;
        amount: string;
        currency: Currency;
        status: string;
      }>(`SELECT * FROM payment_intents WHERE provider_intent_id = $1 FOR UPDATE`, [evt.data.providerIntentId]);

      const pi = piRes.rows[0];
      if (evt.eventType === 'payment_intent.succeeded' && pi && pi.status === 'REQUIRES_CONFIRMATION') {
        const walletRes = await client.query<{ account_id: string }>(
          `SELECT account_id FROM wallets WHERE id = $1`,
          [pi.wallet_id],
        );
        const sys = await ensureSystemAccounts(client, pi.currency);
        const ledgerTx = await postDoubleEntryTransaction(client, {
          txType: 'PAYMENT',
          status: 'SETTLED',
          currency: pi.currency,
          description: `Webhook-settled payment ${pi.provider_intent_id}`,
          correlationId: evt.eventId,
          createdBy: pi.user_id,
          entries: [
            { accountId: sys.settlementId, entryType: 'DEBIT', amountUnits: parseDbNumeric(pi.amount) },
            { accountId: walletRes.rows[0].account_id, entryType: 'CREDIT', amountUnits: parseDbNumeric(pi.amount) },
          ],
        });
        await client.query(
          `UPDATE payment_intents SET status = 'SUCCEEDED', ledger_transaction_id = $2, updated_at = NOW() WHERE id = $1`,
          [pi.id, ledgerTx.transactionId],
        );
      } else if (evt.eventType === 'payment_intent.payment_failed' && pi && pi.status === 'REQUIRES_CONFIRMATION') {
        await client.query(`UPDATE payment_intents SET status = 'FAILED', updated_at = NOW() WHERE id = $1`, [pi.id]);
      } else if (evt.eventType === 'settlement.reported') {
        const expectedUnits = pi ? parseDbNumeric(pi.amount) : 0n;
        const providerUnits = parseMoneyToUnits(evt.data.amount);
        const reconStatus = !pi
          ? 'MISSING_INTERNAL'
          : expectedUnits === providerUnits
            ? 'MATCHED'
            : 'MISMATCH_AMOUNT';
        await client.query(
          `INSERT INTO settlements (batch_reference, payment_intent_id, provider_event_id, expected_amount, provider_amount, currency, reconciliation_status, notes)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            evt.data.batchReference ?? `BATCH-${new Date().toISOString().slice(0, 10)}`,
            pi?.id ?? null,
            evt.eventId,
            formatUnitsToMoney(expectedUnits),
            formatUnitsToMoney(providerUnits),
            evt.data.currency,
            reconStatus,
            reconStatus === 'MATCHED' ? 'Auto-reconciled via signed webhook' : 'Variance flagged by webhook receiver',
          ],
        );
      }

      return { deduplicated: false, eventId: evt.eventId, action: 'PROCESSED' };
    });

    if (!outcome.deduplicated && evt.eventType === 'payment_intent.succeeded') {
      await dispatchSandboxNotification(`webhook-${evt.eventId}`, {
        channel: 'SMS',
        recipient: '+1-555-0100-SIMULATED',
        body: `Sandbox deposit ${evt.data.amount} ${evt.data.currency} settled (${evt.data.providerIntentId}).`,
        correlationId: evt.eventId,
      });
    }

    sendSuccess(req, res, 200, outcome);
  } catch (err) {
    next(err);
  }
});

// Helper endpoint for generating a signed test-mode webhook from the UI/demo
paymentsRouter.post('/webhooks/test-sign', requireAuth, async (req, res, next) => {
  try {
    const raw = JSON.stringify(req.body);
    const signature = signWebhookPayload(raw);
    sendSuccess(req, res, 200, { signature, rawPayload: raw });
  } catch (err) {
    next(err);
  }
});

paymentsRouter.get(
  '/webhooks/events',
  requireAuth,
  requireRoles('operations_analyst', 'finance_admin', 'platform_admin', 'support_agent'),
  async (req, res, next) => {
    try {
      const rows = await query(
        `SELECT id, provider, provider_event_id, event_type, signature_valid, processing_status, error_message, received_at
         FROM webhook_events ORDER BY received_at DESC LIMIT 50`,
      );
      sendSuccess(req, res, 200, rows.rows);
    } catch (err) {
      next(err);
    }
  },
);
