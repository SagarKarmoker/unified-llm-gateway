import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { metrics, type Logger } from '@gateway/observability';

/**
 * Route label shared by the access log and the span tree. Matched routes keep cardinality low;
 * unmatched paths collapse to the raw path (TD-17).
 */
export function routeLabel(request: Request): string {
  return `${request.baseUrl}${(request.route?.path as string | undefined) ?? request.path}`;
}

/**
 * Request id, access log and RED metrics. Runs on every request and never touches
 * the body, so prompts cannot leak into logs.
 */
export function httpObservability(logger: Logger) {
  return (request: Request, response: Response, next: NextFunction): void => {
    const incoming = request.headers['x-request-id'];
    const requestId =
      typeof incoming === 'string' && incoming.trim() ? incoming.trim() : `req_${randomUUID()}`;
    request.headers['x-request-id'] = requestId;
    response.setHeader('x-request-id', requestId);
    const startedAt = process.hrtime.bigint();

    response.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      const route = routeLabel(request);
      metrics.increment('http_requests_total', {
        method: request.method,
        route,
        status: response.statusCode,
      });
      metrics.observe('http_request_duration_ms', { method: request.method, route }, durationMs);

      logger.info('http_request', {
        requestId,
        method: request.method,
        route,
        status: response.statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
        apiKeyId: (request as Request & { apiKeyId?: string }).apiKeyId,
      });
    });

    next();
  };
}
