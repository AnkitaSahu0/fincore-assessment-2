import { Router } from 'express';
import { env } from '../../config/env.js';
import { query } from '../../db/database.js';
import { requireAuth } from '../../middleware/auth.js';
import { sendSuccess } from '../../middleware/context.js';
import { ForbiddenError, NotFoundError } from '../../utils/errors.js';
import { formatUnitsToMoney, parseDbNumeric } from '../../utils/money.js';

export const statementsRouter = Router();

statementsRouter.get('/:walletId', requireAuth, async (req, res, next) => {
  try {
    const walletRes = await query<{
      id: string;
      user_id: string;
      account_id: string;
      account_number: string;
      currency: string;
    }>(
      `SELECT w.id, w.user_id, w.account_id, a.account_number, w.currency
       FROM wallets w JOIN accounts a ON a.id = w.account_id
       WHERE w.id = $1`,
      [req.params.walletId],
    );
    const wallet = walletRes.rows[0];
    if (!wallet) throw new NotFoundError('Wallet');
    const isStaff = ['support_agent', 'operations_analyst', 'finance_admin', 'platform_admin'].includes(
      req.user!.role,
    );
    if (wallet.user_id !== req.user!.id && !isStaff) {
      throw new ForbiddenError('Cannot access statement for another customer wallet');
    }

    const periodEnd = req.query.end ? new Date(String(req.query.end)) : new Date();
    const periodStart = req.query.start
      ? new Date(String(req.query.start))
      : new Date(periodEnd.getTime() - 30 * 24 * 60 * 60 * 1000);

    const openRes = await query<{ bal: string }>(
      `SELECT COALESCE(SUM(CASE WHEN entry_type = 'CREDIT' THEN amount ELSE -amount END), 0)::text AS bal
       FROM ledger_entries WHERE account_id = $1 AND created_at < $2`,
      [wallet.account_id, periodStart.toISOString()],
    );
    const openingBalance = openRes.rows[0]?.bal ?? '0.0000';

    const entriesRes = await query<{
      id: string;
      reference_code: string;
      tx_type: string;
      entry_type: 'DEBIT' | 'CREDIT';
      amount: string;
      description: string;
      created_at: string;
    }>(
      `SELECT le.id, lt.reference_code, lt.tx_type, le.entry_type, le.amount::text, lt.description, le.created_at
       FROM ledger_entries le
       JOIN ledger_transactions lt ON lt.id = le.ledger_transaction_id
       WHERE le.account_id = $1 AND le.created_at >= $2 AND le.created_at <= $3
       ORDER BY le.created_at ASC`,
      [wallet.account_id, periodStart.toISOString(), periodEnd.toISOString()],
    );

    let statementData: Record<string, unknown> | null = null;
    try {
      const resp = await fetch(`${env.ANALYTICS_URL}/api/v1/statements/generate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          wallet_id: wallet.id,
          account_number: wallet.account_number,
          currency: wallet.currency,
          period_start: periodStart.toISOString(),
          period_end: periodEnd.toISOString(),
          opening_balance: openingBalance,
          entries: entriesRes.rows.map((e) => ({
            entry_id: e.id,
            tx_reference: e.reference_code,
            tx_type: e.tx_type,
            entry_type: e.entry_type,
            amount: e.amount,
            description: e.description,
            created_at: new Date(e.created_at).toISOString(),
          })),
        }),
        signal: AbortSignal.timeout(env.ANALYTICS_TIMEOUT_MS),
      });
      if (resp.ok) {
        statementData = (await resp.json()) as Record<string, unknown>;
      }
    } catch {
      // Fallback exact BigInt computation when FastAPI analytics is offline
    }

    if (!statementData) {
      let running = parseDbNumeric(openingBalance);
      let totalCredits = 0n;
      let totalDebits = 0n;
      const lines = entriesRes.rows.map((e) => {
        const amt = parseDbNumeric(e.amount);
        if (e.entry_type === 'CREDIT') {
          running += amt;
          totalCredits += amt;
        } else {
          running -= amt;
          totalDebits += amt;
        }
        return {
          entry_id: e.id,
          tx_reference: e.reference_code,
          tx_type: e.tx_type,
          entry_type: e.entry_type,
          amount: e.amount,
          running_balance: formatUnitsToMoney(running),
          description: e.description,
          created_at: e.created_at,
        };
      });
      statementData = {
        wallet_id: wallet.id,
        account_number: wallet.account_number,
        currency: wallet.currency,
        period_start: periodStart.toISOString(),
        period_end: periodEnd.toISOString(),
        opening_balance: openingBalance,
        total_credits: formatUnitsToMoney(totalCredits),
        total_debits: formatUnitsToMoney(totalDebits),
        net_change: formatUnitsToMoney(totalCredits - totalDebits),
        estimated_period_interest: '0.0000',
        closing_balance: formatUnitsToMoney(running),
        entry_count: lines.length,
        simulated_notice: 'SIMULATED FINANCIAL STATEMENT — FOR ASSESSMENT & EDUCATIONAL USE ONLY',
        lines,
      };
    }

    if (req.query.format === 'csv') {
      const lines = (statementData.lines as Array<Record<string, string>>) ?? [];
      const header = 'entry_id,tx_reference,tx_type,entry_type,amount,running_balance,description,created_at';
      const csvRows = lines.map((l) =>
        [
          l.entry_id,
          l.tx_reference,
          l.tx_type,
          l.entry_type,
          l.amount,
          l.running_balance,
          `"${String(l.description ?? '').replace(/"/g, '""')}"`,
          l.created_at,
        ].join(','),
      );
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="fincore-statement-${wallet.account_number}.csv"`);
      res.status(200).send([header, ...csvRows].join('\n'));
      return;
    }

    sendSuccess(req, res, 200, statementData);
  } catch (err) {
    next(err);
  }
});
