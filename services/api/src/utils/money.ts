import { ValidationError } from './errors.js';

const SCALE = 10_000n; // 4 decimal places matching NUMERIC(19, 4)

/**
 * Parses a decimal string (e.g., "123.45" or "123.4500") into exact 4dp BigInt minor units.
 * Rejects numbers/floats at runtime boundaries to avoid IEEE-754 precision loss.
 */
export function parseMoneyToUnits(raw: string): bigint {
  const trimmed = raw.trim();
  if (!/^-?\d+(\.\d{1,4})?$/.test(trimmed)) {
    throw new ValidationError(`Invalid monetary amount format: "${raw}". Use decimal string with up to 4 decimal places.`);
  }
  const negative = trimmed.startsWith('-');
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [wholePart, fracPart = ''] = unsigned.split('.');
  const paddedFrac = fracPart.padEnd(4, '0');
  const units = BigInt(wholePart) * SCALE + BigInt(paddedFrac);
  return negative ? -units : units;
}

export function formatUnitsToMoney(units: bigint): string {
  const negative = units < 0n;
  const abs = negative ? -units : units;
  const whole = abs / SCALE;
  const frac = (abs % SCALE).toString().padStart(4, '0');
  return `${negative ? '-' : ''}${whole.toString()}.${frac}`;
}

export function parseDbNumeric(val: unknown): bigint {
  if (typeof val === 'bigint') return val * SCALE;
  if (typeof val === 'string') return parseMoneyToUnits(val);
  if (typeof val === 'number') return parseMoneyToUnits(val.toFixed(4));
  throw new Error(`Unexpected numeric value from DB: ${String(val)}`);
}
