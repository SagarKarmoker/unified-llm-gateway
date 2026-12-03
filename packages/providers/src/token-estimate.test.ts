import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CHARS_PER_TOKEN,
  charsPerTokenEnvKey,
  estimateEmbeddingInputTokens,
  estimateMessagesTokens,
  estimateTokens,
  resolveCharsPerToken,
} from './token-estimate';

describe('charsPerTokenEnvKey', () => {
  it('normalises provider ids into env-safe suffixes', () => {
    expect(charsPerTokenEnvKey('groq')).toBe('TOKEN_CHARS_PER_TOKEN_GROQ');
    expect(charsPerTokenEnvKey('my-provider.v2')).toBe('TOKEN_CHARS_PER_TOKEN_MY_PROVIDER_V2');
    expect(charsPerTokenEnvKey('  Alt_1 ')).toBe('TOKEN_CHARS_PER_TOKEN_ALT_1');
  });
});

describe('resolveCharsPerToken', () => {
  it('defaults to four characters per token', () => {
    expect(DEFAULT_CHARS_PER_TOKEN).toBe(4);
    expect(resolveCharsPerToken()).toBe(4);
    expect(resolveCharsPerToken({ providerId: 'acme', env: {} })).toBe(4);
  });

  it('honours the per-provider env override', () => {
    expect(
      resolveCharsPerToken({
        providerId: 'acme',
        env: { TOKEN_CHARS_PER_TOKEN_ACME: '2' },
      }),
    ).toBe(2);
    expect(
      resolveCharsPerToken({
        providerId: 'my-provider.v2',
        env: { TOKEN_CHARS_PER_TOKEN_MY_PROVIDER_V2: '3.5' },
      }),
    ).toBe(3.5);
  });

  it('prefers an explicit config value over the environment', () => {
    expect(
      resolveCharsPerToken({
        providerId: 'acme',
        charsPerToken: 5,
        env: { TOKEN_CHARS_PER_TOKEN_ACME: '2' },
      }),
    ).toBe(5);
  });

  it('ignores invalid env values instead of breaking a provider reload', () => {
    for (const invalid of ['', '   ', '0', '-2', 'abc', 'NaN', 'Infinity']) {
      expect(
        resolveCharsPerToken({
          providerId: 'acme',
          env: { TOKEN_CHARS_PER_TOKEN_ACME: invalid },
        }),
      ).toBe(4);
    }
  });

  it('rejects an invalid explicit config value', () => {
    expect(() => resolveCharsPerToken({ charsPerToken: 0 })).toThrow(RangeError);
    expect(() => resolveCharsPerToken({ charsPerToken: Number.NaN })).toThrow(/positive/);
  });
});

describe('estimateTokens', () => {
  it('returns zero for empty text and at least one for any non-empty text', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('a')).toBe(1);
    expect(estimateTokens('    ')).toBe(1);
  });

  it('estimates ASCII at four characters per token, rounded up', () => {
    expect(estimateTokens('1234')).toBe(1);
    expect(estimateTokens('12345')).toBe(2);
    expect(estimateTokens('hello world')).toBe(3);
    expect(estimateTokens('a'.repeat(100))).toBe(25);
  });

  it('counts whitespace as content rather than trimming it away', () => {
    expect(estimateTokens('hello world')).toBe(3);
    expect(estimateTokens('hello world     ')).toBe(4);
    expect(estimateTokens('\n\n\n\n')).toBe(1);
    expect(estimateTokens('a\nb\tc')).toBe(2);
  });

  it('counts unicode by code point, not UTF-16 units', () => {
    // Each emoji is two UTF-16 units but one code point.
    expect(estimateTokens('🙂')).toBe(1);
    expect(estimateTokens('🙂🙂🙂🙂')).toBe(1);
    expect(estimateTokens('🙂'.repeat(8))).toBe(2);
    expect(estimateTokens('héllo wörld')).toBe(3);
    expect(estimateTokens('日本語のテキスト')).toBe(2);
  });

  it('applies an explicit override', () => {
    expect(estimateTokens('12345678', { charsPerToken: 2 })).toBe(4);
    expect(estimateTokens('12345678', { charsPerToken: 8 })).toBe(1);
    expect(estimateTokens('🙂🙂🙂🙂', { charsPerToken: 2 })).toBe(2);
  });

  it('applies a per-provider env override', () => {
    const env = { TOKEN_CHARS_PER_TOKEN_ACME: '8' };
    expect(estimateTokens('12345678', { providerId: 'acme', env })).toBe(1);
    expect(estimateTokens('123456789', { providerId: 'acme', env })).toBe(2);
    // Another provider is unaffected.
    expect(estimateTokens('12345678', { providerId: 'other', env })).toBe(2);
  });
});

describe('estimateMessagesTokens / estimateEmbeddingInputTokens', () => {
  it('sums message content estimates', () => {
    expect(
      estimateMessagesTokens([
        { content: '1234' },
        { content: '12345678' },
        { content: '' },
      ]),
    ).toBe(3);
  });

  it('sums embedding inputs and prices empty input as zero', () => {
    expect(estimateEmbeddingInputTokens(['1234', '12345678'])).toBe(3);
    expect(estimateEmbeddingInputTokens([''])).toBe(0);
    expect(estimateEmbeddingInputTokens([])).toBe(0);
  });
});
