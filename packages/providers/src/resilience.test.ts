import { describe, expect, it } from 'vitest';
import { CircuitBreaker } from './resilience';

describe('CircuitBreaker', () => {
  it('starts closed and opens after the failure threshold', () => {
    const breaker = new CircuitBreaker({ failureThreshold: 2, cooldownMs: 1_000 });
    expect(breaker.canAttempt('p')).toBe(true);
    breaker.recordFailure('p');
    expect(breaker.state('p')).toBe('closed');
    breaker.recordFailure('p');
    expect(breaker.state('p')).toBe('open');
    expect(breaker.canAttempt('p')).toBe(false);
  });

  it('half-opens after the cooldown and closes on success', () => {
    let now = 0;
    const breaker = new CircuitBreaker({ failureThreshold: 1, cooldownMs: 100, now: () => now });
    breaker.recordFailure('p');
    expect(breaker.canAttempt('p')).toBe(false);
    now = 100;
    expect(breaker.state('p')).toBe('half_open');
    expect(breaker.canAttempt('p')).toBe(true);
    breaker.recordSuccess('p');
    expect(breaker.state('p')).toBe('closed');
  });

  it('re-opens immediately if the half-open probe fails', () => {
    let now = 0;
    const breaker = new CircuitBreaker({ failureThreshold: 3, cooldownMs: 100, now: () => now });
    for (let i = 0; i < 3; i += 1) breaker.recordFailure('p');
    now = 150;
    expect(breaker.state('p')).toBe('half_open');
    breaker.recordFailure('p');
    expect(breaker.state('p')).toBe('open');
  });

  it('isolates providers', () => {
    const breaker = new CircuitBreaker({ failureThreshold: 1, cooldownMs: 100 });
    breaker.recordFailure('a');
    expect(breaker.canAttempt('a')).toBe(false);
    expect(breaker.canAttempt('b')).toBe(true);
  });
});
