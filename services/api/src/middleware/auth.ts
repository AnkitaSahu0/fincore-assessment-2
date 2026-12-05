import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { query } from '../db/database.js';
import { sha256Hex } from '../utils/crypto.js';
import { ForbiddenError, ReauthRequiredError, UnauthorizedError } from '../utils/errors.js';
import type { AuthenticatedUser } from './context.js';

export type UserRole = AuthenticatedUser['role'];

interface AccessJwtPayload {
  sub: string;
  email: string;
  role: UserRole;
  fullName: string;
  type: 'access';
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    next(new UnauthorizedError('Missing or invalid Authorization header'));
    return;
  }
  const token = authHeader.slice(7).trim();
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessJwtPayload;
    if (decoded.type !== 'access') {
      next(new UnauthorizedError('Invalid token type'));
      return;
    }
    req.user = {
      id: decoded.sub,
      email: decoded.email,
      role: decoded.role,
      fullName: decoded.fullName,
    };
    next();
  } catch {
    next(new UnauthorizedError('Access token expired or invalid'));
  }
}

export function requireRoles(...allowed: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new UnauthorizedError());
      return;
    }
    if (!allowed.includes(req.user.role)) {
      next(new ForbiddenError(`Role "${req.user.role}" is not permitted to perform this action`));
      return;
    }
    next();
  };
}

/**
 * Sensitive-action re-authentication check (Assessment 04).
 * Consumes a short-lived `X-Reauth-Token` issued by `/api/v1/auth/reauth`.
 */
export async function verifyReauthGrant(userId: string, rawToken: string | undefined, expectedScope?: string): Promise<void> {
  if (!rawToken) {
    throw new ReauthRequiredError('Header X-Reauth-Token is required for this sensitive operation');
  }
  const hash = sha256Hex(rawToken);
  const res = await query<{ id: string; action_scope: string; expires_at: string; used_at: string | null }>(
    `SELECT id, action_scope, expires_at, used_at
     FROM reauth_grants
     WHERE user_id = $1 AND grant_hash = $2`,
    [userId, hash],
  );
  const grant = res.rows[0];
  if (!grant) {
    throw new ReauthRequiredError('Invalid re-authentication token');
  }
  if (grant.used_at) {
    throw new ReauthRequiredError('Re-authentication token has already been used');
  }
  if (new Date(grant.expires_at).getTime() < Date.now()) {
    throw new ReauthRequiredError('Re-authentication token expired');
  }
  if (expectedScope && grant.action_scope !== 'ANY' && grant.action_scope !== expectedScope) {
    throw new ReauthRequiredError(`Re-authentication token scope mismatch (expected ${expectedScope})`);
  }

  await query(`UPDATE reauth_grants SET used_at = NOW() WHERE id = $1`, [grant.id]);
}

export function requireReauthMiddleware(scope: string) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError();
      }
      const token = req.headers['x-reauth-token'] as string | undefined;
      await verifyReauthGrant(req.user.id, token, scope);
      next();
    } catch (err) {
      next(err);
    }
  };
}
