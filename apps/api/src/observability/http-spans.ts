import type { NextFunction, Request, RequestHandler, Response } from 'express';
import {
  beginSpan,
  createSpanCollector,
  currentSpanRecorder,
  metrics,
  renderSpanTree,
  runWithSpanContext,
  type Logger,
} from '@gateway/observability';
import { routeLabel } from './http-observability';

export interface HttpSpansOptions {
  /**
   * Emit the compact `http_spans` log line. Instrumentation itself always runs — it is a handful
   * of `hrtime` calls per request and feeds `gateway_spans_total`.
   */
  traceSpans?: boolean;
}

interface WriteStats {
  bytes: number;
  chunks: number;
  durationMs: number;
}

function chunkSize(chunk: unknown): number {
  if (typeof chunk === 'string') return Buffer.byteLength(chunk);
  const byteLength = (chunk as { byteLength?: unknown } | null | undefined)?.byteLength;
  return typeof byteLength === 'number' ? byteLength : 0;
}

/**
 * Wraps `write`/`end` to attribute the time spent flushing the response to the request.
 * Returns a snapshot function so the caller can report on `finish`.
 */
function instrumentResponseWrites(response: Response): () => WriteStats {
  const originalWrite = response.write.bind(response) as (...args: unknown[]) => boolean;
  const originalEnd = response.end.bind(response) as (...args: unknown[]) => Response;
  let bytes = 0;
  let chunks = 0;
  let durationMs = 0;

  const measure = (chunk: unknown, run: () => unknown): unknown => {
    const startedAt = process.hrtime.bigint();
    try {
      return run();
    } finally {
      durationMs += Number(process.hrtime.bigint() - startedAt) / 1e6;
      chunks += 1;
      bytes += chunkSize(chunk);
    }
  };

  response.write = ((chunk: unknown, ...rest: unknown[]) =>
    measure(chunk, () => originalWrite(chunk, ...rest))) as Response['write'];

  response.end = ((chunk?: unknown, ...rest: unknown[]) =>
    chunk === undefined && rest.length === 0
      ? measure(undefined, () => originalEnd())
      : measure(chunk, () => originalEnd(chunk, ...rest))) as Response['end'];

  return () => ({ bytes, chunks, durationMs });
}

/**
 * Root `http` span per request plus cheap stage spans (response write here, `body_parse` through
 * `instrumentBodyParse`). Auth, rate limiting, the provider call and settlement are not reachable
 * from plain middleware, so they stay un-instrumented rather than being fake-timed.
 *
 * Mount it right after the access-log middleware and before body parsing so the root span covers
 * the whole request. `TRACE_SPANS=true` turns the per-request `http_spans` line on (main.ts).
 */
export function httpSpans(logger: Logger, options: HttpSpansOptions = {}) {
  const traceSpans = options.traceSpans ?? false;

  return (request: Request, response: Response, next: NextFunction): void => {
    const collector = createSpanCollector((span) =>
      metrics.increment('gateway_spans_total', { name: span.name }),
    );

    runWithSpanContext(collector, () => {
      const requestId = String(request.headers['x-request-id'] ?? 'unknown');
      const root = beginSpan('http', { requestId, method: request.method });
      // Bound before any later stage opens a span, so finished stages hang off the root.
      const record = currentSpanRecorder();
      const writeStats = instrumentResponseWrites(response);

      response.on('finish', () => {
        const writes = writeStats();
        const route = routeLabel(request);
        record?.('response_write', writes.durationMs, {
          bytes: writes.bytes,
          chunks: writes.chunks,
        });
        root?.setAttribute('route', route);
        root?.setAttribute('status', response.statusCode);
        root?.end();

        if (!traceSpans) return;
        logger.info('http_spans', {
          requestId,
          route,
          status: response.statusCode,
          totalMs: Math.round(collector.totalMs * 100) / 100,
          spanTree: renderSpanTree(collector.spans),
        });
      });

      next();
    });
  };
}

/**
 * Records the time an express body parser spends on the request as a `body_parse` span.
 * The recorder is bound on entry, so the span attaches to the root even though the parser
 * finishes asynchronously. Outside a span context — or for a request without a body — the parser
 * runs untouched, so GETs do not pollute the span tree with 0 ms stages.
 */
export function instrumentBodyParse(parser: RequestHandler): RequestHandler {
  return (request, response, next) => {
    const record = currentSpanRecorder();
    const contentLength = request.headers?.['content-length'];
    const hasBody =
      (typeof contentLength === 'string' && contentLength !== '0') ||
      Boolean(request.headers?.['transfer-encoding']);
    if (!record || !hasBody) {
      parser(request, response, next);
      return;
    }
    const startedAt = process.hrtime.bigint();
    parser(request, response, (error?: unknown) => {
      record('body_parse', Number(process.hrtime.bigint() - startedAt) / 1e6, {
        failed: Boolean(error),
      });
      next(error);
    });
  };
}
