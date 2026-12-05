import crypto from 'node:crypto';
import type { DbClient } from '../../db/database.js';
import { ConflictError, InsufficientFundsError, NotFoundError, ValidationError } from '../../utils/errors.js';
import { formatUnitsToMoney, parseDbNumeric } from '../../utils/money.js';

export type Currency = 'USD' | 'EUR' | 'GBP';
export type LedgerTxType =
  | 'FUNDING'
  | 'TRANSFER'
  | 'PAYMENT'
  | 'FEE'
  | 'REFUND'
  | 'REVERSAL'
  | 'INTEREST'
  | 'ADJUSTMENT';
export type LedgerTxStatus = 'PENDING' | 'PROCESSING' | 'POSTED' | 'SETTLED' | 'FAILED' | 'REVERSED';

export interface LedgerEntrySpec {
  accountId: string;
  entryType: 'DEBIT' | 'CREDIT';
  amountUnits: bigint;
}

export interface PostTransactionInput {
  txType: LedgerTxType;
  status: LedgerTxStatus;
  currency: Currency;
  description: string;
  correlationId?: string;
  createdBy?: string | null;
  reversedTransactionId?: string | null;
  entries: LedgerEntrySpec[];
}

export async function ensureSystemAccounts(client: DbClient, currency: Currency): Promise<{
  treasuryId: string;
  feeId: string;
  settlementId: string;
  clearingId: string;
}> {
  const defs: Array<{ key: string; number: string; type: string; allowNegative: boolean }> = [
    { key: 'treasury', number: `SYS-TREASURY-${currency}`, type: 'SYSTEM_TREASURY', allowNegative: true },
    { key: 'fee', number: `SYS-FEE-${currency}`, type: 'FEE_REVENUE', allowNegative: false },
    { key: 'settlement', number: `SYS-SETTLEMENT-${currency}`, type: 'SETTLEMENT_POOL', allowNegative: true },
    { key: 'clearing', number: `SYS-CLEARING-${currency}`, type: 'CLEARING_SUSPENSE', allowNegative: true },
  ];

  const ids: Record<string, string> = {};
  for (const def of defs) {
    const existing = await client.query<{ id: string }>(
      `SELECT id FROM accounts WHERE account_number = $1`,
      [def.number],
    );
    if (existing.rows[0]) {
      ids[def.key] = existing.rows[0].id;
    } else {
      const created = await client.query<{ id: string }>(
        `INSERT INTO accounts (account_number, account_type, currency, status, allow_negative)
         VALUES ($1, $2, $3, 'ACTIVE', $4)
         ON CONFLICT (account_number) DO UPDATE SET currency = EXCLUDED.currency
         RETURNING id`,
        [def.number, def.type, currency, def.allowNegative],
      );
      ids[def.key] = created.rows[0].id;
    }
  }

  return {
    treasuryId: ids.treasury,
    feeId: ids.fee,
    settlementId: ids.settlement,
    clearingId: ids.clearing,
  };
}

/**
 * Posts an atomic double-entry ledger transaction inside an existing DB transaction.
 * Locks all involved accounts in deterministic sorted UUID order (`FOR UPDATE`) to prevent deadlocks
 * and race conditions on concurrent transfers.
 */
