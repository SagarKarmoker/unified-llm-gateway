import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Stable JSON: keys sorted recursively, no whitespace. Providers sign the sorted form,
 * so re-serialising the raw body must be deterministic.
 */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

export function hmacSha512Hex(secret: string, payload: string): string {
  return createHmac('sha512', secret).update(payload).digest('hex');
}

export function verifyHmacSha512(
  secret: string,
  payload: string,
  signature: string | undefined,
): boolean {
  if (!signature) return false;
  const expected = Buffer.from(hmacSha512Hex(secret, payload), 'utf8');
  const received = Buffer.from(signature.trim().toLowerCase(), 'utf8');
  return expected.length === received.length && timingSafeEqual(expected, received);
}
