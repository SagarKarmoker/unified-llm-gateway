import { UnauthorizedException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { Env } from '@gateway/config';
import { metrics } from '@gateway/observability';
import { MetricsController, metricsTokenMatches } from './metrics.controller';

// A metric unique to this suite, so assertions do not depend on other files' order.
metrics.increment('metrics_controller_test_total');

/** 16+ chars, like the METRICS_TOKEN schema enforces. */
const TOKEN = 'metrics-token-0123456789';

/** Constructed directly: no Nest module, no DB, no DI. */
const controllerWith = (METRICS_TOKEN?: string): MetricsController =>
  new MetricsController({ METRICS_TOKEN } as Env);

describe('MetricsController', () => {
  it('renders Prometheus text when no token is configured', () => {
    const body = controllerWith(undefined).render();
    expect(typeof body).toBe('string');
    expect(body).toContain('metrics_controller_test_total');
  });

  it('ignores the header when no token is configured', () => {
    const body = controllerWith(undefined).render('anything');
    expect(body).toContain('metrics_controller_test_total');
  });

  it('renders when the configured token matches the header', () => {
    const body = controllerWith(TOKEN).render(TOKEN);
    expect(body).toContain('metrics_controller_test_total');
  });

  it('rejects a missing header when a token is configured', () => {
    const controller = controllerWith(TOKEN);
    expect(() => controller.render()).toThrow(UnauthorizedException);
    expect(() => controller.render()).toThrow(/metrics token/i);
  });

  it('rejects a wrong token of the same length', () => {
    const controller = controllerWith(TOKEN);
    const sameLength = `${TOKEN.slice(0, -1)}x`;
    expect(sameLength).toHaveLength(TOKEN.length);
    expect(() => controller.render(sameLength)).toThrow(UnauthorizedException);
  });

  it('rejects a wrong token of a different length without throwing from crypto', () => {
    const controller = controllerWith(TOKEN);
    expect(() => controller.render(TOKEN + 'extra')).toThrow(UnauthorizedException);
    expect(() => controller.render('short')).toThrow(UnauthorizedException);
  });

  it('rejects an empty header value when a token is configured', () => {
    const controller = controllerWith(TOKEN);
    expect(() => controller.render('')).toThrow(UnauthorizedException);
  });
});

describe('metricsTokenMatches', () => {
  it('accepts only an exact match', () => {
    expect(metricsTokenMatches(TOKEN, TOKEN)).toBe(true);
    expect(metricsTokenMatches(TOKEN, `${TOKEN} `)).toBe(false);
    expect(metricsTokenMatches(TOKEN, TOKEN.toUpperCase())).toBe(false);
  });

  it('treats an absent or empty header as no match', () => {
    expect(metricsTokenMatches(TOKEN, undefined)).toBe(false);
    expect(metricsTokenMatches(TOKEN, '')).toBe(false);
  });

  it('handles multibyte tokens by comparing bytes', () => {
    const value = 'ünïcode-metrics-token-16';
    expect(metricsTokenMatches(value, value)).toBe(true);
    expect(metricsTokenMatches(value, 'unicode-metrics-token-16')).toBe(false);
  });
});
