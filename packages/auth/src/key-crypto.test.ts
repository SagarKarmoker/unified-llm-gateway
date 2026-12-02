import { describe, expect, it } from 'vitest';
import {
  KEY_PREFIX,
  displayPrefix,
  generateApiKey,
  hashApiKey,
  looksLikeApiKey,
  verifyApiKey,
} from './key-crypto';

describe('api key crypto', () => {
  it('generates a prefixed, non-repeating secret', () => {
    const first = generateApiKey();
    const second = generateApiKey();
    expect(first.secret.startsWith(KEY_PREFIX)).toBe(true);
    expect(first.secret).not.toBe(second.secret);
    expect(first.prefix.length).toBeLessThan(first.secret.length);
  });

  it('verifies the correct secret and rejects others', async () => {
    const { secret } = generateApiKey();
    const stored = await hashApiKey(secret);
    expect(stored.startsWith('scrypt$')).toBe(true);
    expect(await verifyApiKey(secret, stored)).toBe(true);
    expect(await verifyApiKey(`${secret}x`, stored)).toBe(false);
  });

  it('rejects unknown hash formats instead of throwing', async () => {
    expect(await verifyApiKey('sk_ullm_abc', 'plaintext')).toBe(false);
    expect(await verifyApiKey('sk_ullm_abc', 'scrypt$bad')).toBe(false);
  });

  it('recognises the key shape', () => {
    expect(looksLikeApiKey(generateApiKey().secret)).toBe(true);
    expect(looksLikeApiKey('sk_short')).toBe(false);
    expect(looksLikeApiKey('')).toBe(false);
  });

  it('derives a stable display prefix', () => {
    const { secret } = generateApiKey();
    expect(displayPrefix(secret)).toBe(secret.slice(0, KEY_PREFIX.length + 8));
  });
});
