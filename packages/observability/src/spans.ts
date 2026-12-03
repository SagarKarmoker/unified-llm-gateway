import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Dependency-free span context built on AsyncLocalStorage.
 *
 * A "span context" is one request-shaped unit of work: it owns a collector that receives every
 * completed span. Outside a context every helper is a no-op, so instrumented code can run in tests,
 * scripts and batch jobs without a tracing setup.
 *
 * Concurrency note: the open-span stack is scoped to the async context, but sibling promises that
 * are awaited in parallel will interleave it. Spans are meant for sequential request stages
 * (parse → auth → provider → settle), which is how the API uses them.
 */

export type SpanAttributeValue = string | number | boolean;
export type SpanAttributes = Record<string, SpanAttributeValue>;

export interface CompletedSpan {
  id: number;
  name: string;
  /** Id of the enclosing span, or `null` for a top-level span. */
  parentId: number | null;
  /** Milliseconds after the span context started. */
  startedAtMs: number;
  durationMs: number;
  attributes: SpanAttributes;
}

export interface SpanTreeNode extends CompletedSpan {
  children: SpanTreeNode[];
}

/** Records an already-measured stage (e.g. body parse) into the active context. */
export interface SpanRecorder {
  (name: string, durationMs: number, attributes?: SpanAttributes): void;
}

export interface SpanHandle {
  readonly id: number;
  readonly name: string;
  setAttribute(key: string, value: SpanAttributeValue): void;
  /** Idempotent: the first call completes the span, later calls return `undefined`. */
  end(attributes?: SpanAttributes): CompletedSpan | undefined;
}

/** Receives every completed span of one context — used to feed metrics without a tracer. */
export type SpanHook = (span: CompletedSpan) => void;

export class SpanCollector {
  private readonly entries: CompletedSpan[] = [];

  constructor(private readonly onSpan?: SpanHook) {}

  record(span: CompletedSpan): void {
    this.entries.push(span);
    this.onSpan?.(span);
  }

  get spans(): readonly CompletedSpan[] {
    return this.entries;
  }

  /** Wall time covered by the context: the latest span end, in milliseconds. */
  get totalMs(): number {
    return this.entries.reduce(
      (latest, span) => Math.max(latest, span.startedAtMs + span.durationMs),
      0,
    );
  }

  /** Spans nested by `parentId`; orphans (and top-level spans) become roots. */
  tree(): SpanTreeNode[] {
    const nodes = new Map<number, SpanTreeNode>();
    for (const span of this.entries) nodes.set(span.id, { ...span, children: [] });
    const roots: SpanTreeNode[] = [];
    for (const node of nodes.values()) {
      const parent = node.parentId === null ? undefined : nodes.get(node.parentId);
      if (parent) parent.children.push(node);
      else roots.push(node);
    }
    return roots;
  }

  clear(): void {
    this.entries.length = 0;
  }
}

interface SpanEntry {
  id: number;
  name: string;
  parentId: number | null;
  startedAt: bigint;
  attributes: SpanAttributes;
}

interface SpanContext {
  collector: SpanCollector;
  rootStartedAt: bigint;
  nextId: number;
  stack: SpanEntry[];
}

const storage = new AsyncLocalStorage<SpanContext>();

const now = (): bigint => process.hrtime.bigint();

const elapsedMs = (from: bigint, to: bigint = now()): number => Number(to - from) / 1e6;

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** A collector is one request's span list. Pass a hook to mirror spans into metrics. */
export function createSpanCollector(hook?: SpanHook): SpanCollector {
  return new SpanCollector(hook);
}

/** Runs `fn` with a fresh span context. Nested calls join the existing context. */
export function runWithSpanContext<T>(collector: SpanCollector, fn: () => T): T {
  const existing = storage.getStore();
  if (existing) return fn();
  return storage.run(
    { collector, rootStartedAt: now(), nextId: 1, stack: [] },
    fn,
  );
}

export function spanContextActive(): boolean {
  return storage.getStore() !== undefined;
}

export function currentSpanCollector(): SpanCollector | undefined {
  return storage.getStore()?.collector;
}

/** Name of the innermost open span, if any. */
export function activeSpanName(): string | undefined {
  const context = storage.getStore();
  return context?.stack[context.stack.length - 1]?.name;
}

/**
 * Binds a finished-stage recorder to the current context and span, so a stage measured with
 * callbacks (an express body parser, a socket write) lands under the right parent even when it
 * finishes after the calling middleware returned.
 */
