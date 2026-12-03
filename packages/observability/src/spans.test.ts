import { describe, expect, it } from 'vitest';
import {
  activeSpanName,
  addSpanAttribute,
  beginSpan,
  createSpanCollector,
  currentSpanCollector,
  recordSpan,
  renderSpanTree,
  runWithSpanContext,
  spanContextActive,
  withSpan,
} from './spans';

describe('span context', () => {
  it('nests spans, keeps attributes and returns the completed list', () => {
    const collector = createSpanCollector();
    const value = runWithSpanContext(collector, () =>
      withSpan('http', () => {
        addSpanAttribute('route', '/v1/chat/completions');
        const inner = withSpan('body_parse', () => 'parsed', { bytes: 42 });
        withSpan('response_write', () => undefined);
        return inner;
      }),
    );

    expect(value).toBe('parsed');
    const spans = collector.spans;
    expect(spans.map((span) => span.name)).toEqual(['body_parse', 'response_write', 'http']);

    const root = spans.find((span) => span.name === 'http')!;
    const child = spans.find((span) => span.name === 'body_parse')!;
    expect(root.parentId).toBeNull();
    expect(root.attributes).toMatchObject({ route: '/v1/chat/completions' });
    expect(child.parentId).toBe(root.id);
    expect(child.attributes).toMatchObject({ bytes: 42 });
    expect(child.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('builds a tree and renders it compactly with depth indentation', () => {
    const collector = createSpanCollector();
    runWithSpanContext(collector, () => {
      withSpan('http', () => {
        withSpan('body_parse', () => undefined, { bytes: 7 });
        withSpan('response_write', () => undefined);
      });
    });

    const tree = collector.tree();
    expect(tree).toHaveLength(1);
    expect(tree[0]?.name).toBe('http');
    expect(tree[0]?.children.map((child) => child.name)).toEqual([
      'body_parse',
      'response_write',
    ]);

    const lines = renderSpanTree(collector.spans);
    expect(lines).toHaveLength(3);
    // Parent first, then children in completion order.
    expect(lines[0]).toMatch(/^http \d+(\.\d+)?ms$/);
    expect(lines[1]).toMatch(/^ {2}body_parse \d+(\.\d+)?ms \{bytes=7\}$/);
    expect(lines[2]).toMatch(/^ {2}response_write \d+(\.\d+)?ms$/);
    expect(renderSpanTree(collector.spans, { attributes: false })[1]).not.toContain('bytes');
  });

  it('is a transparent no-op outside a request', () => {
    expect(spanContextActive()).toBe(false);
    expect(currentSpanCollector()).toBeUndefined();
    expect(beginSpan('nobody-has-a-parent')).toBeUndefined();

    // Values, promises and errors all pass through untouched.
    expect(withSpan('orphan', () => 41 + 1)).toBe(42);
    expect(() =>
      withSpan('orphan', () => {
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(() => {
      addSpanAttribute('route', '/nowhere');
      recordSpan('orphan', 5);
    }).not.toThrow();
    expect(activeSpanName()).toBeUndefined();

    return expect(withSpan('orphan', () => Promise.resolve('async-value'))).resolves.toBe(
      'async-value',
    );
  });

  it('records a failed async span instead of losing it', async () => {
    const collector = createSpanCollector();
    await runWithSpanContext(collector, async () => {
      await expect(
        withSpan('provider_call', async () => {
          await Promise.resolve();
          throw new Error('upstream 500');
        }),
      ).rejects.toThrow('upstream 500');
    });

    expect(collector.spans).toHaveLength(1);
    expect(collector.spans[0]).toMatchObject({
      name: 'provider_call',
      attributes: { failed: true },
    });
  });

  it('records pre-measured stages under the open parent and mirrors them to the hook', () => {
    const seen: string[] = [];
    const collector = createSpanCollector((span) => seen.push(span.name));
    runWithSpanContext(collector, () => {
      withSpan('http', () => {
        const record = beginSpan('stage')!;
        record.end();
        withSpan('auth', () => recordSpan('key_lookup', 1.25, { cached: true }));
      });
    });

    const keyLookup = collector.spans.find((span) => span.name === 'key_lookup')!;
    const auth = collector.spans.find((span) => span.name === 'auth')!;
    expect(keyLookup.parentId).toBe(auth.id);
    expect(keyLookup.durationMs).toBe(1.25);
    expect(seen).toEqual(['stage', 'key_lookup', 'auth', 'http']);
    expect(collector.totalMs).toBeGreaterThanOrEqual(0);
  });

  it('ends a span once, keeps the attribute bag and exposes the innermost span name', () => {
    const collector = createSpanCollector();
    runWithSpanContext(collector, () => {
      const span = beginSpan('provider_call', { provider: 'mock' })!;
      expect(activeSpanName()).toBe('provider_call');
      span.setAttribute('status', 200);
      const completed = span.end({ tokens: 11 })!;
      expect(span.end()).toBeUndefined();
      expect(completed.attributes).toMatchObject({ provider: 'mock', status: 200, tokens: 11 });
      expect(activeSpanName()).toBeUndefined();
    });

    expect(collector.spans).toHaveLength(1);
    collector.clear();
    expect(collector.spans).toEqual([]);
  });
});
