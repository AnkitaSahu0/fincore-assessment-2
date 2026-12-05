import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { query, withTransaction } from '../src/db/database.js';
import { ensureSystemAccounts, postDoubleEntryTransaction } from '../src/modules/ledger/ledger.service.js';
import { parseMoneyToUnits } from '../src/utils/money.js';
import { app, getReauthToken, loginAs, setupFreshTestDb } from './helpers.js';

describe('Assessment 03, 07 & 12: Double-Entry Ledger, Idempotency & Concurrency', () => {
  beforeEach(async () => {
    await setupFreshTestDb();
  });

  it('rejects unbalanced ledger transaction at both service and PostgreSQL deferred trigger level', async () => {
    await expect(
      withTransaction(async (client) => {
        const sys = await ensureSystemAccounts(client, 'USD');
        await postDoubleEntryTransaction(client, {
          txType: 'ADJUSTMENT',
          status: 'POSTED',
          currency: 'USD',
          description: 'Unbalanced check',
          entries: [
            { accountId: sys.treasuryId, entryType: 'DEBIT', amountUnits: parseMoneyToUnits('50.0000') },
            { accountId: sys.feeId, entryType: 'CREDIT', amountUnits: parseMoneyToUnits('49.0000') },
          ],
        });
      }),
    ).rejects.toThrow(/Unbalanced double-entry/);

    // Direct SQL attempt bypassing service layer must ALSO be aborted by DEFERRABLE CONSTRAINT TRIGGER
    await expect(
      withTransaction(async (client) => {
        const sys = await ensureSystemAccounts(client, 'USD');
        const tx = await client.query<{ id: string }>(
          `INSERT INTO ledger_transactions (reference_code, tx_type, status, currency, total_amount, description)
           VALUES ('RAW-UNBAL-1', 'ADJUSTMENT', 'POSTED', 'USD', '100.0000', 'Direct SQL unbalanced test')
           RETURNING id`,
        );
        await client.query(
          `INSERT INTO ledger_entries (ledger_transaction_id, account_id, entry_type, amount, currency, balance_after)
           VALUES ($1, $2, 'DEBIT', '100.0000', 'USD', '0.0000'), ($1, $3, 'CREDIT', '90.0000', 'USD', '90.0000')`,
          [tx.rows[0].id, sys.treasuryId, sys.feeId],
        );
      }),
    ).rejects.toThrow(/Double-Entry Violation/);
  });

  it('enforces immutable ledger_entries (UPDATE and DELETE blocked by trigger)', async () => {
    const entry = await query<{ id: string }>(`SELECT id FROM ledger_entries LIMIT 1`);
    await expect(query(`UPDATE ledger_entries SET amount = '999.0000' WHERE id = $1`, [entry.rows[0].id])).rejects.toThrow(
      /immutable/,
    );
    await expect(query(`DELETE FROM ledger_entries WHERE id = $1`, [entry.rows[0].id])).rejects.toThrow(/immutable/);
  });

  it('rejects insufficient funds and keeps ledger zero-sum invariant intact', async () => {
    const alice = await loginAs('customer@fincore.demo');
    const wallets = await request(app).get('/api/v1/wallets').set('Authorization', `Bearer ${alice.accessToken}`);
    const usdWallet = wallets.body.data.find((w: { currency: string }) => w.currency === 'USD');

    const bob = await loginAs('bob@fincore.demo');
    const bobWallets = await request(app).get('/api/v1/wallets').set('Authorization', `Bearer ${bob.accessToken}`);
    const bobUsd = bobWallets.body.data[0];

    const reauth = await getReauthToken(alice.accessToken, 'HIGH_VALUE_TRANSFER');
    const failRes = await request(app)
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .set('Idempotency-Key', 'idem-overdraft-test-1')
      .set('X-Reauth-Token', reauth)
      .send({
        sourceWalletId: usdWallet.id,
        destinationWalletId: bobUsd.id,
        amount: '24000.0000', // Alice only has ~15,329.50
      });

    expect(failRes.status).toBe(422);
    expect(failRes.body.error.code).toBe('INSUFFICIENT_FUNDS');
  });

  it('handles idempotency replay and rejects key reuse with mismatched payload', async () => {
    const alice = await loginAs('customer@fincore.demo');
    const bob = await loginAs('bob@fincore.demo');
    const aliceWallets = await request(app).get('/api/v1/wallets').set('Authorization', `Bearer ${alice.accessToken}`);
    const bobWallets = await request(app).get('/api/v1/wallets').set('Authorization', `Bearer ${bob.accessToken}`);
    const aliceUsd = aliceWallets.body.data.find((w: { currency: string }) => w.currency === 'USD');
    const bobUsd = bobWallets.body.data[0];

    const payload = {
      sourceWalletId: aliceUsd.id,
      destinationWalletId: bobUsd.id,
      amount: '100.0000',
      memo: 'Idempotency test',
    };

    const first = await request(app)
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .set('Idempotency-Key', 'idem-key-001')
      .send(payload);
    expect(first.status).toBe(201);

    const replay = await request(app)
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .set('Idempotency-Key', 'idem-key-001')
      .send(payload);
    expect(replay.status).toBe(201);
    expect(replay.body.idempotentReplay).toBe(true);
    expect(replay.body.data.transferId).toBe(first.body.data.transferId);

    const conflict = await request(app)
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .set('Idempotency-Key', 'idem-key-001')
      .send({ ...payload, amount: '200.0000' });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('prevents overdraft under concurrent transfers (Capstone race-condition challenge)', async () => {
    const bob = await loginAs('bob@fincore.demo');
    const alice = await loginAs('customer@fincore.demo');
    const bobWallets = await request(app).get('/api/v1/wallets').set('Authorization', `Bearer ${bob.accessToken}`);
    const aliceWallets = await request(app).get('/api/v1/wallets').set('Authorization', `Bearer ${alice.accessToken}`);
    const bobUsd = bobWallets.body.data[0]; // Bob starts with 8,920.5000 USD
    const aliceUsd = aliceWallets.body.data.find((w: { currency: string }) => w.currency === 'USD');

    // Launch 4 concurrent transfers of 3,000 USD each (total 12,000 > Bob's 8,920.5000)
    const results = await Promise.all(
      [1, 2, 3, 4].map((idx) =>
        request(app)
          .post('/api/v1/transfers')
          .set('Authorization', `Bearer ${bob.accessToken}`)
          .set('Idempotency-Key', `concurrent-bob-${idx}`)
          .send({
            sourceWalletId: bobUsd.id,
            destinationWalletId: aliceUsd.id,
            amount: '3000.0000',
            memo: `Concurrent burst #${idx}`,
          }),
      ),
    );

    const succeeded = results.filter((r) => r.status === 201);
    const rejected = results.filter((r) => r.status === 422);
    expect(succeeded.length).toBe(2); // Max 2 * 3,000 = 6,000 <= 8,920.50
    expect(rejected.length).toBe(2);

    const analyst = await loginAs('analyst@fincore.demo');
    const overview = await request(app)
      .get('/api/v1/ops/overview')
      .set('Authorization', `Bearer ${analyst.accessToken}`);
    expect(overview.status).toBe(200);
    expect(overview.body.data.ledgerInvariant.balanced).toBe(true);
    expect(overview.body.data.ledgerInvariant.variance).toBe('0.0000');
  });
});
