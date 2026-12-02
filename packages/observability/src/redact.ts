const SENSITIVE = [
  'password',
  'secret',
  'token',
  'authorization',
  'cookie',
  'apikey',
  'api_key',
  'key_hash',
  'prompt',
  'messages',
  'content',
  'email',
];

export const REDACTED = '[redacted]';

function isSensitive(key: string): boolean {
  const normalised = key.toLowerCase().replace(/[^a-z0-9_]/g, '');
  return SENSITIVE.some((needle) => normalised.includes(needle));
}

/**
 * Deep-redacts values for logging. Anything that can hold a prompt, a credential or PII
 * is replaced — not truncated — so it cannot leak through a partial string.
 */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[depth-limit]';
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      result[key] = isSensitive(key) ? REDACTED : redact(entry, depth + 1);
    }
    return result;
  }
  return value;
}
