import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { signWebhookPayload } from '../src/utils/crypto.js';
import { app, getReauthToken, loginAs, setupFreshTestDb } from './helpers.js';

describe('Assessment 08, 12 & 15: Signed Webhooks, Replay Deduplication, Reconciliation & Incidents', () => {
  beforeEach(async () => {
    await setupFreshTestDb();
  });

  it('rejects unsigned/tampered webhooks and deduplicates replayed signed webhooks', async () => {
    const alice = await loginAs('customer@fincore.demo');
    const walletsBefore = await request(app).get('/api/v1/wallets').set('Authorization', `Bearer ${alice.accessToken}`);
    const aliceUsdBefore = walletsBefore.body.data.find((w: { currency: string }) => w.currency === 'USD');

    // Create a new pending payment intent for 500.00 USD
    const piRes = await request(app)
      .post('/api/v1/payments/intents')
      .set('Authorization', `Bearer ${alice.accessToken}`)
      .send({ walletId: aliceUsdBefore.id, amount: '500.0000', description: 'Webhook test deposit' });
    expect(piRes.status).toBe(201);
    const providerIntentId = piRes.body.data.providerIntentId;

    const webhookBody = {
      eventId: 'evt_test_replay_001',
      eventType: 'payment_intent.succeeded',
      data: {
        providerIntentId,
        amount: '500.0000',
        currency: 'USD',
      },
    };
    const raw = JSON.stringify(webhookBody);

    // 1. Invalid signature must be rejected
    const badSig = await request(app)
      .post('/api/v1/payments/webhooks/sandbox')
      .set('X-FinCore-Signature', 't=1700000000,v1=deadbeef')
      .send(webhookBody);
    expect(badSig.status).toBe(401);

    // 2. Valid signed webhook credits wallet once
    const sig = signWebhookPayload(raw);
    const first = await request(app)
      .post('/api/v1/payments/webhooks/sandbox')
      .set('X-FinCore-Signature', sig)
      .send(webhookBody);
    expect(first.status).toBe(200);
    expect(first.body.data.deduplicated).toBe(false);

    // 3. Replaying exact same signed webhook MUST be ignored (no double credit!)
    const replay = await request(app)
      .post('/api/v1/payments/webhooks/sandbox')
      .set('X-FinCore-Signature', sig)
      .send(webhookBody);
    expect(replay.status).toBe(200);
    expect(replay.body.data.deduplicated).toBe(true);
    expect(replay.body.data.action).toBe('DUPLICATE_IGNORED');

    const walletsAfter = await request(app).get('/api/v1/wallets').set('Authorization', `Bearer ${alice.accessToken}`);
    const aliceUsdAfter = walletsAfter.body.data.find((w: { currency: string }) => w.currency === 'USD');
    // Balance should have increased by exactly 500.0000, NOT 1000.0000
    const diff = Number(aliceUsdAfter.availableBalance) - Number(aliceUsdBefore.availableBalance);
    expect(diff).toBe(500);
  });

  it('handles failed settlement, reconciliation mismatch detection, and resolution', async () => {
    const analyst = await loginAs('analyst@fincore.demo');
    const finance = await loginAs('finance@fincore.demo');

    const reconRes = await request(app)
      .post('/api/v1/ops/reconcile')
      .set('Authorization', `Bearer ${analyst.accessToken}`)
      .send({
        batchReference: 'BATCH-TEST-99',
        providerReport: [
          { providerIntentId: 'pi_sbx_demo_1001', providerAmount: '745.0000', currency: 'USD' }, // Mismatch vs 750.0000
          { providerIntentId: 'pi_sbx_orphan_999', providerAmount: '120.0000', currency: 'USD' }, // Missing internal
        ],
      });

    expect(reconRes.status).toBe(201);
    expect(reconRes.body.data.results[0].status).toBe('MISMATCH_AMOUNT');
    expect(reconRes.body.data.results[1].status).toBe('MISSING_INTERNAL');

    const settlementId = reconRes.body.data.results[0].settlementId;
    const reauth = await getReauthToken(finance.accessToken, 'SETTLEMENT_RESOLVE');
    const resolved = await request(app)
      .patch(`/api/v1/ops/settlements/${settlementId}/resolve`)
      .set('Authorization', `Bearer ${finance.accessToken}`)
      .set('X-Reauth-Token', reauth)
      .send({ notes: 'Provider $5 fee confirmed and booked' });
    expect(resolved.status).toBe(200);
    expect(resolved.body.data.status).toBe('RESOLVED');
  });

  it('executes Assessment 15 incident simulations safely and preserves ledger invariant', async () => {
    const analyst = await loginAs('analyst@fincore.demo');

    const unbal = await request(app)
      .post('/api/v1/ops/incidents/simulate')
      .set('Authorization', `Bearer ${analyst.accessToken}`)
      .send({ scenario: 'unbalanced_ledger_attempt' });
    expect(unbal.status).toBe(200);
    expect(unbal.body.data.status).toBe('CONTAINED_AND_BLOCKED');

    const dup = await request(app)
      .post('/api/v1/ops/incidents/simulate')
      .set('Authorization', `Bearer ${analyst.accessToken}`)
      .send({ scenario: 'duplicate_webhook' });
    expect(dup.status).toBe(200);
    expect(dup.body.data.status).toBe('DEDUPLICATED_SAFE');

    const overview = await request(app)
      .get('/api/v1/ops/overview')
      .set('Authorization', `Bearer ${analyst.accessToken}`);
    expect(overview.body.data.ledgerInvariant.balanced).toBe(true);
  });
});
