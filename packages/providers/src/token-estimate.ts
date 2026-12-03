/**
 * Token estimation for providers that omit usage.
 *
 * The gateway must bill something even when an upstream forgets `usage`, so every adapter falls
 * back to a character heuristic. The heuristic is deliberately boring:
 *
 *   tokens = ceil(code points / charsPerToken), minimum 1 for non-empty text, 0 for ""
 *
 * It is explicit (no hidden magic numbers), per-provider overridable, and deterministic, which
 * matters because settlement and replay must agree for the same request.
 *
 * Override precedence:
 *   1. `charsPerToken` passed by the adapter config (programmer intent)
 *   2. `TOKEN_CHARS_PER_TOKEN_<PROVIDER_ID>` from the environment (operator intent)
 *   3. `DEFAULT_CHARS_PER_TOKEN` (4)
 *
 * Provider ids are normalised to an env-safe suffix: `my-provider.v2` →
 * `TOKEN_CHARS_PER_TOKEN_MY_PROVIDER_V2`. Invalid env values are ignored on purpose: this is a
 * billing heuristic, not a reason to fail a provider reload. An invalid explicit config value is
 * a programmer error and throws.
 */

export const DEFAULT_CHARS_PER_TOKEN = 4;

export interface TokenEstimateOptions {
  /** Provider id used to derive the per-provider env key. */
  readonly providerId?: string;
  /** Explicit override; wins over the environment. */
  readonly charsPerToken?: number;
  /** Environment source for the override (defaults to `process.env`). */
  readonly env?: Record<string, string | undefined>;
}

/** `my-provider.v2` → `TOKEN_CHARS_PER_TOKEN_MY_PROVIDER_V2`. */
export function charsPerTokenEnvKey(providerId: string): string {
  const suffix = providerId
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `TOKEN_CHARS_PER_TOKEN_${suffix || 'DEFAULT'}`;
}

/**
 * Resolves the divisor for one provider. Invalid environment values fall back to the default so a
 * typo cannot take the catalog down; an invalid explicit value throws because code, not an
 * operator, supplied it.
 */
export function resolveCharsPerToken(options: TokenEstimateOptions = {}): number {
  if (options.charsPerToken !== undefined) {
    assertPositive(options.charsPerToken, 'charsPerToken');
    return options.charsPerToken;
  }

  if (options.providerId) {
    const env = options.env ?? process.env;
    const raw = env[charsPerTokenEnvKey(options.providerId)];
    if (raw !== undefined && raw.trim() !== '') {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }

  return DEFAULT_CHARS_PER_TOKEN;
}

/**
 * Estimates tokens for one string. Unicode is counted by code point, so an emoji is one character
 * rather than two UTF-16 units. Whitespace is counted as content (we do not trim): a whitespace
 * only prompt is still a non-empty prompt and therefore at least one token.
 */
export function estimateTokens(text: string, options: TokenEstimateOptions = {}): number {
  if (text.length === 0) return 0;
  const charsPerToken = resolveCharsPerToken(options);
  const codePoints = Array.from(text).length;
  return Math.max(1, Math.ceil(codePoints / charsPerToken));
}

/** Prompt-side estimate for a chat request: one estimate per message, summed. */
export function estimateMessagesTokens(
  messages: readonly { readonly content: string }[],
  options: TokenEstimateOptions = {},
): number {
  return messages.reduce((total, message) => total + estimateTokens(message.content, options), 0);
}

/** Embedding inputs bill prompt tokens only; empty inputs contribute nothing. */
export function estimateEmbeddingInputTokens(
  input: readonly string[],
  options: TokenEstimateOptions = {},
): number {
  return input.reduce((total, text) => total + estimateTokens(text, options), 0);
}

function assertPositive(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} must be a positive number, received ${value}`);
  }
}
