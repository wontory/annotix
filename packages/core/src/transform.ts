import type { Point, Rect, Size, ViewTransform } from './types';

export function imageToScreen(t: ViewTransform, x: number, y: number): Point {
  const c = Math.cos(t.rotation);
  const s = Math.sin(t.rotation);
  const sx = x * t.scale;
  const sy = (t.flipped ? -y : y) * t.scale;
  return [sx * c - sy * s + t.x, sx * s + sy * c + t.y];
}

export function screenToImage(t: ViewTransform, x: number, y: number): Point {
  const c = Math.cos(-t.rotation);
  const s = Math.sin(-t.rotation);
  const dx = x - t.x;
  const dy = y - t.y;
  const iy = (dx * s + dy * c) / t.scale;
  return [(dx * c - dy * s) / t.scale, t.flipped ? -iy : iy];
}

/** Axis-aligned image-space bounds of what the viewport shows. */
export function visibleImageBounds(t: ViewTransform, size: Size): Rect {
  const corners = [
    screenToImage(t, 0, 0),
    screenToImage(t, size.width, 0),
    screenToImage(t, 0, size.height),
    screenToImage(t, size.width, size.height),
  ];
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const [x, y] of corners) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function transformsEqual(a: ViewTransform, b: ViewTransform): boolean {
  return (
    a.x === b.x &&
    a.y === b.y &&
    a.scale === b.scale &&
    a.rotation === b.rotation &&
    !!a.flipped === !!b.flipped
  );
}

/**
 * Builds a transform from where three image points land on screen: the origin, a point on
 * the x axis and a point on the y axis (each `ref` px away). Works for any viewer that can
 * convert image → screen coordinates, including rotated and mirrored views.
 */
export function transformFromSamples(
  origin: Point,
  xAxis: Point,
  yAxis: Point,
  ref: number,
): ViewTransform {
  const ex = [xAxis[0] - origin[0], xAxis[1] - origin[1]] as const;
  const ey = [yAxis[0] - origin[0], yAxis[1] - origin[1]] as const;
  const cross = ex[0] * ey[1] - ex[1] * ey[0];
  return {
    x: origin[0],
    y: origin[1],
    scale: Math.hypot(ex[0], ex[1]) / ref,
    rotation: Math.atan2(ex[1], ex[0]),
    flipped: cross < 0,
  };
}
