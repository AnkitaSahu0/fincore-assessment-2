import bcrypt from 'bcryptjs';
import { query, withTransaction } from './database.js';
import { sha256Hex } from '../utils/crypto.js';
import { parseMoneyToUnits } from '../utils/money.js';
import { ensureSystemAccounts, postDoubleEntryTransaction } from '../modules/ledger/ledger.service.js';

export async function seedSyntheticData(): Promise<{ seeded: boolean }> {
  const existing = await query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM users`);
  if (Number(existing.rows[0]?.cnt ?? 0) > 0) {
    return { seeded: false };
  }

  const passwordHash = await bcrypt.hash('FinCoreDemo!2026', 10);
  const mfaHash = sha256Hex('SIMULATED_TOTP_SECRET_123456');

  await withTransaction(async (client) => {
    const usersToCreate = [
      { email: 'customer@fincore.demo', fullName: 'Alice Mercer (Customer)', role: 'customer' },
      { email: 'bob@fincore.demo', fullName: 'Bob Vance (Customer)', role: 'customer' },
      { email: 'support@fincore.demo', fullName: 'Clara Chen (Support Agent)', role: 'support_agent' },
      { email: 'analyst@fincore.demo', fullName: 'David Park (Ops Analyst)', role: 'operations_analyst' },
      { email: 'finance@fincore.demo', fullName: 'Elena Rostova (Finance Admin)', role: 'finance_admin' },
      { email: 'admin@fincore.demo', fullName: 'Marcus Sterling (Platform Admin)', role: 'platform_admin' },
    ];

    const userIds: Record<string, string> = {};
    for (const u of usersToCreate) {
      const res = await client.query<{ id: string }>(
        `INSERT INTO users (email, password_hash, full_name, role, kyc_status, mfa_enabled, mfa_secret_hash)
         VALUES ($1, $2, $3, $4, 'VERIFIED', TRUE, $5)
         RETURNING id`,
        [u.email, passwordHash, u.fullName, u.role, mfaHash],
      );
      userIds[u.email] = res.rows[0].id;
    }

    const sysUsd = await ensureSystemAccounts(client, 'USD');
    const sysEur = await ensureSystemAccounts(client, 'EUR');

    // Alice USD & EUR wallets
    const aliceUsdAcct = (
      await client.query<{ id: string }>(
        `INSERT INTO accounts (user_id, account_number, account_type, currency, status, allow_negative)
         VALUES ($1, 'FC-10001001', 'CUSTOMER_WALLET', 'USD', 'ACTIVE', FALSE) RETURNING id`,
        [userIds['customer@fincore.demo']],
      )
    ).rows[0].id;
    const aliceUsdWallet = (
      await client.query<{ id: string }>(
        `INSERT INTO wallets (user_id, account_id, label, currency, is_simulated)
         VALUES ($1, $2, 'Primary USD Wallet (Simulated)', 'USD', TRUE) RETURNING id`,
        [userIds['customer@fincore.demo'], aliceUsdAcct],
      )
    ).rows[0].id;

    const aliceEurAcct = (
      await client.query<{ id: string }>(
        `INSERT INTO accounts (user_id, account_number, account_type, currency, status, allow_negative)
         VALUES ($1, 'FC-10001002', 'CUSTOMER_WALLET', 'EUR', 'ACTIVE', FALSE) RETURNING id`,
        [userIds['customer@fincore.demo']],
      )
    ).rows[0].id;
    await client.query(
      `INSERT INTO wallets (user_id, account_id, label, currency, is_simulated)
       VALUES ($1, $2, 'Euro Reserve Wallet (Simulated)', 'EUR', TRUE)`,
      [userIds['customer@fincore.demo'], aliceEurAcct],
    );

    // Bob USD wallet
    const bobUsdAcct = (
      await client.query<{ id: string }>(
        `INSERT INTO accounts (user_id, account_number, account_type, currency, status, allow_negative)
         VALUES ($1, 'FC-20002001', 'CUSTOMER_WALLET', 'USD', 'ACTIVE', FALSE) RETURNING id`,
        [userIds['bob@fincore.demo']],
      )
    ).rows[0].id;
    const bobUsdWallet = (
      await client.query<{ id: string }>(
        `INSERT INTO wallets (user_id, account_id, label, currency, is_simulated)
         VALUES ($1, $2, 'Bob Operating USD (Simulated)', 'USD', TRUE) RETURNING id`,
        [userIds['bob@fincore.demo'], bobUsdAcct],
      )
    ).rows[0].id;

    // Balanced double-entry initial funding
    await postDoubleEntryTransaction(client, {
      txType: 'FUNDING',
      status: 'SETTLED',
      currency: 'USD',
      description: 'Initial synthetic USD sandbox grant',
      createdBy: userIds['customer@fincore.demo'],
      entries: [
        { accountId: sysUsd.treasuryId, entryType: 'DEBIT', amountUnits: parseMoneyToUnits('15000.0000') },
        { accountId: aliceUsdAcct, entryType: 'CREDIT', amountUnits: parseMoneyToUnits('15000.0000') },
      ],
    });
    await postDoubleEntryTransaction(client, {
      txType: 'FUNDING',
      status: 'SETTLED',
      currency: 'EUR',
      description: 'Initial synthetic EUR sandbox grant',
      createdBy: userIds['customer@fincore.demo'],
      entries: [
        { accountId: sysEur.treasuryId, entryType: 'DEBIT', amountUnits: parseMoneyToUnits('4200.0000') },
        { accountId: aliceEurAcct, entryType: 'CREDIT', amountUnits: parseMoneyToUnits('4200.0000') },
      ],
    });
    await postDoubleEntryTransaction(client, {
      txType: 'FUNDING',
      status: 'SETTLED',
      currency: 'USD',
      description: 'Initial synthetic Bob USD sandbox grant',
      createdBy: userIds['bob@fincore.demo'],
      entries: [
        { accountId: sysUsd.treasuryId, entryType: 'DEBIT', amountUnits: parseMoneyToUnits('8500.0000') },
        { accountId: bobUsdAcct, entryType: 'CREDIT', amountUnits: parseMoneyToUnits('8500.0000') },
      ],
    });

    // Sample transfer Alice -> Bob
    const transferLedger = await postDoubleEntryTransaction(client, {
      txType: 'TRANSFER',
      status: 'SETTLED',
      currency: 'USD',
      description: 'Synthetic invoice settlement #INV-2026-01',
      createdBy: userIds['customer@fincore.demo'],
      entries: [
        { accountId: aliceUsdAcct, entryType: 'DEBIT', amountUnits: parseMoneyToUnits('420.5000') },
        { accountId: bobUsdAcct, entryType: 'CREDIT', amountUnits: parseMoneyToUnits('420.5000') },
      ],
    });

    const sampleTransferId = (
      await client.query<{ id: string }>(
        `INSERT INTO transfers (user_id, source_wallet_id, destination_wallet_id, ledger_transaction_id, amount, fee_amount, currency, status, memo)
         VALUES ($1, $2, $3, $4, '420.5000', '0.0000', 'USD', 'SETTLED', 'Invoice #INV-2026-01 (Simulated)')
         RETURNING id`,
        [userIds['customer@fincore.demo'], aliceUsdWallet, bobUsdWallet, transferLedger.transactionId],
      )
    ).rows[0].id;

    // Beneficiaries for Alice
    await client.query(
      `INSERT INTO beneficiaries (user_id, name, destination_type, target_account_number, bank_name, currency, status)
       VALUES
         ($1, 'Bob Vance (Internal Wallet)', 'INTERNAL_WALLET', 'FC-20002001', 'FinCore Simulated Bank', 'USD', 'VERIFIED'),
         ($1, 'Northstar Sandbox Vendor', 'EXTERNAL_SANDBOX', 'SBX-EXT-99012', 'Sandbox Clearing Corp', 'USD', 'VERIFIED')`,
      [userIds['customer@fincore.demo']],
    );

    // Sample payment intent + settlement
    const piLedger = await postDoubleEntryTransaction(client, {
      txType: 'PAYMENT',
      status: 'SETTLED',
      currency: 'USD',
      description: 'Sandbox card top-up pi_sbx_demo_1001',
      createdBy: userIds['customer@fincore.demo'],
      entries: [
        { accountId: sysUsd.settlementId, entryType: 'DEBIT', amountUnits: parseMoneyToUnits('750.0000') },
        { accountId: aliceUsdAcct, entryType: 'CREDIT', amountUnits: parseMoneyToUnits('750.0000') },
      ],
    });
    const piId = (
      await client.query<{ id: string }>(
        `INSERT INTO payment_intents (user_id, wallet_id, provider, provider_intent_id, amount, currency, status, ledger_transaction_id, metadata)
         VALUES ($1, $2, 'SANDBOX_PAY', 'pi_sbx_demo_1001', '750.0000', 'USD', 'SUCCEEDED', $3, '{"description":"Demo card top-up"}'::jsonb)
         RETURNING id`,
        [userIds['customer@fincore.demo'], aliceUsdWallet, piLedger.transactionId],
      )
    ).rows[0].id;

    await client.query(
      `INSERT INTO settlements (batch_reference, payment_intent_id, provider_event_id, expected_amount, provider_amount, currency, reconciliation_status, notes)
       VALUES ('BATCH-2026-12-05', $1, 'evt_sbx_demo_1001', '750.0000', '750.0000', 'USD', 'MATCHED', 'Seeded matched settlement')`,
      [piId],
    );

    // Sample open dispute + risk alert for operations showcase
    await client.query(
      `INSERT INTO disputes (user_id, transfer_id, reason_code, description, disputed_amount, currency, status)
       VALUES ($1, $2, 'INCORRECT_AMOUNT', 'Synthetic demo dispute: expected 400.00 USD instead of 420.50 USD', '420.5000', 'USD', 'OPEN')`,
      [userIds['customer@fincore.demo'], sampleTransferId],
    );

    await client.query(
      `INSERT INTO risk_alerts (user_id, transfer_id, risk_score, severity, flags, disclaimer, status)
       VALUES ($1, $2, 55, 'HIGH', '[{"code":"DEMO_VELOCITY_PATTERN","severity":"HIGH","weight":55,"explanation":"Synthetic demo alert for analyst triage."}]'::jsonb, 'Decision support indicator only; does not constitute proof of fraud.', 'OPEN')`,
      [userIds['customer@fincore.demo'], sampleTransferId],
    );
  });

  return { seeded: true };
}
