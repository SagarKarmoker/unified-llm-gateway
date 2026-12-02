import { describe, expect, it } from 'vitest';
import { httpObservability } from './http-observability';

function harness() {
  const headers: Record<string, string> = {};
  const listeners: Record<string, () => void> = {};
  const logs: { message: string; fields?: Record<string, unknown> }[] = [];
  const response = {
    statusCode: 201,
    setHeader: (key: string, value: string) => {
      headers[key] = value;
    },
    on: (event: string, listener: () => void) => {
      listeners[event] = listener;
    },
  };
  const request = {
    method: 'POST',
    headers: {} as Record<string, string>,
    baseUrl: '/v1',
    route: { path: '/chat/completions' },
    path: '/v1/chat/completions',
  };
  const logger = {
    debug: () => undefined,
    info: (message: string, fields?: Record<string, unknown>) => logs.push({ message, fields }),
    warn: () => undefined,
    error: () => undefined,
  };
  return { request, response, headers, listeners, logs, logger };
}

describe('httpObservability', () => {
  it('sets a request id, logs on finish and counts the matched route', () => {
    const h = harness();
    let nextCalls = 0;
    httpObservability(h.logger as never)(
      h.request as never,
      h.response as never,
      () => {
        nextCalls += 1;
      },
    );

    expect(nextCalls).toBe(1);
    expect(h.headers['x-request-id']).toMatch(/^req_/);

    h.listeners.finish?.();
    const entry = h.logs.find((line) => line.message === 'http_request');
    expect(entry?.fields).toMatchObject({
      method: 'POST',
      route: '/v1/chat/completions',
      status: 201,
    });
    expect(typeof entry?.fields?.durationMs).toBe('number');
  });

  it('reuses an incoming request id and never logs the body', () => {
    const h = harness();
    h.request.headers['x-request-id'] = 'req_caller';
    httpObservability(h.logger as never)(h.request as never, h.response as never, () => undefined);

    expect(h.headers['x-request-id']).toBe('req_caller');
    h.listeners.finish?.();
    const serialised = JSON.stringify(h.logs);
    expect(serialised).not.toContain('messages');
    expect(serialised).not.toContain('content');
  });

  it('falls back to the raw path when no route matched', () => {
    const h = harness();
    h.request.route = undefined as never;
    httpObservability(h.logger as never)(h.request as never, h.response as never, () => undefined);
    h.listeners.finish?.();
    const entry = h.logs.find((line) => line.message === 'http_request');
    expect(entry?.fields?.route).toBe('/v1/v1/chat/completions');
  });
});
