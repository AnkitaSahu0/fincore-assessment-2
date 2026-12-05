const SENSITIVE_KEYS = new Set([
  'password',
  'passwordHash',
  'password_hash',
  'token',
  'accessToken',
  'refreshToken',
  'mfaCode',
  'secret',
  'authorization',
]);

export function redactSensitive(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redactSensitive);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEYS.has(k) ? '[REDACTED]' : redactSensitive(v);
    }
    return out;
  }
  return value;
}

export function logInfo(event: string, meta: Record<string, unknown> = {}): void {
  if (process.env.NODE_ENV === 'test') return;
  console.log(
    JSON.stringify({
      level: 'info',
      ts: new Date().toISOString(),
      event,
      ...(redactSensitive(meta) as Record<string, unknown>),
    }),
  );
}

export function logError(event: string, meta: Record<string, unknown> = {}): void {
  if (process.env.NODE_ENV === 'test') return;
  console.error(
    JSON.stringify({
      level: 'error',
      ts: new Date().toISOString(),
      event,
      ...(redactSensitive(meta) as Record<string, unknown>),
    }),
  );
}

export const metrics = {
  httpRequestsTotal: 0,
  httpErrorsTotal: 0,
  transfersCommitted: 0,
  transfersRejected: 0,
  webhooksProcessed: 0,
  webhooksDeduplicated: 0,
  totalLatencyMs: 0,
};
