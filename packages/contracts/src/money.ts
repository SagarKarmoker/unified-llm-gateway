/**
 * Money is always integer micro-USD. Floats are banned on the money path:
 * 1 USD = 1_000_000 micro-USD. Parsing is string-based to avoid binary float drift.
 */
export type MicroUsd = bigint;

export const MICRO_PER_USD = 1_000_000n;

const DECIMAL = /^-?(0|[1-9]\d*)(?:\.(\d{1,6}))?$/;

/** Parse a decimal USD string (max 6 dp) into micro-USD without floating point. */
export function usdToMicro(usd: string): MicroUsd {
  const match = DECIMAL.exec(usd.trim());
  if (!match) throw new Error(`Invalid USD amount: "${usd}" (max 6 decimal places)`);
  const [, whole, fraction = ''] = match;
  const negative = whole!.startsWith('-');
  const magnitude = BigInt(whole!) * MICRO_PER_USD + BigInt(fraction.padEnd(6, '0'));
  return negative ? -magnitude : magnitude;
}

/** Render micro-USD as a fixed 6 dp decimal string. */
export function microToUsd(micro: MicroUsd): string {
  const negative = micro < 0n;
  const magnitude = negative ? -micro : micro;
  const whole = magnitude / MICRO_PER_USD;
  const fraction = (magnitude % MICRO_PER_USD).toString().padStart(6, '0');
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}

/**
 * Apply a basis-point markup (1000 bps = +10%) with half-up rounding.
 * Used for cost → price: price = cost * (1 + marginBps / 10_000).
 */
export function applyMargin(costMicro: MicroUsd, marginBps: number): MicroUsd {
  if (!Number.isInteger(marginBps) || marginBps < 0) {
    throw new Error(`Invalid margin bps: ${marginBps}`);
  }
  if (costMicro < 0n) throw new Error('Cost cannot be negative');
  const numerator = costMicro * BigInt(10_000 + marginBps);
  const divisor = 10_000n;
  const remainder = numerator % divisor;
  const rounded = numerator / divisor + (remainder * 2n >= divisor ? 1n : 0n);
  return rounded;
}

export function assertNonNegative(micro: MicroUsd, label = 'amount'): void {
  if (micro < 0n) throw new Error(`${label} cannot be negative`);
}
