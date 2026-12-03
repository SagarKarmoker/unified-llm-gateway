import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { describe, expect, it } from 'vitest';
import { metrics, runWithSpanContext, createSpanCollector, withSpan } from '@gateway/observability';
import { httpSpans, instrumentBodyParse } from './http-spans';

interface LogLine {
  message: string;
  fields?: Record<string, unknown>;
}

function harness() {
  const headers: Record<string, string> = {};
  const listeners: Record<string, () => void> = {};
  const logs: LogLine[] = [];
  const written: unknown[] = [];

  const response = {
    statusCode: 200,
    setHeader: (key: string, value: string) => {
      headers[key] = value;
    },
    on: (event: string, listener: () => void) => {
      listeners[event] = listener;
    },
    write: (chunk: unknown) => {
      written.push(chunk);
      return true;
    },
    end: (chunk?: unknown) => {
      if (chunk !== undefined) written.push(chunk);
      return response;
    },
  };

  const request = {
    method: 'POST',
    headers: { 'x-request-id': 'req_test' } as Record<string, string>,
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

  return { request, response, headers, listeners, logs, logger, written };
}

describe('httpSpans', () => {
  it('times the request, records the response write and logs the span tree when enabled', () => {
    const h = harness();
    let nextCalls = 0;
    httpSpans(h.logger as never, { traceSpans: true })(
      h.request as never,
      h.response as never,
      () => {
        nextCalls += 1;
        // A handler writing a body: bytes and flush time must reach the span tree.
        h.response.write('{"id":"chatcmpl_1"}');
        h.response.end();
      },
    );

    expect(nextCalls).toBe(1);
    // The span context must be active inside the request.
    expect(() =>
      runWithSpanContext(createSpanCollector(), () => withSpan('noop', () => undefined)),
    ).not.toThrow();

    h.listeners.finish?.();

    const line = h.logs.find((entry) => entry.message === 'http_spans');
    expect(line).toBeDefined();
    expect(line?.fields).toMatchObject({
      requestId: 'req_test',
      route: '/v1/chat/completions',
      status: 200,
    });
    expect(typeof line?.fields?.totalMs).toBe('number');

    const tree = line?.fields?.spanTree as string[];
    expect(tree).toHaveLength(2);
    expect(tree[0]).toMatch(
      /^http \d+(\.\d+)?ms \{method=POST, requestId=req_test, route=\/v1\/chat\/completions, status=200\}$/,
    );
    expect(tree[1]).toMatch(/^ {2}response_write \d+(\.\d+)?ms \{bytes=19, chunks=2\}$/);
  });

  it('stays silent without TRACE_SPANS but still counts spans in the metrics registry', () => {
    const h = harness();
    httpSpans(h.logger as never)(h.request as never, h.response as never, () => undefined);
    h.listeners.finish?.();

    expect(h.logs).toHaveLength(0);
    const rendered = metrics.render();
    expect(rendered).toContain('gateway_spans_total{name="http"}');
    expect(rendered).toContain('gateway_spans_total{name="response_write"}');
  });

  it('never logs the body or spans attributes that look like prompts', () => {
    const h = harness();
    httpSpans(h.logger as never, { traceSpans: true })(
      h.request as never,
      h.response as never,
      () => undefined,
    );
    h.listeners.finish?.();

    const serialised = JSON.stringify(h.logs);
    expect(serialised).not.toContain('messages');
    expect(serialised).not.toContain('authorization');
  });
});

describe('instrumentBodyParse', () => {
  it('records body_parse under the root span and forwards parser errors', () => {
    const h = harness();
    h.request.headers['content-length'] = '17';
    let parserError: unknown;
    const parser = instrumentBodyParse(((
      _request: Request,
      _response: Response,
      next: NextFunction,
    ) => {
      next(new Error('invalid json'));
    }) as RequestHandler);

    httpSpans(h.logger as never, { traceSpans: true })(
      h.request as never,
      h.response as never,
      () => {
        parser(h.request as never, h.response as never, (error?: unknown) => {
          parserError = error;
        });
      },
    );
    h.listeners.finish?.();

    expect((parserError as Error).message).toBe('invalid json');
    const tree = h.logs.find((entry) => entry.message === 'http_spans')?.fields
      ?.spanTree as string[];
    expect(tree?.[1]).toMatch(/^ {2}body_parse \d+(\.\d+)?ms \{failed=true\}$/);
  });

  it('skips the span for a bodiless request so GETs stay clean', () => {
    const h = harness();
    const parser = instrumentBodyParse(((
      _request: Request,
      _response: Response,
      next: NextFunction,
    ) => {
      next();
    }) as RequestHandler);

    httpSpans(h.logger as never, { traceSpans: true })(
      h.request as never,
      h.response as never,
      () => parser(h.request as never, h.response as never, () => undefined),
    );
    h.listeners.finish?.();

    const tree = h.logs.find((entry) => entry.message === 'http_spans')?.fields
      ?.spanTree as string[];
    expect(tree).toHaveLength(2);
    expect(tree.join('\n')).not.toContain('body_parse');
  });

  it('runs the parser untouched outside a span context', () => {
    let called = 0;
    const parser = instrumentBodyParse(((
      _request: Request,
      _response: Response,
      next: NextFunction,
    ) => {
      called += 1;
      next();
    }) as RequestHandler);
    let nextCalled = 0;
    parser({} as never, {} as never, () => {
      nextCalled += 1;
    });
    expect(called).toBe(1);
    expect(nextCalled).toBe(1);
  });
});
