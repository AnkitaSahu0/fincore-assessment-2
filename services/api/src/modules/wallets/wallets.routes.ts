import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/database.js';
import { requireAuth, requireReauthMiddleware, requireRoles } from '../../middleware/auth.js';
import { sendSuccess } from '../../middleware/context.js';
import { ForbiddenError, NotFoundError, ValidationError } from '../../utils/errors.js';
import { parseMoneyToUnits } from '../../utils/money.js';
import { recordAudit } from '../audit/audit.service.js';
import { ensureSystemAccounts, postDoubleEntryTransaction, type Currency } from '../ledger/ledger.service.js';

export const walletsRouter = Router();

const createWalletSchema = z.object({
  label: z.string().min(2).max(80),
  currency: z.enum(['USD', 'EUR', 'GBP']),
  dailyTransferLimit: z.string().regex(/^\d+(\.\d{1,4})?$/).default('25000.0000'),
});

const fundWalletSchema = z.object({
  amount: z.string().regex(/^\d+(\.\d{1,4})?$/),
  description: z.string().max(160).default('Simulated sandbox top-up'),
});

const createBeneficiarySchema = z.object({
  name: z.string().min(2).max(120),
  destinationType: z.enum(['INTERNAL_WALLET', 'EXTERNAL_SANDBOX']),
  targetAccountNumber: z.string().min(4).max(32),
  bankName: z.string().min(2).max(120).default('FinCore Simulated Bank'),
  currency: z.enum(['USD', 'EUR', 'GBP']),
});

walletsRouter.get('/', requireAuth, async (req, res, next) => {
  try {
    const isStaff = ['support_agent', 'operations_analyst', 'finance_admin', 'platform_admin'].includes(
      req.user!.role,
    );
    const targetUserId = isStaff && typeof req.query.userId === 'string' ? req.query.userId : req.user!.id;

    const rows = await query<{
      id: string;
      user_id: string;
      account_id: string;
      account_number: string;
      account_status: string;
      label: string;
      currency: Currency;
      daily_transfer_limit: string;
      cached_available_balance: string;
      cached_held_balance: string;
      is_simulated: boolean;
      created_at: string;
    }>(
      `SELECT w.id, w.user_id, w.account_id, a.account_number, a.status AS account_status,
              w.label, w.currency, w.daily_transfer_limit::text, w.cached_available_balance::text,
              w.cached_held_balance::text, w.is_simulated, w.created_at
       FROM wallets w
       JOIN accounts a ON a.id = w.account_id
       WHERE w.user_id = $1
       ORDER BY w.created_at ASC`,
      [targetUserId],
    );

    sendSuccess(
      req,
      res,
      200,
      rows.rows.map((w) => ({
        id: w.id,
        userId: w.user_id,
        accountId: w.account_id,
        accountNumber: w.account_number,
        status: w.account_status,
        label: w.label,
        currency: w.currency,
        dailyTransferLimit: w.daily_transfer_limit,
        availableBalance: w.cached_available_balance,
        heldBalance: w.cached_held_balance,
        isSimulated: w.is_simulated,
        simulatedLabel: 'SIMULATED FUNDS — NOT REAL MONEY',
        createdAt: w.created_at,
      })),
    );
  } catch (err) {
    next(err);
  }
});

walletsRouter.post('/', requireAuth, async (req, res, next) => {
  try {
    const parsed = createWalletSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError('Invalid wallet payload', parsed.error.flatten());
    }
    const { label, currency, dailyTransferLimit } = parsed.data;
    const acctNum = `FC-${Math.floor(10000000 + Math.random() * 89999999)}`;

    const created = await withTransaction(async (client) => {
      const acctRes = await client.query<{ id: string }>(
        `INSERT INTO accounts (user_id, account_number, account_type, currency, status, allow_negative)
         VALUES ($1, $2, 'CUSTOMER_WALLET', $3, 'ACTIVE', FALSE)
         RETURNING id`,
        [req.user!.id, acctNum, currency],
      );
      const walletRes = await client.query<{ id: string }>(
        `INSERT INTO wallets (user_id, account_id, label, currency, daily_transfer_limit, is_simulated)
         VALUES ($1, $2, $3, $4, $5, TRUE)
         RETURNING id`,
        [req.user!.id, acctRes.rows[0].id, label.trim(), currency, dailyTransferLimit],
      );
      await recordAudit(
        {
          actorUserId: req.user!.id,
          actorRole: req.user!.role,
          action: 'WALLET_CREATED',
          resourceType: 'wallet',
          resourceId: walletRes.rows[0].id,
          requestId: req.requestId,
          ipAddress: req.ip,
          metadata: { currency, accountNumber: acctNum },
        },
        client,
      );
      return { id: walletRes.rows[0].id, accountId: acctRes.rows[0].id, accountNumber: acctNum };
    });

    sendSuccess(req, res, 201, {
      ...created,
      label,
      currency,
      availableBalance: '0.0000',
      heldBalance: '0.0000',
      status: 'ACTIVE',
      isSimulated: true,
    });
  } catch (err) {
    next(err);
  }
});

