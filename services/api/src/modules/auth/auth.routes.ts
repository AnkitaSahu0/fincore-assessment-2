import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { query, withTransaction } from '../../db/database.js';
import { requireAuth, type UserRole } from '../../middleware/auth.js';
import { sendSuccess } from '../../middleware/context.js';
import { sha256Hex } from '../../utils/crypto.js';
import { ConflictError, UnauthorizedError, ValidationError } from '../../utils/errors.js';
import { recordAudit } from '../audit/audit.service.js';
import { ensureSystemAccounts, postDoubleEntryTransaction } from '../ledger/ledger.service.js';
import { dispatchSandboxNotification } from '../notifications/notifications.service.js';
import { parseMoneyToUnits } from '../../utils/money.js';

export const authRouter = Router();

const registerSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
  fullName: z.string().min(2).max(160),
  phone: z.string().max(32).optional(),
  defaultCurrency: z.enum(['USD', 'EUR', 'GBP']).default('USD'),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  mfaCode: z.string().optional(),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(10),
});

const reauthSchema = z.object({
  password: z.string().min(1),
  mfaCode: z.string().default('123456'),
  actionScope: z.string().min(2).max(64).default('ANY'),
});

function issueTokens(user: { id: string; email: string; role: UserRole; full_name: string }) {
  const accessToken = jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
      fullName: user.full_name,
      type: 'access',
    },
    env.JWT_ACCESS_SECRET,
    { expiresIn: env.JWT_ACCESS_TTL as jwt.SignOptions['expiresIn'] },
  );

  const refreshRaw = crypto.randomBytes(40).toString('hex');
  return { accessToken, refreshRaw };
}

function verifySimulatedMfa(code: string | undefined, mfaEnabled: boolean): boolean {
  if (!mfaEnabled) return true;
  if (!code) return false;
  // Deterministic simulated MFA: accepts standard sandbox OTP "123456" or 6-digit "000000"-"999999" demo override?
  // Strict check: simulated TOTP demo code is "123456" (documented in UI & test-mode guide)
  return code === '123456';
}

