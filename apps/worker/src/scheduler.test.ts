import { describe, expect, it } from 'vitest';
import { Scheduler } from './scheduler';

function logger() {
  const lines: Array<{ level: string; message: string; fields?: Record<string, unknown> }> = [];
  return {
    lines,
    debug: () => undefined,
    info: (message: string, fields?: Record<string, unknown>) => lines.push({ level: 'info', message, fields }),
    warn: (message: string, fields?: Record<string, unknown>) => lines.push({ level: 'warn', message, fields }),
    error: (message: string, fields?: Record<string, unknown>) => lines.push({ level: 'error', message, fields }),
  };
}

describe('Scheduler', () => {
  it('runs a task and reports success', async () => {
    const log = logger();
    const scheduler = new Scheduler(log);
    const run = await scheduler.runOnce('reap', async () => ({ released: 2 }));
    expect(run).toMatchObject({ ok: true, skipped: false, detail: { released: 2 } });
    expect(log.lines.map((line) => line.message)).toContain('task_done');
  });

  it('reports failures without throwing', async () => {
    const log = logger();
    const scheduler = new Scheduler(log);
    const run = await scheduler.runOnce('reconcile', async () => {
      throw new Error('db down');
    });
    expect(run).toMatchObject({ ok: false, error: 'db down' });
    expect(log.lines.some((line) => line.level === 'error')).toBe(true);
  });

  it('skips an overlapping run of the same task', async () => {
    const log = logger();
    const scheduler = new Scheduler(log);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));

    const first = scheduler.runOnce('slow', async () => {
      await gate;
      return 'first';
    });
    const second = await scheduler.runOnce('slow', async () => 'second');
    expect(second).toMatchObject({ skipped: true });

    release();
    expect(await first).toMatchObject({ ok: true, detail: 'first' });
    expect(log.lines.some((line) => line.message === 'task_skipped')).toBe(true);
  });

  it('waits for in-flight work on stop', async () => {
    const log = logger();
    const scheduler = new Scheduler(log);
    let finished = false;
    void scheduler.runOnce('slow', async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      finished = true;
    });
    await scheduler.stop();
    expect(finished).toBe(true);
  });
});
