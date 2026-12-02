type Labels = Record<string, string | number>;

function labelKey(labels: Labels): string {
  const keys = Object.keys(labels).sort();
  return keys.map((key) => `${key}="${String(labels[key]).replace(/"/g, '\\"')}"`).join(',');
}

function escapeName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_:]/g, '_');
}

interface Series {
  labels: string;
  value: number;
}

interface HistogramSeries extends Series {
  buckets: number[];
  sum: number;
  count: number;
}

/** Minimal Prometheus text-format registry: counters and histograms, no dependencies. */
export class MetricsRegistry {
  private readonly counters = new Map<string, Map<string, Series>>();
  private readonly histograms = new Map<string, Map<string, HistogramSeries>>();

  constructor(private readonly buckets = [5, 10, 25, 50, 100, 250, 500, 1_000, 2_500, 5_000]) {}

  increment(name: string, labels: Labels = {}, value = 1): void {
    const series = this.seriesFor(this.counters, name, labels);
    series.value += value;
  }

  observe(name: string, labels: Labels = {}, valueMs: number): void {
    const map = this.histograms.get(name) ?? new Map<string, HistogramSeries>();
    this.histograms.set(name, map);
    const key = labelKey(labels);
    const existing = map.get(key) ?? {
      labels: key,
      value: 0,
      buckets: this.buckets.map(() => 0),
      sum: 0,
      count: 0,
    };
    existing.sum += valueMs;
    existing.count += 1;
    this.buckets.forEach((bound, index) => {
      if (valueMs <= bound) existing.buckets[index] = (existing.buckets[index] ?? 0) + 1;
    });
    map.set(key, existing);
  }

  render(): string {
    const lines: string[] = [];

    for (const [name, map] of [...this.counters.entries()].sort()) {
      lines.push(`# TYPE ${escapeName(name)} counter`);
      for (const series of [...map.values()].sort((a, b) => a.labels.localeCompare(b.labels))) {
        lines.push(`${escapeName(name)}${series.labels ? `{${series.labels}}` : ''} ${series.value}`);
      }
    }

    for (const [name, map] of [...this.histograms.entries()].sort()) {
      lines.push(`# TYPE ${escapeName(name)} histogram`);
      for (const series of [...map.values()].sort((a, b) => a.labels.localeCompare(b.labels))) {
        this.buckets.forEach((bound, index) => {
          const labels = series.labels ? `${series.labels},le="${bound}"` : `le="${bound}"`;
          lines.push(`${escapeName(name)}_bucket{${labels}} ${series.buckets[index] ?? 0}`);
        });
        const infLabels = series.labels ? `${series.labels},le="+Inf"` : 'le="+Inf"';
        lines.push(`${escapeName(name)}_bucket{${infLabels}} ${series.count}`);
        lines.push(
          `${escapeName(name)}_sum${series.labels ? `{${series.labels}}` : ''} ${series.sum}`,
        );
        lines.push(
          `${escapeName(name)}_count${series.labels ? `{${series.labels}}` : ''} ${series.count}`,
        );
      }
    }

    return `${lines.join('\n')}\n`;
  }

  private seriesFor(
    registry: Map<string, Map<string, Series>>,
    name: string,
    labels: Labels,
  ): Series {
    const map = registry.get(name) ?? new Map<string, Series>();
    registry.set(name, map);
    const key = labelKey(labels);
    const existing = map.get(key) ?? { labels: key, value: 0 };
    map.set(key, existing);
    return existing;
  }
}

/** Process-wide registry used by the API. Tests should create their own instance. */
export const metrics = new MetricsRegistry();
