/**
 * Inline-SVG sparkline: no chart dependency (ADR-0011 keeps the bundle small) and no canvas, so it
 * renders in the server-less static build and stays crisp at any width. The SVG is directional data;
 * the accessible name carries the summary instead of a tooltip.
 */

export interface SparkPoint {
  day: string;
  value: number;
}

const WIDTH = 300;
const HEIGHT = 100;
const PAD = 6;

export function Sparkline({
  points,
  label,
  height = 104,
}: {
  points: SparkPoint[];
  label: string;
  height?: number;
}) {
  const values = points.map((point) => point.value);
  // A single bucket draws a flat segment across the full width instead of a degenerate wedge.
  const series = values.length === 1 ? [values[0] ?? 0, values[0] ?? 0] : values;
  const max = series.length > 0 ? Math.max(...series) : 0;
  const step = series.length > 1 ? WIDTH / (series.length - 1) : WIDTH;

  // A flat series still draws a readable baseline rather than dividing by zero.
  const scale = max > 0 ? (HEIGHT - PAD * 2) / max : 0;
  const coords = series.map((value, index) => {
    const x = index * step;
    const y = HEIGHT - PAD - value * scale;
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  });

  const line = coords
    .map((pair, index) => `${index === 0 ? 'M' : 'L'}${pair}`)
    .join(' ');
  const area = `${line} L${WIDTH},${HEIGHT} L0,${HEIGHT} Z`;

  return (
    <svg
      className="sparkline"
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="none"
      style={{ height }}
      role="img"
      aria-label={label}
    >
      <path className="sparkline-area" d={area} />
      <path className="sparkline-line" d={line} />
    </svg>
  );
}
