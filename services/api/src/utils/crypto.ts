import crypto from 'node:crypto';
import { env } from '../config/env.js';

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function canonicalJsonHash(payload: unknown): string {
  const normalized = JSON.stringify(payload, Object.keys((payload as Record<string, unknown>) || {}).sort());
  return sha256Hex(normalized);
}

/**
 * Generates an HMAC-SHA256 webhook signature header: t=<unix_sec>,v1=<hex_hmac>
 */
export function signWebhookPayload(rawPayload: string, timestampSec = Math.floor(Date.now() / 1000)): string {
  const signedContent = `${timestampSec}.${rawPayload}`;
  const sig = crypto
    .createHmac('sha256', env.WEBHOOK_SIGNING_SECRET)
    .update(signedContent)
    .digest('hex');
  return `t=${timestampSec},v1=${sig}`;
}

export function verifyWebhookSignature(
  rawPayload: string,
  headerValue: string | undefined,
  nowSec = Math.floor(Date.now() / 1000),
): { valid: boolean; reason?: string } {
  if (!headerValue) {
    return { valid: false, reason: 'Missing X-FinCore-Signature header' };
  }
  const parts = Object.fromEntries(
    headerValue.split(',').map((kv) => {
      const idx = kv.indexOf('=');
      return idx === -1 ? [kv.trim(), ''] : [kv.slice(0, idx).trim(), kv.slice(idx + 1).trim()];
    }),
  );

  const ts = Number(parts.t);
  const sig = parts.v1;
  if (!Number.isFinite(ts) || !sig) {
    return { valid: false, reason: 'Malformed signature header' };
  }
  if (Math.abs(nowSec - ts) > env.WEBHOOK_TOLERANCE_SECONDS) {
    return { valid: false, reason: 'Webhook timestamp outside tolerance window' };
  }

  const expected = crypto
    .createHmac('sha256', env.WEBHOOK_SIGNING_SECRET)
    .update(`${ts}.${rawPayload}`)
    .digest('hex');

  const sigBuf = Buffer.from(sig, 'hex');
  const expBuf = Buffer.from(expected, 'hex');
  if (sigBuf.length !== expBuf.length) {
    return { valid: false, reason: 'Signature length mismatch' };
  }
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, reason: 'HMAC signature mismatch' };
  }
  return { valid: true };
}