export async function postDoubleEntryTransaction(
  client: DbClient,
  input: PostTransactionInput,
): Promise<{ transactionId: string; referenceCode: string }> {
  if (input.entries.length < 2) {
    throw new ValidationError('Double-entry transaction requires at least 2 entries');
  }

  let debitSum = 0n;
  let creditSum = 0n;
  for (const entry of input.entries) {
    if (entry.amountUnits <= 0n) {
      throw new ValidationError('Ledger entry amounts must be strictly positive');
    }
    if (entry.entryType === 'DEBIT') debitSum += entry.amountUnits;
    else creditSum += entry.amountUnits;
  }

  if (debitSum !== creditSum) {
    throw new ValidationError(
      `Unbalanced double-entry transaction rejected: DEBIT=${formatUnitsToMoney(debitSum)} vs CREDIT=${formatUnitsToMoney(creditSum)}`,
    );
  }

  // Deterministic sorted locking order eliminates deadlocks under concurrent transfers
  const uniqueAccountIds = [...new Set(input.entries.map((e) => e.accountId))].sort();
  const lockedAccounts = await client.query<{
    id: string;
    currency: string;
    status: string;
    allow_negative: boolean;
  }>(
    `SELECT id, currency, status, allow_negative
     FROM accounts
     WHERE id = ANY($1::uuid[])
     ORDER BY id ASC
     FOR UPDATE`,
    [uniqueAccountIds],
  );

  if (lockedAccounts.rows.length !== uniqueAccountIds.length) {
    throw new NotFoundError('Ledger account');
  }

  const accountMap = new Map(lockedAccounts.rows.map((a) => [a.id, a]));
  for (const acct of lockedAccounts.rows) {
    if (acct.currency !== input.currency) {
      throw new ValidationError(`Currency mismatch on account ${acct.id}: expected ${input.currency}, got ${acct.currency}`);
    }
    if (acct.status !== 'ACTIVE' && input.txType !== 'REVERSAL' && input.txType !== 'REFUND') {
      throw new ConflictError('ACCOUNT_NOT_ACTIVE', `Account ${acct.id} is ${acct.status} and cannot transact`);
    }
  }

  // Compute current ledger balances & active holds per locked account
  const runningBalances = new Map<string, bigint>();
  const activeHoldsMap = new Map<string, bigint>();
  for (const acctId of uniqueAccountIds) {
    const balRes = await client.query<{ balance: string }>(
      `SELECT COALESCE(SUM(CASE WHEN entry_type = 'CREDIT' THEN amount ELSE -amount END), 0)::text AS balance
       FROM ledger_entries
       WHERE account_id = $1`,
      [acctId],
    );
    const holdRes = await client.query<{ held: string }>(
      `SELECT COALESCE(SUM(amount), 0)::text AS held
       FROM account_holds
       WHERE account_id = $1 AND status = 'ACTIVE'`,
      [acctId],
    );
    runningBalances.set(acctId, parseDbNumeric(balRes.rows[0]?.balance ?? '0'));
    activeHoldsMap.set(acctId, parseDbNumeric(holdRes.rows[0]?.held ?? '0'));
  }

  const referenceCode = `FC-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const settledAt = input.status === 'SETTLED' || input.status === 'POSTED' ? new Date().toISOString() : null;

  const txRes = await client.query<{ id: string }>(
    `INSERT INTO ledger_transactions
       (reference_code, tx_type, status, currency, total_amount, description, correlation_id, reversed_transaction_id, created_by, settled_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id`,
    [
      referenceCode,
      input.txType,
      input.status,
      input.currency,
      formatUnitsToMoney(debitSum),
      input.description,
      input.correlationId ?? null,
      input.reversedTransactionId ?? null,
      input.createdBy ?? null,
      settledAt,
    ],
  );
  const transactionId = txRes.rows[0].id;

  // Apply entries sequentially in memory + insert to DB
  for (const entry of input.entries) {
    const acct = accountMap.get(entry.accountId)!;
    const prev = runningBalances.get(entry.accountId)!;
    const next = entry.entryType === 'CREDIT' ? prev + entry.amountUnits : prev - entry.amountUnits;
    const held = activeHoldsMap.get(entry.accountId)!;

    if (!acct.allow_negative && next - held < 0n) {
      throw new InsufficientFundsError(
        formatUnitsToMoney(prev - held),
        formatUnitsToMoney(entry.amountUnits),
        input.currency,
      );
    }

    runningBalances.set(entry.accountId, next);

    await client.query(
      `INSERT INTO ledger_entries (ledger_transaction_id, account_id, entry_type, amount, currency, balance_after)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        transactionId,
        entry.accountId,
        entry.entryType,
        formatUnitsToMoney(entry.amountUnits),
        input.currency,
        formatUnitsToMoney(next),
      ],
    );
  }

  // Sync wallet materialized projections for customer wallets
  for (const [acctId, newBal] of runningBalances.entries()) {
    const held = activeHoldsMap.get(acctId) ?? 0n;
    const available = newBal - held;
    await client.query(
      `UPDATE wallets
       SET cached_available_balance = $2, cached_held_balance = $3, updated_at = NOW()
       WHERE account_id = $1`,
      [acctId, formatUnitsToMoney(available), formatUnitsToMoney(held)],
    );
  }

  return { transactionId, referenceCode };
}

/**
 * Reverses an existing posted/settled ledger transaction by appending an offsetting REVERSAL
 * transaction (never mutating or deleting original ledger_entries).
 */
export async function reverseLedgerTransaction(
  client: DbClient,
  originalTransactionId: string,
  reason: string,
  actorUserId: string,
  correlationId?: string,
): Promise<{ transactionId: string; referenceCode: string }> {
  const origTx = await client.query<{
    id: string;
    reference_code: string;
    status: string;
    currency: Currency;
  }>(
    `SELECT id, reference_code, status, currency FROM ledger_transactions WHERE id = $1 FOR UPDATE`,
    [originalTransactionId],
  );
  if (!origTx.rows[0]) {
    throw new NotFoundError('Ledger transaction');
  }
  if (origTx.rows[0].status === 'REVERSED') {
    throw new ConflictError('ALREADY_REVERSED', `Transaction ${origTx.rows[0].reference_code} is already reversed`);
  }

  const entriesRes = await client.query<{
    account_id: string;
    entry_type: 'DEBIT' | 'CREDIT';
    amount: string;
  }>(
    `SELECT account_id, entry_type, amount::text FROM ledger_entries WHERE ledger_transaction_id = $1 ORDER BY created_at ASC`,
    [originalTransactionId],
  );

  const reversedEntries: LedgerEntrySpec[] = entriesRes.rows.map((e) => ({
    accountId: e.account_id,
    entryType: e.entry_type === 'DEBIT' ? 'CREDIT' : 'DEBIT',
    amountUnits: parseDbNumeric(e.amount),
  }));

  const reversal = await postDoubleEntryTransaction(client, {
    txType: 'REVERSAL',
    status: 'SETTLED',
    currency: origTx.rows[0].currency,
    description: `Reversal of ${origTx.rows[0].reference_code}: ${reason}`,
    correlationId,
    createdBy: actorUserId,
    reversedTransactionId: originalTransactionId,
    entries: reversedEntries,
  });

  await client.query(`UPDATE ledger_transactions SET status = 'REVERSED' WHERE id = $1`, [originalTransactionId]);
  return reversal;
}