walletsRouter.get('/:walletId/entries', requireAuth, async (req, res, next) => {
  try {
    const walletRes = await query<{ id: string; user_id: string; account_id: string }>(
      `SELECT id, user_id, account_id FROM wallets WHERE id = $1`,
      [req.params.walletId],
    );
    const wallet = walletRes.rows[0];
    if (!wallet) throw new NotFoundError('Wallet');
    const isStaff = ['support_agent', 'operations_analyst', 'finance_admin', 'platform_admin'].includes(
      req.user!.role,
    );
    if (wallet.user_id !== req.user!.id && !isStaff) {
      throw new ForbiddenError('Cannot access another customer wallet');
    }

    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const offset = Math.max(0, Number(req.query.offset) || 0);

    const entries = await query<{
      id: string;
      entry_type: string;
      amount: string;
      currency: string;
      balance_after: string;
      created_at: string;
      reference_code: string;
      tx_type: string;
      tx_status: string;
      description: string;
    }>(
      `SELECT le.id, le.entry_type, le.amount::text, le.currency, le.balance_after::text, le.created_at,
              lt.reference_code, lt.tx_type, lt.status AS tx_status, lt.description
       FROM ledger_entries le
       JOIN ledger_transactions lt ON lt.id = le.ledger_transaction_id
       WHERE le.account_id = $1
       ORDER BY le.created_at DESC
       LIMIT $2 OFFSET $3`,
      [wallet.account_id, limit, offset],
    );

    sendSuccess(req, res, 200, entries.rows, { limit, offset, count: entries.rows.length });
  } catch (err) {
    next(err);
  }
});

// Simulated top-up (sandbox funds only)
walletsRouter.post('/:walletId/simulate-funding', requireAuth, async (req, res, next) => {
  try {
    const parsed = fundWalletSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError('Invalid funding request', parsed.error.flatten());
    }
    const units = parseMoneyToUnits(parsed.data.amount);
    if (units <= 0n || units > parseMoneyToUnits('100000.0000')) {
      throw new ValidationError('Simulated funding amount must be between 0.0001 and 100,000.0000');
    }

    const result = await withTransaction(async (client) => {
      const walletRes = await client.query<{
        id: string;
        user_id: string;
        account_id: string;
        currency: Currency;
      }>(`SELECT id, user_id, account_id, currency FROM wallets WHERE id = $1`, [req.params.walletId]);
      const wallet = walletRes.rows[0];
      if (!wallet) throw new NotFoundError('Wallet');
      if (wallet.user_id !== req.user!.id && req.user!.role !== 'finance_admin' && req.user!.role !== 'platform_admin') {
        throw new ForbiddenError('Cannot fund another user wallet');
      }

      const sys = await ensureSystemAccounts(client, wallet.currency);
      const posted = await postDoubleEntryTransaction(client, {
        txType: 'FUNDING',
        status: 'SETTLED',
        currency: wallet.currency,
        description: parsed.data.description,
        correlationId: req.requestId,
        createdBy: req.user!.id,
        entries: [
          { accountId: sys.treasuryId, entryType: 'DEBIT', amountUnits: units },
          { accountId: wallet.account_id, entryType: 'CREDIT', amountUnits: units },
        ],
      });

      await recordAudit(
        {
          actorUserId: req.user!.id,
          actorRole: req.user!.role,
          action: 'WALLET_SIMULATED_FUNDING',
          resourceType: 'wallet',
          resourceId: wallet.id,
          requestId: req.requestId,
          ipAddress: req.ip,
          metadata: { amount: parsed.data.amount, currency: wallet.currency, referenceCode: posted.referenceCode },
        },
        client,
      );

      return posted;
    });

    sendSuccess(req, res, 201, result);
  } catch (err) {
    next(err);
  }
});

