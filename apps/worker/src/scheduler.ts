import type { Logger } from '@gateway/observability';

export interface TaskRun {
  readonly name: string;
  readonly ok: boolean;
  readonly skipped: boolean;
  readonly durationMs: number;
  readonly detail?: unknown;
  readonly error?: string;
}

/**
 * Cooperative scheduler for periodic jobs.
 *
 * - A job never overlaps itself: a tick that fires while the previous run is still going is
 *   skipped and logged, so a slow reconciliation cannot pile up.
 * - `waitForIdle` lets shutdown finish the in-flight work instead of killing it mid-transaction.
 */
export class Scheduler {
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly inflight = new Map<string, Promise<TaskRun>>();

  constructor(private readonly log: Logger) {}

  async runOnce(name: string, task: () => Promise<unknown>): Promise<TaskRun> {
    const running = this.inflight.get(name);
    if (running) {
      this.log.warn('task_skipped', { task: name, reason: 'previous run still active' });
      return { name, ok: true, skipped: true, durationMs: 0 };
    }

    const startedAt = Date.now();
    const run = (async (): Promise<TaskRun> => {
      try {
        const detail = await task();
        const durationMs = Date.now() - startedAt;
        this.log.info('task_done', { task: name, durationMs, detail });
        return { name, ok: true, skipped: false, durationMs, detail };
      } catch (error) {
        const durationMs = Date.now() - startedAt;
        const message = error instanceof Error ? error.message : String(error);
        this.log.error('task_failed', { task: name, durationMs, error: message });
        return { name, ok: false, skipped: false, durationMs, error: message };
      } finally {
        this.inflight.delete(name);
      }
    })();

    this.inflight.set(name, run);
    return run;
  }

  start(name: string, intervalMs: number, task: () => Promise<unknown>): void {
    if (this.timers.has(name)) throw new Error(`Task already scheduled: ${name}`);
    // Deliberately not unref'd: the worker process must stay alive between ticks.
    const timer = setInterval(() => void this.runOnce(name, task), intervalMs);
    this.timers.set(name, timer);
    this.log.info('task_scheduled', { task: name, intervalMs });
  }

  async waitForIdle(): Promise<void> {
    await Promise.allSettled([...this.inflight.values()]);
  }

  async stop(): Promise<void> {
    for (const timer of this.timers.values()) clearInterval(timer);
    this.timers.clear();
    await this.waitForIdle();
  }
}
