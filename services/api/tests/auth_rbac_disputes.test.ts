import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, getReauthToken, loginAs, setupFreshTestDb } from './helpers.js';

describe('Assessment 04 & 02: Identity, MFA, RBAC, Sensitive Reauth & Disputes', () => {
  beforeEach(async () => {
    await setupFreshTestDb();
  });

  it('requires MFA code on login and rejects invalid codes', async () => {
    const step1 = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'customer@fincore.demo', password: 'FinCoreDemo!2026' });
    expect(step1.status).toBe(200);
    expect(step1.body.data.mfaRequired).toBe(true);

    const badMfa = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'customer@fincore.demo', password: 'FinCoreDemo!2026', mfaCode: '999999' });
    expect(badMfa.status).toBe(401);
  });

  it('rotates refresh tokens and rejects revoked tokens', async () => {
    const alice = await loginAs('customer@fincore.demo');
    const refreshed = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: alice.refreshToken });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.data.refreshToken).not.toBe(alice.refreshToken);

    // Reusing old refresh token must fail
    const reuse = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: alice.refreshToken });
    expect(reuse.status).toBe(401);

    // Logout revokes new token
    await request(app)
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${refreshed.body.data.accessToken}`)
      .send({ refreshToken: refreshed.body.data.refreshToken });

    const afterLogout = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: refreshed.body.data.refreshToken });
    expect(afterLogout.status).toBe(401);
  });

  it('enforces RBAC across customer vs operations staff and sensitive-action reauth', async () => {
    const customer = await loginAs('customer@fincore.demo');
    const forbidden = await request(app)
      .get('/api/v1/ops/overview')
      .set('Authorization', `Bearer ${customer.accessToken}`);
    expect(forbidden.status).toBe(403);

    // High-value transfer >= $5,000 without X-Reauth-Token must fail with REAUTH_REQUIRED
    const wallets = await request(app).get('/api/v1/wallets').set('Authorization', `Bearer ${customer.accessToken}`);
    const aliceUsd = wallets.body.data.find((w: { currency: string }) => w.currency === 'USD');
    const bob = await loginAs('bob@fincore.demo');
    const bobWallets = await request(app).get('/api/v1/wallets').set('Authorization', `Bearer ${bob.accessToken}`);

    const noReauth = await request(app)
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${customer.accessToken}`)
      .set('Idempotency-Key', 'high-val-no-reauth')
      .send({
        sourceWalletId: aliceUsd.id,
        destinationWalletId: bobWallets.body.data[0].id,
        amount: '6000.0000',
      });
    expect(noReauth.status).toBe(403);
    expect(noReauth.body.error.code).toBe('REAUTH_REQUIRED');

    const reauthToken = await getReauthToken(customer.accessToken, 'HIGH_VALUE_TRANSFER');
    const withReauth = await request(app)
      .post('/api/v1/transfers')
      .set('Authorization', `Bearer ${customer.accessToken}`)
      .set('Idempotency-Key', 'high-val-with-reauth')
      .set('X-Reauth-Token', reauthToken)
      .send({
        sourceWalletId: aliceUsd.id,
        destinationWalletId: bobWallets.body.data[0].id,
        amount: '6000.0000',
      });
    expect(withReauth.status).toBe(201);
  });

  it('allows support agent with reauth to resolve dispute and reverse transfer via ledger offset', async () => {
    const support = await loginAs('support@fincore.demo');
    const disputes = await request(app)
      .get('/api/v1/disputes')
      .set('Authorization', `Bearer ${support.accessToken}`);
    expect(disputes.status).toBe(200);
    const openDispute = disputes.body.data.find((d: { status: string }) => d.status === 'OPEN');
    expect(openDispute).toBeDefined();

    const reauth = await getReauthToken(support.accessToken, 'DISPUTE_RESOLVE');
    const resolved = await request(app)
      .patch(`/api/v1/disputes/${openDispute.id}/resolve`)
      .set('Authorization', `Bearer ${support.accessToken}`)
      .set('X-Reauth-Token', reauth)
      .send({ decision: 'RESOLVED_REFUNDED', resolutionNotes: 'Verified overcharge in sandbox logs' });

    expect(resolved.status).toBe(200);
    expect(resolved.body.data.status).toBe('RESOLVED_REFUNDED');
    expect(resolved.body.data.refundLedgerTxId).toBeTruthy();
  });
});