// Freeze / unfreeze account (Operations / Finance / Platform Admin + Reauth)
walletsRouter.patch(
  '/:walletId/status',
  requireAuth,
  requireRoles('operations_analyst', 'finance_admin', 'platform_admin'),
  requireReauthMiddleware('WALLET_STATUS'),
  async (req, res, next) => {
    try {
      const status = z.enum(['ACTIVE', 'FROZEN']).parse(req.body?.status);
      const walletRes = await query<{ account_id: string }>(`SELECT account_id FROM wallets WHERE id = $1`, [
        req.params.walletId,
      ]);
      if (!walletRes.rows[0]) throw new NotFoundError('Wallet');

      await query(`UPDATE accounts SET status = $2, updated_at = NOW() WHERE id = $1`, [
        walletRes.rows[0].account_id,
        status,
      ]);

      await recordAudit({
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        action: `WALLET_STATUS_${status}`,
        resourceType: 'wallet',
        resourceId: String(req.params.walletId),
        requestId: req.requestId,
        ipAddress: req.ip,
      });

      sendSuccess(req, res, 200, { walletId: req.params.walletId, status });
    } catch (err) {
      next(err);
    }
  },
);

// Beneficiaries
walletsRouter.get('/beneficiaries/list', requireAuth, async (req, res, next) => {
  try {
    const rows = await query<{
      id: string;
      name: string;
      destination_type: string;
      target_account_number: string;
      bank_name: string;
      currency: string;
      status: string;
      created_at: string;
    }>(
      `SELECT id, name, destination_type, target_account_number, bank_name, currency, status, created_at
       FROM beneficiaries
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [req.user!.id],
    );
    sendSuccess(req, res, 200, rows.rows);
  } catch (err) {
    next(err);
  }
});

walletsRouter.post('/beneficiaries', requireAuth, async (req, res, next) => {
  try {
    const parsed = createBeneficiarySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError('Invalid beneficiary details', parsed.error.flatten());
    }
    const d = parsed.data;
    if (d.destinationType === 'INTERNAL_WALLET') {
      const acctCheck = await query<{ id: string; currency: string }>(
        `SELECT id, currency FROM accounts WHERE account_number = $1 AND account_type = 'CUSTOMER_WALLET'`,
        [d.targetAccountNumber],
      );
      if (!acctCheck.rows[0]) {
        throw new NotFoundError(`Internal wallet account ${d.targetAccountNumber}`);
      }
      if (acctCheck.rows[0].currency !== d.currency) {
        throw new ValidationError(`Beneficiary currency ${d.currency} does not match target wallet currency ${acctCheck.rows[0].currency}`);
      }
    }

    const created = await query<{ id: string }>(
      `INSERT INTO beneficiaries (user_id, name, destination_type, target_account_number, bank_name, currency, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'VERIFIED')
       RETURNING id`,
      [req.user!.id, d.name.trim(), d.destinationType, d.targetAccountNumber.trim(), d.bankName.trim(), d.currency],
    );

    await recordAudit({
      actorUserId: req.user!.id,
      actorRole: req.user!.role,
      action: 'BENEFICIARY_ADDED',
      resourceType: 'beneficiary',
      resourceId: created.rows[0].id,
      requestId: req.requestId,
      ipAddress: req.ip,
      metadata: { destinationType: d.destinationType, targetAccountNumber: d.targetAccountNumber },
    });

    sendSuccess(req, res, 201, { id: created.rows[0].id, ...d, status: 'VERIFIED' });
  } catch (err) {
    next(err);
  }
});

walletsRouter.delete('/beneficiaries/:id', requireAuth, async (req, res, next) => {
  try {
    const del = await query(`DELETE FROM beneficiaries WHERE id = $1 AND user_id = $2 RETURNING id`, [
      req.params.id,
      req.user!.id,
    ]);
    if (del.rowCount === 0) throw new NotFoundError('Beneficiary');
    sendSuccess(req, res, 200, { deleted: true });
  } catch (err) {
    next(err);
  }
});
