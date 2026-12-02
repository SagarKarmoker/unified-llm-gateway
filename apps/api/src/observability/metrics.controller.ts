import { timingSafeEqual } from 'node:crypto';
import { Controller, Get, Header, Headers, Inject, UnauthorizedException } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Env } from '@gateway/config';
import { metrics } from '@gateway/observability';
import { APP_ENV } from '../tokens';

/**
 * Compares a shared token without leaking it through timing.
 * Length is compared first because `timingSafeEqual` throws on different lengths;
 * only the (non-secret) length can differ early.
 */
export function metricsTokenMatches(expected: string, provided: string | undefined): boolean {
  if (!provided) return false;
  const expectedBytes = Buffer.from(expected, 'utf8');
  const providedBytes = Buffer.from(provided, 'utf8');
  if (expectedBytes.length !== providedBytes.length) return false;
  return timingSafeEqual(expectedBytes, providedBytes);
}

@ApiTags('ops')
@Controller()
export class MetricsController {
  constructor(@Inject(APP_ENV) private readonly env: Env) {}

  @Get('metrics')
  @Header('content-type', 'text/plain; version=0.0.4; charset=utf-8')
  @ApiOperation({ summary: 'Prometheus metrics (restrict at the network layer in production)' })
  render(@Headers('x-metrics-token') provided?: string): string {
    const token = this.env.METRICS_TOKEN;
    // Unset token = open scrape (local/dev); set token = every scrape must present it.
    if (token && !metricsTokenMatches(token, provided)) {
      throw new UnauthorizedException('Invalid metrics token');
    }
    return metrics.render();
  }
}