authRouter.post('/register', async (req, res, next) => {
  try {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError('Invalid registration payload', parsed.error.flatten());
    }
    const { email, password, fullName, phone, defaultCurrency } = parsed.data;
    const normalizedEmail = email.toLowerCase().trim();

    const existing = await query<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [normalizedEmail]);
    if (existing.rows[0]) {
      throw new ConflictError('EMAIL_EXISTS', 'An account with this email already exists');
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const mfaSecretHash = sha256Hex('SIMULATED_TOTP_SECRET_123456');

    const created = await withTransaction(async (client) => {
      const userRes = await client.query<{
        id: string;
        email: string;
        role: UserRole;
        full_name: string;
        kyc_status: string;
      }>(
        `INSERT INTO users (email, password_hash, full_name, phone, role, kyc_status, mfa_enabled, mfa_secret_hash)
         VALUES ($1, $2, $3, $4, 'customer', 'VERIFIED', TRUE, $5)
         RETURNING id, email, role, full_name, kyc_status`,
        [normalizedEmail, passwordHash, fullName.trim(), phone ?? null, mfaSecretHash],
      );
      const user = userRes.rows[0];

      // Create default simulated customer wallet + account with $1,000.0000 welcome sandbox balance
      const acctNum = `FC-${Math.floor(10000000 + Math.random() * 89999999)}`;
      const acctRes = await client.query<{ id: string }>(
        `INSERT INTO accounts (user_id, account_number, account_type, currency, status, allow_negative)
         VALUES ($1, $2, 'CUSTOMER_WALLET', $3, 'ACTIVE', FALSE)
         RETURNING id`,
        [user.id, acctNum, defaultCurrency],
      );
      const walletRes = await client.query<{ id: string }>(
        `INSERT INTO wallets (user_id, account_id, label, currency, is_simulated)
         VALUES ($1, $2, $3, $4, TRUE)
         RETURNING id`,
        [user.id, acctRes.rows[0].id, `Primary ${defaultCurrency} Wallet (Simulated)`, defaultCurrency],
      );

      const sys = await ensureSystemAccounts(client, defaultCurrency);
      await postDoubleEntryTransaction(client, {
        txType: 'FUNDING',
        status: 'SETTLED',
        currency: defaultCurrency,
        description: 'Simulated welcome sandbox balance',
        correlationId: req.requestId,
        createdBy: user.id,
        entries: [
          { accountId: sys.treasuryId, entryType: 'DEBIT', amountUnits: parseMoneyToUnits('1000.0000') },
          { accountId: acctRes.rows[0].id, entryType: 'CREDIT', amountUnits: parseMoneyToUnits('1000.0000') },
        ],
      });

      const tokens = issueTokens(user);
      const refreshExpires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      await client.query(
        `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, user_agent, ip_address)
         VALUES ($1, $2, $3, $4, $5)`,
        [user.id, sha256Hex(tokens.refreshRaw), refreshExpires, req.headers['user-agent'] ?? null, req.ip ?? null],
      );

      await recordAudit(
        {
          actorUserId: user.id,
          actorRole: user.role,
          action: 'AUTH_REGISTER',
          resourceType: 'user',
          resourceId: user.id,
          requestId: req.requestId,
          ipAddress: req.ip,
          metadata: { defaultCurrency, simulatedWalletId: walletRes.rows[0].id },
        },
        client,
      );

      return { user, tokens, walletId: walletRes.rows[0].id };
    });

    await dispatchSandboxNotification(`welcome-${created.user.id}`, {
      userId: created.user.id,
      channel: 'EMAIL',
      recipient: created.user.email,
      subject: 'Welcome to FinCore (Simulated Environment)',
      body: `Hello ${created.user.full_name}, your simulated ${defaultCurrency} wallet has been provisioned with 1,000.0000 simulated funds. Simulated MFA code: 123456.`,
      correlationId: req.requestId,
    });

    sendSuccess(req, res, 201, {
      user: {
        id: created.user.id,
        email: created.user.email,
        fullName: created.user.full_name,
        role: created.user.role,
        kycStatus: created.user.kyc_status,
      },
      accessToken: created.tokens.accessToken,
      refreshToken: created.tokens.refreshRaw,
      mfaMode: 'SIMULATED_TOTP',
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/login', async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError('Invalid login credentials format', parsed.error.flatten());
    }
    const { email, password, mfaCode } = parsed.data;
    const userRes = await query<{
      id: string;
      email: string;
      password_hash: string;
      full_name: string;
      role: UserRole;
      kyc_status: string;
      mfa_enabled: boolean;
      is_active: boolean;
    }>(
      `SELECT id, email, password_hash, full_name, role, kyc_status, mfa_enabled, is_active
       FROM users WHERE email = $1`,
      [email.toLowerCase().trim()],
    );

    const user = userRes.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      await recordAudit({
        action: 'AUTH_LOGIN_FAILED',
        resourceType: 'user',
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: { email: email.toLowerCase().trim() },
      });
      throw new UnauthorizedError('Invalid email or password');
    }

    if (!user.is_active) {
      throw new UnauthorizedError('Account is suspended; contact platform administrator');
    }

    if (user.mfa_enabled && !mfaCode) {
      sendSuccess(req, res, 200, {
        mfaRequired: true,
        mfaHint: 'Enter simulated MFA code 123456',
      });
      return;
    }

    if (!verifySimulatedMfa(mfaCode, user.mfa_enabled)) {
      await recordAudit({
        actorUserId: user.id,
        actorRole: user.role,
        action: 'AUTH_MFA_FAILED',
        resourceType: 'user',
        resourceId: user.id,
        requestId: req.requestId,
        ipAddress: req.ip,
      });
      throw new UnauthorizedError('Invalid simulated MFA verification code');
    }

    const tokens = issueTokens(user);
    const refreshExpires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    await withTransaction(async (client) => {
      await client.query(`UPDATE users SET last_login_at = NOW() WHERE id = $1`, [user.id]);
      await client.query(
        `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, user_agent, ip_address)
         VALUES ($1, $2, $3, $4, $5)`,
        [user.id, sha256Hex(tokens.refreshRaw), refreshExpires, req.headers['user-agent'] ?? null, req.ip ?? null],
      );
      await recordAudit(
        {
          actorUserId: user.id,
          actorRole: user.role,
          action: 'AUTH_LOGIN_SUCCESS',
          resourceType: 'user',
          resourceId: user.id,
          requestId: req.requestId,
          ipAddress: req.ip,
        },
        client,
      );
    });

    sendSuccess(req, res, 200, {
      mfaRequired: false,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        role: user.role,
        kycStatus: user.kyc_status,
        mfaEnabled: user.mfa_enabled,
      },
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshRaw,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/refresh', async (req, res, next) => {
  try {
    const parsed = refreshSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError('refreshToken is required');
    }
    const tokenHash = sha256Hex(parsed.data.refreshToken);

    const rotated = await withTransaction(async (client) => {
      const rtRes = await client.query<{
        id: string;
        user_id: string;
        expires_at: string;
        revoked_at: string | null;
      }>(
        `SELECT id, user_id, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE`,
        [tokenHash],
      );
      const rt = rtRes.rows[0];
      if (!rt || rt.revoked_at || new Date(rt.expires_at).getTime() < Date.now()) {
        throw new UnauthorizedError('Refresh token is invalid, expired, or revoked');
      }

      const userRes = await client.query<{
        id: string;
        email: string;
        full_name: string;
        role: UserRole;
        is_active: boolean;
      }>(`SELECT id, email, full_name, role, is_active FROM users WHERE id = $1`, [rt.user_id]);
      const user = userRes.rows[0];
      if (!user || !user.is_active) {
        throw new UnauthorizedError('User inactive');
      }

      // Rotate refresh token (revoke old, issue new)
      await client.query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1`, [rt.id]);
      const tokens = issueTokens(user);
      const refreshExpires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      await client.query(
        `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, user_agent, ip_address)
         VALUES ($1, $2, $3, $4, $5)`,
        [user.id, sha256Hex(tokens.refreshRaw), refreshExpires, req.headers['user-agent'] ?? null, req.ip ?? null],
      );

      return { user, tokens };
    });

    sendSuccess(req, res, 200, {
      accessToken: rotated.tokens.accessToken,
      refreshToken: rotated.tokens.refreshRaw,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', requireAuth, async (req, res, next) => {
  try {
    const refreshToken = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : null;
    if (refreshToken) {
      await query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND token_hash = $2`, [
        req.user!.id,
        sha256Hex(refreshToken),
      ]);
    } else {
      await query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, [
        req.user!.id,
      ]);
    }

    await recordAudit({
      actorUserId: req.user!.id,
      actorRole: req.user!.role,
      action: 'AUTH_LOGOUT_REVOKED',
      resourceType: 'session',
      requestId: req.requestId,
      ipAddress: req.ip,
    });

    sendSuccess(req, res, 200, { revoked: true });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/reauth', requireAuth, async (req, res, next) => {
  try {
    const parsed = reauthSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError('Invalid re-authentication payload', parsed.error.flatten());
    }
    const { password, mfaCode, actionScope } = parsed.data;
    const userRes = await query<{ password_hash: string; mfa_enabled: boolean }>(
      `SELECT password_hash, mfa_enabled FROM users WHERE id = $1`,
      [req.user!.id],
    );
    const user = userRes.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      throw new UnauthorizedError('Password verification failed during sensitive re-authentication');
    }
    if (!verifySimulatedMfa(mfaCode, user.mfa_enabled)) {
      throw new UnauthorizedError('Invalid simulated MFA code during re-authentication');
    }

    const rawGrant = `reauth_${crypto.randomBytes(24).toString('hex')}`;
    const expiresAt = new Date(Date.now() + env.REAUTH_TTL_SECONDS * 1000).toISOString();
    await query(
      `INSERT INTO reauth_grants (user_id, grant_hash, action_scope, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [req.user!.id, sha256Hex(rawGrant), actionScope, expiresAt],
    );

    await recordAudit({
      actorUserId: req.user!.id,
      actorRole: req.user!.role,
      action: 'AUTH_SENSITIVE_REAUTH',
      resourceType: 'reauth_grant',
      requestId: req.requestId,
      ipAddress: req.ip,
      metadata: { actionScope },
    });

    sendSuccess(req, res, 200, {
      reauthToken: rawGrant,
      expiresAt,
      actionScope,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const userRes = await query<{
      id: string;
      email: string;
      full_name: string;
      phone: string | null;
      role: UserRole;
      kyc_status: string;
      mfa_enabled: boolean;
      last_login_at: string | null;
      created_at: string;
    }>(
      `SELECT id, email, full_name, phone, role, kyc_status, mfa_enabled, last_login_at, created_at
       FROM users WHERE id = $1`,
      [req.user!.id],
    );
    const sessionsRes = await query<{
      id: string;
      user_agent: string | null;
      ip_address: string | null;
      created_at: string;
      expires_at: string;
      revoked_at: string | null;
    }>(
      `SELECT id, user_agent, ip_address, created_at, expires_at, revoked_at
       FROM refresh_tokens
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 10`,
      [req.user!.id],
    );

    const u = userRes.rows[0];
    sendSuccess(req, res, 200, {
      user: {
        id: u.id,
        email: u.email,
        fullName: u.full_name,
        phone: u.phone,
        role: u.role,
        kycStatus: u.kyc_status,
        mfaEnabled: u.mfa_enabled,
        lastLoginAt: u.last_login_at,
        createdAt: u.created_at,
      },
      sessions: sessionsRes.rows,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.patch('/me/mfa', requireAuth, async (req, res, next) => {
  try {
    const enabled = Boolean(req.body?.mfaEnabled);
    await query(`UPDATE users SET mfa_enabled = $2, updated_at = NOW() WHERE id = $1`, [req.user!.id, enabled]);
    await recordAudit({
      actorUserId: req.user!.id,
      actorRole: req.user!.role,
      action: enabled ? 'MFA_ENABLED' : 'MFA_DISABLED',
      resourceType: 'user',
      resourceId: req.user!.id,
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    sendSuccess(req, res, 200, { mfaEnabled: enabled });
  } catch (err) {
    next(err);
  }
});