export function currentSpanRecorder(): SpanRecorder | undefined {
  const context = storage.getStore();
  if (!context) return undefined;
  const parentId = context.stack[context.stack.length - 1]?.id ?? null;
  return (name, durationMs, attributes = {}) => {
    const finishedAt = now();
    context.collector.record({
      id: context.nextId++,
      name,
      parentId,
      startedAtMs: Math.max(0, round2(elapsedMs(context.rootStartedAt, finishedAt) - durationMs)),
      durationMs: round2(durationMs),
      attributes,
    });
  };
}

/** Records a completed stage into the active context; a no-op outside one. */
export function recordSpan(
  name: string,
  durationMs: number,
  attributes: SpanAttributes = {},
): void {
  currentSpanRecorder()?.(name, durationMs, attributes);
}

/** Opens a span; returns `undefined` outside a span context (nothing is recorded). */
export function beginSpan(name: string, attributes: SpanAttributes = {}): SpanHandle | undefined {
  const context = storage.getStore();
  if (!context) return undefined;
  const entry: SpanEntry = {
    id: context.nextId++,
    name,
    parentId: context.stack[context.stack.length - 1]?.id ?? null,
    startedAt: now(),
    attributes: { ...attributes },
  };
  context.stack.push(entry);

  let ended = false;
  return {
    id: entry.id,
    name,
    setAttribute: (key, value) => {
      entry.attributes[key] = value;
    },
    end: (extra) => {
      if (ended) return undefined;
      ended = true;
      const index = context.stack.lastIndexOf(entry);
      if (index >= 0) context.stack.splice(index, 1);
      const completed: CompletedSpan = {
        id: entry.id,
        name,
        parentId: entry.parentId,
        startedAtMs: round2(elapsedMs(context.rootStartedAt, entry.startedAt)),
        durationMs: round2(elapsedMs(entry.startedAt)),
        attributes: { ...entry.attributes, ...extra },
      };
      context.collector.record(completed);
      return completed;
    },
  };
}

/**
 * Runs `fn` inside a span. Outside a span context this is a transparent pass-through — the same
 * value (or promise) is returned and nothing is recorded.
 */
export function withSpan<T>(
  name: string,
  fn: () => T,
  attributes: SpanAttributes = {},
): T {
  const handle = beginSpan(name, attributes);
  if (!handle) return fn();

  let result: T;
  try {
    result = fn();
  } catch (error) {
    handle.end({ failed: true });
    throw error;
  }

  if (
    result !== null &&
    typeof result === 'object' &&
    typeof (result as { then?: unknown }).then === 'function'
  ) {
    return (result as unknown as Promise<unknown>).then(
      (value) => {
        handle.end();
        return value;
      },
      (error: unknown) => {
        handle.end({ failed: true });
        throw error;
      },
    ) as unknown as T;
  }

  handle.end();
  return result;
}

/** Adds an attribute to the innermost open span; a no-op outside a context or open span. */
export function addSpanAttribute(key: string, value: SpanAttributeValue): void {
  const context = storage.getStore();
  const open = context?.stack[context.stack.length - 1];
  if (open) open.attributes[key] = value;
}

function attributesSuffix(attributes: SpanAttributes): string {
  const keys = Object.keys(attributes).sort();
  if (keys.length === 0) return '';
  return ` {${keys.map((key) => `${key}=${String(attributes[key])}`).join(', ')}}`;
}

/**
 * Compact, log-safe rendering of a span list: one line per span, two spaces per depth level.
 * Spans complete bottom-up, so the tree is rendered parent-first (depth first, insertion order).
 * Attribute values are caller-supplied numbers/ids — never prompts or credentials.
 */
export function renderSpanTree(
  spans: readonly CompletedSpan[],
  options: { attributes?: boolean } = {},
): string[] {
  const withAttributes = options.attributes ?? true;
  const byId = new Map(spans.map((span) => [span.id, span]));
  const children = new Map<number | null, CompletedSpan[]>();
  for (const span of spans) {
    const parentKey = span.parentId !== null && byId.has(span.parentId) ? span.parentId : null;
    const bucket = children.get(parentKey) ?? [];
    bucket.push(span);
    children.set(parentKey, bucket);
  }

  const lines: string[] = [];
  const walk = (parentId: number | null, depth: number): void => {
    for (const span of children.get(parentId) ?? []) {
      const suffix = withAttributes ? attributesSuffix(span.attributes) : '';
      lines.push(`${'  '.repeat(depth)}${span.name} ${round2(span.durationMs)}ms${suffix}`);
      walk(span.id, depth + 1);
    }
  };
  walk(null, 0);
  return lines;
}
