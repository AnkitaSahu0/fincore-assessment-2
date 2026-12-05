import request from 'supertest';
import { createApp } from '../src/app.js';
import { resetTestDatabase } from '../src/db/database.js';
import { seedSyntheticData } from '../src/db/seed.js';

export const app = createApp();

export async function setupFreshTestDb() {
  await resetTestDatabase();
  await seedSyntheticData();
}

export async function loginAs(email: string, password = 'FinCoreDemo!2026', mfaCode = '123456') {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password, mfaCode });
  if (res.status !== 200 || !res.body?.data?.accessToken) {
    throw new Error(`Login failed for ${email}: ${JSON.stringify(res.body)}`);
  }
  return res.body.data as {
    accessToken: string;
    refreshToken: string;
    user: { id: string; email: string; role: string; fullName: string };
  };
}

export async function getReauthToken(accessToken: string, actionScope = 'ANY', password = 'FinCoreDemo!2026') {
  const res = await request(app)
    .post('/api/v1/auth/reauth')
    .set('Authorization', `Bearer ${accessToken}`)
    .send({ password, mfaCode: '123456', actionScope });
  if (res.status !== 200) {
    throw new Error(`Reauth failed: ${JSON.stringify(res.body)}`);
  }
  return res.body.data.reauthToken as string;
}
