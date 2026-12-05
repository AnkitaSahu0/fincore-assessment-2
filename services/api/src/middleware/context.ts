import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../utils/errors.js';
import { logError, logInfo, metrics } from '../utils/logger.js';

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: 'customer' | 'support_agent' | 'operations_analyst' | 'finance_admin' | 'platform_admin';
  fullName: string;
}

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      user?: AuthenticatedUser;
      rawBody?: string;
    }
  }
}

export function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const requestId = (req.headers['x-request-id'] as string) || crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('x-request-id', requestId);

  const startedAt = performance.now();
  metrics.httpRequestsTotal += 1;

  res.on('finish', () => {
    const durationMs = Math.round((performance.now() - startedAt) * 100) / 100;
    metrics.totalLatencyMs += durationMs;
    if (res.statusCode >= 500) {
      metrics.httpErrorsTotal += 1;
    }
    logInfo('http.request', {
      requestId,
      method: req.method,
      path: req.originalUrl,
      statusCode: res.statusCode,
      durationMs,
      userId: req.user?.id,
    });
  });

  next();
}

export function sendSuccess<T>(
  req: Request,
  res: Response,
  statusCode: number,
  data: T,
  meta?: Record<string, unknown>,
): void {
  res.status(statusCode).json({
    success: true,
    data,
    error: null,
    meta: meta ?? null,
    requestId: req.requestId,
  });
}

export function errorHandlerMiddleware(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      success: false,
      data: null,
      error: {
        code: err.code,
        message: err.message,
        details: err.details ?? null,
      },
      requestId: req.requestId,
    });
    return;
  }

  // Handle PostgreSQL constraint errors safely without leaking schema/SQL
  const pgCode = (err as { code?: string })?.code;
  const pgMessage = (err as { message?: string })?.message ?? '';
  if (pgCode === '23505') {
    res.status(409).json({
      success: false,
      data: null,
      error: { code: 'DUPLICATE_RESOURCE', message: 'A conflicting record already exists.' },
      requestId: req.requestId,
    });
    return;
  }
  if (pgCode === 'P0001' || pgMessage.includes('FinCore')) {
    res.status(422).json({
      success: false,
      data: null,
      error: { code: 'LEDGER_INVARIANT_REJECTED', message: pgMessage || 'Ledger invariant rejected operation.' },
      requestId: req.requestId,
    });
    return;
  }

  logError('http.unhandled_error', {
    requestId: req.requestId,
    message: err instanceof Error ? err.message : String(err),
  });

  res.status(500).json({
    success: false,
    data: null,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred. Reference your requestId with support.',
    },
    requestId: req.requestId,
  });
}
