export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
  /** Camera-space depth after rotation; smaller is closer. */
  depth: number;
  scale: number;
}

/**
 * Deterministic point cloud for the hero scene. Fibonacci distribution keeps the sphere visually
 * even without a texture or a physics pass, so the composition is stable across reloads and
 * snapshot tests can assert real numbers.
 */
export function fibonacciSphere(count: number, radius = 1): Vec3[] {
  const points: Vec3[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i += 1) {
    const y = 1 - (i / Math.max(1, count - 1)) * 2;
    const ring = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * i;
    points.push({ x: Math.cos(theta) * ring * radius, y: y * radius, z: Math.sin(theta) * ring * radius });
  }
  return points;
}

/** A ring of points on a plane tilted by `tilt` radians around X, useful for orbit scaffolding. */
export function orbitRing(count: number, radius: number, tilt: number, phase = 0): Vec3[] {
  const points: Vec3[] = [];
  for (let i = 0; i < count; i += 1) {
    const angle = phase + (i / count) * Math.PI * 2;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    points.push({
      x,
      y: z * Math.sin(tilt),
      z: z * Math.cos(tilt),
    });
  }
  return points;
}

/** Yaw (around Y) then pitch (around X). */
export function rotate(point: Vec3, yaw: number, pitch: number): Vec3 {
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const x1 = point.x * cosY + point.z * sinY;
  const z1 = -point.x * sinY + point.z * cosY;
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);
  return {
    x: x1,
    y: point.y * cosP - z1 * sinP,
    z: point.y * sinP + z1 * cosP,
  };
}

/**
 * Perspective projection. `distance` is how far the camera sits from the origin; points closer to
 * the camera get a larger scale so the scene has real parallax instead of a flat zoom.
 */
export function project(point: Vec3, width: number, height: number, focal = 900, distance = 3.4): ScreenPoint {
  const depth = distance - point.z;
  const safeDepth = Math.max(0.2, depth);
  const scale = focal / safeDepth;
  return {
    x: width / 2 + point.x * scale,
    y: height / 2 + point.y * scale,
    depth,
    scale,
  };
}

/** Pairs of indices whose 3D distance is under `threshold`; precomputed once per scene. */
export function nearPairs(points: readonly Vec3[], threshold: number): Array<[number, number]> {
  const pairs: Array<[number, number]> = [];
  for (let a = 0; a < points.length; a += 1) {
    for (let b = a + 1; b < points.length; b += 1) {
      const dx = points[a]!.x - points[b]!.x;
      const dy = points[a]!.y - points[b]!.y;
      const dz = points[a]!.z - points[b]!.z;
      if (dx * dx + dy * dy + dz * dz <= threshold * threshold) pairs.push([a, b]);
    }
  }
  return pairs;
}

/** 0 for the far side, 1 for the near side, eased so the core still reads at the horizon. */
export function depthOpacity(depth: number, near = 2.5, far = 4.5): number {
  const t = (far - depth) / (far - near);
  return Math.min(1, Math.max(0, t));
}

export interface SceneModel {
  points: Vec3[];
  pairs: Array<[number, number]>;
}

/** One sphere plus two tilted orbit rings, all normalised around radius 1. */
export function buildScene(): SceneModel {
  const sphere = fibonacciSphere(150, 1);
  const ringA = orbitRing(34, 1.42, 0.42, 0.2);
  const ringB = orbitRing(26, 1.62, -0.62, 0.9);
  const points = [...sphere, ...ringA, ...ringB];
  // Only the sphere gets connective tissue; rings stay as clean orbital strokes.
  const pairs = nearPairs(sphere, 0.38);
  return { points, pairs };
}
