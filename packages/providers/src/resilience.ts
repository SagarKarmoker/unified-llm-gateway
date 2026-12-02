export interface CircuitBreakerOptions {
  /** Consecutive failures before the circuit opens. */
  readonly failureThreshold: number;
  /** How long an open circuit waits before a half-open probe. */
  readonly cooldownMs: number;
  readonly now?: () => number;
}

export type CircuitState = 'closed' | 'open' | 'half_open';

interface Circuit {
  state: CircuitState;
  failures: number;
  openedAt: number;
}

/**
 * Per-provider circuit breaker.
 *
 * `closed`  — traffic flows.
 * `open`    — traffic is skipped until the cooldown elapses.
 * `half_open` — one probe is allowed; success closes, failure re-opens.
 */
export class CircuitBreaker {
  private readonly circuits = new Map<string, Circuit>();
  private readonly now: () => number;

  constructor(private readonly options: CircuitBreakerOptions) {
    this.now = options.now ?? Date.now;
  }

  state(providerId: string): CircuitState {
    const circuit = this.circuits.get(providerId);
    if (!circuit) return 'closed';
    if (circuit.state === 'open' && this.now() - circuit.openedAt >= this.options.cooldownMs) {
      circuit.state = 'half_open';
    }
    return circuit.state;
  }

  canAttempt(providerId: string): boolean {
    return this.state(providerId) !== 'open';
  }

  recordSuccess(providerId: string): void {
    this.circuits.set(providerId, { state: 'closed', failures: 0, openedAt: 0 });
  }

  recordFailure(providerId: string): void {
    const circuit = this.circuits.get(providerId) ?? { state: 'closed', failures: 0, openedAt: 0 };
    circuit.failures += 1;
    const threshold = circuit.state === 'half_open' ? 1 : this.options.failureThreshold;
    if (circuit.failures >= threshold) {
      circuit.state = 'open';
      circuit.openedAt = this.now();
    }
    this.circuits.set(providerId, circuit);
  }
}
