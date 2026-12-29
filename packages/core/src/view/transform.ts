import type { Point, Rect, Size, ViewTransform } from '../types';

/** Maps an image point (image px) to CSS px of the viewport element. */
export function imageToScreen(transform: ViewTransform, x: number, y: number): Point {
  const cos = Math.cos(transform.rotation);
  const sin = Math.sin(transform.rotation);
  const sx = x * transform.scale;
  const sy = (transform.flipped ? -y : y) * transform.scale;
  return [sx * cos - sy * sin + transform.x, sx * sin + sy * cos + transform.y];
}

/** Maps a point in CSS px of the viewport element to image px. The inverse of `imageToScreen`. */
export function screenToImage(transform: ViewTransform, x: number, y: number): Point {
  const cos = Math.cos(-transform.rotation);
  const sin = Math.sin(-transform.rotation);
  const dx = x - transform.x;
  const dy = y - transform.y;
  const iy = (dx * sin + dy * cos) / transform.scale;
  return [(dx * cos - dy * sin) / transform.scale, transform.flipped ? -iy : iy];
}

/** Axis-aligned image-space bounds of what the viewport shows. */
export function visibleImageBounds(transform: ViewTransform, size: Size): Rect {
  const corners = [
    screenToImage(transform, 0, 0),
    screenToImage(transform, size.width, 0),
    screenToImage(transform, 0, size.height),
    screenToImage(transform, size.width, size.height),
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

/** Whether two transforms are exactly equal; a missing `flipped` counts as false. */
export function transformsEqual(a: ViewTransform, b: ViewTransform): boolean {
  return (
    a.x === b.x &&
    a.y === b.y &&
    a.scale === b.scale &&
    a.rotation === b.rotation &&
    (a.flipped ?? false) === (b.flipped ?? false)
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
