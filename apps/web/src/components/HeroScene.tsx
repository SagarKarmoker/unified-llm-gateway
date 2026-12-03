import { useEffect, useRef } from 'react';
import {
  buildScene,
  depthOpacity,
  project,
  rotate,
  type SceneModel,
} from '../lib/scene3d';

const ACCENT = '118, 36, 244';
const INK = '3, 8, 10';

/**
 * Hand-rolled 3D hero: a Fibonacci point sphere with two tilted orbit rings, real perspective
 * projection and mouse parallax. Canvas 2D keeps the bundle dependency-free while still giving
 * depth (node size, opacity and line weight all derive from camera-space z).
 *
 * The loop pauses when off-screen or when the tab is hidden, and renders a single static frame
 * when the visitor prefers reduced motion.
 */
export function HeroScene({ className }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;

    const scene: SceneModel = buildScene();
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let frame = 0;
    let visible = true;
    let yaw = 0.5;
    let pitch = -0.12;
    let targetYaw = 0;
    let targetPitch = 0;
    let pointerX = 0;
    let pointerY = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = (time: number) => {
      context.clearRect(0, 0, width, height);

      const px = width / 2;
      const py = height / 2;
      const unit = Math.min(width, height) * 0.32;
      const focal = Math.max(520, Math.min(width, 1100)) * 1.15;
      // Camera distance is expressed in the same units as the scaled point cloud, otherwise the
      // perspective divide flips sign and the lattice disappears behind the near plane.
      const distance = 3.4 * unit;
      const nearPlane = 2.35 * unit;
      const farPlane = 4.45 * unit;
      const pulse = reduced ? 1 : 1 + Math.sin(time / 900) * 0.03;

      // Core glow: a soft grape sphere behind the lattice.
      const coreRadius = unit * 0.42 * pulse;
      const core = context.createRadialGradient(px - coreRadius * 0.25, py - coreRadius * 0.3, coreRadius * 0.1, px, py, coreRadius);
      core.addColorStop(0, 'rgba(160, 107, 255, 0.95)');
      core.addColorStop(0.45, 'rgba(118, 36, 244, 0.82)');
      core.addColorStop(1, 'rgba(76, 15, 176, 0.05)');
      context.fillStyle = core;
      context.beginPath();
      context.arc(px, py, coreRadius, 0, Math.PI * 2);
      context.fill();

      const rotated = scene.points.map((point) => rotate(point, yaw, pitch));
      const projected = rotated.map((point) =>
        project({ x: point.x * unit, y: point.y * unit, z: point.z * unit }, width, height, focal, distance),
      );

      // Orbit strokes: two ellipses whose squash follows the current pitch.
      context.lineWidth = 1;
      for (const radius of [1.42, 1.62]) {
        const squash = Math.max(0.18, Math.abs(Math.cos(pitch)) * 0.9 + 0.08);
        context.strokeStyle = `rgba(${INK}, 0.08)`;
        context.beginPath();
        context.ellipse(px, py, unit * radius, unit * radius * squash, 0, 0, Math.PI * 2);
        context.stroke();
      }

      // Lattice edges first so nodes sit on top.
      for (const [a, b] of scene.pairs) {
        const one = projected[a]!;
        const two = projected[b]!;
        const depth = (one.depth + two.depth) / 2;
        const alpha = depthOpacity(depth, nearPlane, farPlane) * 0.26;
        if (alpha <= 0.01) continue;
        context.strokeStyle = `rgba(${ACCENT}, ${alpha.toFixed(3)})`;
        context.lineWidth = 0.8;
        context.beginPath();
        context.moveTo(one.x, one.y);
        context.lineTo(two.x, two.y);
        context.stroke();
      }

      // Nodes: sphere at accent, orbit rings lighter, both scaled by camera depth.
      const sphereCount = scene.points.length - 34 - 26;
      projected.forEach((point, index) => {
        const opacity = depthOpacity(point.depth, nearPlane, farPlane);
        const base = index < sphereCount ? 1.55 : 1.1;
        const radius = Math.max(0.35, base * point.scale * 0.9);
        if (radius <= 0.15) return;
        const color = index < sphereCount ? ACCENT : INK;
        context.fillStyle = `rgba(${color}, ${(opacity * (index < sphereCount ? 0.85 : 0.22)).toFixed(3)})`;
        context.beginPath();
        context.arc(point.x, point.y, radius, 0, Math.PI * 2);
        context.fill();
      });

      // A small white highlight keeps the core from looking flat.
      context.fillStyle = 'rgba(255, 255, 255, 0.85)';
      context.beginPath();
      context.arc(px - coreRadius * 0.28, py - coreRadius * 0.34, Math.max(2, coreRadius * 0.06), 0, Math.PI * 2);
      context.fill();
    };

    const tick = (time: number) => {
      // Ease the pointer offset so a mouse move does not snap the scene.
      targetYaw += (pointerX * 0.5 - targetYaw) * 0.04;
      targetPitch += (-pointerY * 0.3 - targetPitch) * 0.04;
      yaw += 0.0022 + (0.5 + targetYaw - yaw) * 0.02;
      pitch += (-0.12 + targetPitch - pitch) * 0.03;
      draw(time);
      frame = requestAnimationFrame(tick);
    };

    const start = () => {
      if (frame || reduced) return;
      frame = requestAnimationFrame(tick);
    };
    const stop = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    };

    const onPointer = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointerX = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
      pointerY = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
    };
    const onLeave = () => {
      pointerX = 0;
      pointerY = 0;
    };
    const onVisibility = () => {
      if (document.hidden) stop();
      else if (visible) start();
    };

    resize();
    if (reduced) {
      yaw = 0.7;
      pitch = -0.18;
      draw(0);
    } else {
      start();
    }

    const region = canvas.parentElement ?? canvas;
    const observer = new IntersectionObserver(
      (entries) => {
        visible = entries.some((entry) => entry.isIntersecting);
        if (visible && !document.hidden) start();
        else stop();
      },
      { threshold: 0.05 },
    );
    observer.observe(region);

    const resizeObserver = new ResizeObserver(() => {
      resize();
      if (reduced) draw(0);
    });
    resizeObserver.observe(region);

    region.addEventListener('pointermove', onPointer as EventListener);
    region.addEventListener('pointerleave', onLeave);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      stop();
      observer.disconnect();
      resizeObserver.disconnect();
      region.removeEventListener('pointermove', onPointer as EventListener);
      region.removeEventListener('pointerleave', onLeave);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className={className ? `hero-scene ${className}` : 'hero-scene'}
      aria-hidden="true"
    />
  );
}
