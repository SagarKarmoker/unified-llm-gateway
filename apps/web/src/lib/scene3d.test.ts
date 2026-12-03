import { describe, expect, it } from 'vitest';
import {
  buildScene,
  depthOpacity,
  fibonacciSphere,
  nearPairs,
  orbitRing,
  project,
  rotate,
} from './scene3d';

describe('scene3d', () => {
  it('distributes sphere points evenly on the unit sphere', () => {
    const points = fibonacciSphere(60);
    expect(points).toHaveLength(60);
    for (const point of points) {
      const radius = Math.hypot(point.x, point.y, point.z);
      expect(radius).toBeCloseTo(1, 6);
    }
    const unique = new Set(points.map((point) => `${point.x.toFixed(3)}:${point.y.toFixed(3)}`));
    expect(unique.size).toBeGreaterThan(55);
  });

  it('tilts an orbit ring around X and keeps its radius', () => {
    const ring = orbitRing(8, 1.4, Math.PI / 4, 0);
    for (const point of ring) {
      expect(Math.hypot(point.x, point.y, point.z)).toBeCloseTo(1.4, 6);
    }
    expect(ring[0]!.y).toBeCloseTo(ring[0]!.z, 6);
  });

  it('rotates yaw then pitch without scaling', () => {
    const point = { x: 1, y: 0, z: 0 };
    const yawed = rotate(point, Math.PI / 2, 0);
    expect(yawed.x).toBeCloseTo(0, 6);
    expect(yawed.z).toBeCloseTo(-1, 6);

    const pitched = rotate({ x: 0, y: 1, z: 0 }, 0, Math.PI / 2);
    expect(pitched.y).toBeCloseTo(0, 6);
    expect(pitched.z).toBeCloseTo(1, 6);
  });

  it('projects the origin to the canvas centre and scales by depth', () => {
    const centre = project({ x: 0, y: 0, z: 0 }, 800, 600);
    expect(centre.x).toBe(400);
    expect(centre.y).toBe(300);

    const near = project({ x: 0, y: 0, z: 1 }, 800, 600);
    const far = project({ x: 0, y: 0, z: -1 }, 800, 600);
    expect(near.scale).toBeGreaterThan(far.scale);
    expect(near.depth).toBeLessThan(far.depth);
  });

  it('clamps depth opacity between zero and one', () => {
    expect(depthOpacity(2.4, 2.5, 4.5)).toBe(1);
    expect(depthOpacity(4.6, 2.5, 4.5)).toBe(0);
    expect(depthOpacity(3.5, 2.5, 4.5)).toBeCloseTo(0.5, 6);
  });

  it('finds only genuine near pairs', () => {
    const points = [
      { x: 0, y: 0, z: 0 },
      { x: 0.1, y: 0, z: 0 },
      { x: 2, y: 0, z: 0 },
    ];
    expect(nearPairs(points, 0.2)).toEqual([[0, 1]]);
  });

  it('builds a deterministic lattice with connective edges', () => {
    const scene = buildScene();
    expect(scene.points).toHaveLength(210);
    expect(scene.pairs.length).toBeGreaterThan(200);
    expect(buildScene().points[0]).toEqual(scene.points[0]);
  });
});
