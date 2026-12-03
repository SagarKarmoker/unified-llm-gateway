import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, beforeAll } from 'vitest';

/**
 * Arg parsing and statistics of the latency harness that lives at the repo root
 * (`scripts/bench.mjs`, plain node, zero dependencies, run by hand or from the VM). It is imported
 * dynamically so the plain-JS script needs no type declarations and vitest exercises the real file.
 */
interface BenchModule {
  DEFAULTS: Record<string, unknown>;
  UsageError: new (message: string) => Error;
  parseArgs(
    argv: string[],
    env?: Record<string, string | undefined>,
  ): Record<string, unknown>;
  percentile(sorted: number[], p: number): number;
  summarize(samples: number[]): Record<string, number>;
  buildReport(
    options: Record<string, unknown>,
    measured: Record<string, unknown>,
    warmup: Record<string, unknown>,
  ): Record<string, any>;
  formatHumanReport(report: Record<string, any>, options: Record<string, unknown>): string;
}

const benchModuleUrl = pathToFileURL(join(process.cwd(), 'scripts/bench.mjs')).href;
let bench: BenchModule;

beforeAll(async () => {
  bench = (await import(benchModuleUrl)) as BenchModule;
});

const KEY = 'sk_ullm_test_key';

describe('scripts/bench.mjs argument parsing', () => {
  it('falls back to defaults and the environment for url and key', () => {
    const options = bench.parseArgs([], { GATEWAY_KEY: KEY, API_URL: 'http://vm:8080' });
    expect(options).toMatchObject({
      url: 'http://vm:8080',
      key: KEY,
      model: 'mock/echo',
      concurrency: 10,
      iterations: 200,
      durationSeconds: 0,
      warmup: 10,
      maxP97: 80,
      maxErrorRate: 0,
      json: false,
      help: false,
    });
  });

  it('accepts both --flag value and --flag=value spellings', () => {
    const options = bench.parseArgs(
      [
        '--model=mock/other',
        '--concurrency',
        '7',
        '--iterations=150',
        '--duration',
        '0',
        '--warmup',
        '5',
        '--max-p97',
        '75',
        '--max-error-rate',
        '2.5',
        '--timeout=5000',
        '--json',
        '--key',
        KEY,
      ],
      {},
    );

    expect(options).toMatchObject({
      model: 'mock/other',
      concurrency: 7,
      iterations: 150,
      warmup: 5,
      maxP97: 75,
      maxErrorRate: 2.5,
      timeoutMs: 5000,
      json: true,
      key: KEY,
    });
  });

  it('returns help and does not demand a key for --help', () => {
    expect(bench.parseArgs(['--help'], {}).help).toBe(true);
    expect(bench.parseArgs(['-h'], {}).help).toBe(true);
  });

  it('rejects unknown options, missing values and bad numbers', () => {
    expect(() => bench.parseArgs(['--nope'], { GATEWAY_KEY: KEY })).toThrow(bench.UsageError);
    expect(() => bench.parseArgs(['--model'], { GATEWAY_KEY: KEY })).toThrow(
      /--model requires a value/,
    );
    expect(() => bench.parseArgs(['--concurrency', 'many'], { GATEWAY_KEY: KEY })).toThrow(
      /--concurrency expects a non-negative/,
    );
    expect(() => bench.parseArgs(['stray'], { GATEWAY_KEY: KEY })).toThrow(/Unexpected argument/);
  });

  it('requires a key and a terminating condition', () => {
    expect(() => bench.parseArgs(['--iterations', '10'], {})).toThrow(/API key is required/);
    expect(() =>
      bench.parseArgs(['--iterations', '0', '--duration', '0'], { GATEWAY_KEY: KEY }),
    ).toThrow(/--iterations or --duration/);
    expect(() => bench.parseArgs(['--concurrency', '0'], { GATEWAY_KEY: KEY })).toThrow(
      /at least 1/,
    );
  });
});

describe('scripts/bench.mjs report', () => {
  const measured = (latencies: number[], completed = latencies.length) => ({
    completed,
    wallMs: 1_000,
    latencies,
    statuses: { 200: latencies.length },
    failures: [],
  });

  const baseOptions = {
    maxP97: 80,
    maxErrorRate: 0,
    url: 'http://localhost:3000',
    model: 'mock/echo',
    concurrency: 10,
    iterations: 100,
    durationSeconds: 0,
  };

  it('passes when p97.5 is inside the budget and nothing failed', () => {
    const report = bench.buildReport(baseOptions, measured([10, 20, 30, 40]), { completed: 5 });
    expect(report.latencyMs.p97_5).toBe(40);
    expect(report.budget).toMatchObject({ maxP97_5Ms: 80, pass: true, headroomMs: 40 });
    expect(report).toMatchObject({ requests: 4, failed: 0, errorRate: 0, rps: 4, pass: true });
  });

  it('fails the run above the p97.5 budget or above the error allowance', () => {
    const slow = bench.buildReport(baseOptions, measured([100, 120, 150, 200]), {
      completed: 0,
    });
    expect(slow.budget.pass).toBe(false);
    expect(slow.pass).toBe(false);

    const lossy = bench.buildReport(baseOptions, measured([10, 20], 4), { completed: 0 });
    expect(lossy.errorRate).toBe(50);
    expect(lossy.pass).toBe(false);
    expect(
      bench.buildReport({ ...baseOptions, maxErrorRate: 50 }, measured([10, 20], 4), {
        completed: 0,
      }).pass,
    ).toBe(true);
  });

  it('excludes throttled requests from the error rate but still reports them', () => {
    const report = bench.buildReport(
      baseOptions,
      { ...measured([10, 20], 6), throttled: 4, statuses: { 200: 2, 429: 4 } },
      { completed: 0 },
    );
    expect(report).toMatchObject({ requests: 6, succeeded: 2, throttled: 4, failed: 0, errorRate: 0 });
    expect(report.pass).toBe(true);
    expect(bench.formatHumanReport(report, baseOptions)).toContain('429 — excluded');
  });

  it('prints the NFR comparison in the human report', () => {
    const options = { ...baseOptions };
    const pass = bench.formatHumanReport(
      bench.buildReport(options, measured([10, 20, 30]), { completed: 10 }),
      options,
    );
    expect(pass).toContain('NFR comparison (gateway overhead, TD-36/TD-42)');
    expect(pass).toContain('budget        p97.5 ≤ 80 ms');
    expect(pass).toContain('verdict       PASS');
    expect(pass).toContain('overall       PASS');

    const fail = bench.formatHumanReport(
      bench.buildReport(options, measured([500]), { completed: 0 }),
      options,
    );
    expect(fail).toContain('verdict       FAIL');
    expect(fail).toContain('re-run on a quiet host/VM');
  });
});

describe('scripts/bench.mjs statistics', () => {
  it('uses nearest-rank percentiles, including p97.5', () => {
    const sorted = Array.from({ length: 200 }, (_, index) => index + 1);
    expect(bench.percentile(sorted, 50)).toBe(100);
    expect(bench.percentile(sorted, 95)).toBe(190);
    expect(bench.percentile(sorted, 97.5)).toBe(195);
    expect(bench.percentile(sorted, 99)).toBe(198);
    expect(bench.percentile([], 99)).toBe(0);
  });

  it('summarises a sample with rounded millisecond values', () => {
    const summary = bench.summarize([10, 20, 30, 40, 50, 60, 70, 80]);
    expect(summary).toMatchObject({ count: 8, p50: 40, max: 80, mean: 45 });
    expect(summary.p97_5).toBe(80);
  });
});
