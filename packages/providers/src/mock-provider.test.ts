import { describe, expect, it } from 'vitest';
import { GatewayError } from '@gateway/contracts';
import { MockProvider } from './mock-provider';
import { ProviderRegistry } from './registry';

const request = {
  model: 'mock/echo',
  messages: [{ role: 'user' as const, content: 'hello there' }],
  stream: false,
};

describe('MockProvider', () => {
  it('returns a deterministic completion with usage', async () => {
    const provider = new MockProvider();
    const first = await provider.chat(request, new AbortController().signal);
    const second = await provider.chat(request, new AbortController().signal);

    expect(first.content).toBe('mock response to: hello there');
    expect(first.usage.completionTokens).toBeGreaterThan(0);
    expect(first.usage.promptTokens).toBeGreaterThan(0);
    expect(second).toEqual(first);
  });

  it('streams chunks and ends with usage', async () => {
    const provider = new MockProvider();
    const chunks = [];
    for await (const chunk of provider.streamChat(request, new AbortController().signal)) {
      chunks.push(chunk);
    }
    const last = chunks[chunks.length - 1]!;
    expect(last.done).toBe(true);
    expect(last.usage).toBeDefined();
    expect(chunks.filter((chunk) => !chunk.done).length).toBeGreaterThan(1);
  });

  it('prices deterministically', () => {
    const provider = new MockProvider(2n);
    expect(provider.estimateCostMicro({ promptTokens: 3, completionTokens: 4 }, 'mock/echo')).toBe(14n);
  });
});

describe('ProviderRegistry', () => {
  it('resolves the first provider that supports the model', () => {
    const mock = new MockProvider();
    const registry = new ProviderRegistry().register(mock);
    expect(registry.resolve('mock/echo')).toBe(mock);
    expect(registry.resolveAll('mock/echo')).toEqual([mock]);
  });

  it('rejects unknown models with a public error', () => {
    const registry = new ProviderRegistry().register(new MockProvider());
    expect(() => registry.resolve('openai/gpt-4o')).toThrow(GatewayError);
  });

  it('rejects duplicate provider ids', () => {
    const registry = new ProviderRegistry().register(new MockProvider());
    expect(() => registry.register(new MockProvider())).toThrow(/already registered/);
  });
});
