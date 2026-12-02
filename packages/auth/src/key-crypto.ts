import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

export const KEY_PREFIX = 'sk_ullm_';
const SALT_BYTES = 16;
const KEY_BYTES = 24;

export interface GeneratedApiKey {
  /** Full secret. Returned to the user exactly once, never persisted. */
  readonly secret: string;
  /** Stable, non-secret identifier used for lookup and display. */
  readonly prefix: string;
}

export function generateApiKey(): GeneratedApiKey {
  const secret = `${KEY_PREFIX}${randomBytes(KEY_BYTES).toString('base64url')}`;
  return { secret, prefix: displayPrefix(secret) };
}

export function displayPrefix(secret: string): string {
  return secret.slice(0, KEY_PREFIX.length + 8);
}

/** `scrypt$<saltHex>$<hashHex>` — self-describing so the format can evolve. */
export async function hashApiKey(secret: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const derived = (await scryptAsync(secret, salt, 32)) as Buffer;
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export async function verifyApiKey(secret: string, stored: string): Promise<boolean> {
  const [scheme, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;

  const expected = Buffer.from(hashHex, 'hex');
  const derived = (await scryptAsync(secret, Buffer.from(saltHex, 'hex'), expected.length)) as Buffer;
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

/** Guard against malformed keys before touching the database. */
export function looksLikeApiKey(value: string): boolean {
  return value.startsWith(KEY_PREFIX) && value.length >= KEY_PREFIX.length + 16;
}
