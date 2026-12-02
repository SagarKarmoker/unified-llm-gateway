import { describe, expect, it } from 'vitest';
import { MetricsRegistry } from './metrics';
import { REDACTED, redact } from './redact';
import { createLogger } from './logger';

describe('MetricsRegistry', () => {
  it('renders counters with sorted labels', () => {
    const registry = new MetricsRegistry();
    registry.increment('http_requests_total', { method: 'GET', status: 200 });
    registry.increment('http_requests_total', { method: 'GET', status: 200 });
    const text = registry.render();
    expect(text).toContain('# TYPE http_requests_total counter');
    expect(text).toContain('http_requests_total{method="GET",status="200"} 2');
  });

  it('renders histogram buckets, sum and count', () => {
    const registry = new MetricsRegistry([10, 100]);
    registry.observe('latency_ms', { route: '/v1/models' }, 5);
    registry.observe('latency_ms', { route: '/v1/models' }, 50);
    const text = registry.render();
    expect(text).toContain('latency_ms_bucket{route="/v1/models",le="10"} 1');
    expect(text).toContain('latency_ms_bucket{route="/v1/models",le="100"} 2');
    expect(text).toContain('latency_ms_bucket{route="/v1/models",le="+Inf"} 2');
    expect(text).toContain('latency_ms_count{route="/v1/models"} 2');
    expect(text).toContain('latency_ms_sum{route="/v1/models"} 55');
  });
});

describe('redact', () => {
  it('redacts credentials, prompts and PII at any depth', () => {
    const result = redact({
      requestId: 'req_1',
      authorization: 'Bearer sk_ullm_secret',
      user: { email: 'a@b.c', name: 'A' },
      messages: [{ content: 'my private prompt' }],
      nested: { password: 'hunter2' },
    }) as any;

    expect(result.requestId).toBe('req_1');
    expect(result.user.name).toBe('A');
    expect(result.authorization).toBe(REDACTED);
    expect(result.user.email).toBe(REDACTED);
    expect(result.messages).toBe(REDACTED);
    expect(result.nested.password).toBe(REDACTED);
  });
});

describe('createLogger', () => {
  it('emits json lines and respects the level', () => {
    const lines: string[] = [];
    const logger = createLogger('warn', (line) => lines.push(line));
    logger.info('ignored');
    logger.error('failed', { apiKey: 'sk_ullm_secret', requestId: 'req_1' });

    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0]!);
    expect(entry.level).toBe('error');
    expect(entry.apiKey).toBe(REDACTED);
    expect(entry.requestId).toBe('req_1');
  });
});
