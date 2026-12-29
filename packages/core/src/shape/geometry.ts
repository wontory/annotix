import type {
  BBoxShape,
  EllipseShape,
  KeypointsShape,
  PolygonShape,
  PolylineShape,
  Rect,
} from '../types';
import { rectFromPoints } from '../utils/rect';
import { pointInPolygon } from './polygon';

// ---------- bounds ----------

/** Corners as a flat [x, y, ...] list in image px, clockwise from the top-left before rotation. */
export function bboxCorners(shape: BBoxShape): number[] {
  const rotation = shape.rotation ?? 0;
  const { x, y, width, height } = shape;
  if (rotation === 0) return [x, y, x + width, y, x + width, y + height, x, y + height];
  const cx = x + width / 2;
  const cy = y + height / 2;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const out: number[] = [];
  for (const [dx, dy] of [
    [-width / 2, -height / 2],
    [width / 2, -height / 2],
    [width / 2, height / 2],
    [-width / 2, height / 2],
  ] as const) {
    out.push(cx + dx * cos - dy * sin, cy + dx * sin + dy * cos);
  }
  return out;
}

/** Axis-aligned bounds in image px, rotation included. */
export function bboxBounds(shape: BBoxShape): Rect {
  if (!shape.rotation) return { x: shape.x, y: shape.y, width: shape.width, height: shape.height };
  return rectFromPoints(bboxCorners(shape));
}

/** Axis-aligned bounds in image px, rotation included. */
export function ellipseBounds(shape: EllipseShape): Rect {
  const rotation = shape.rotation ?? 0;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const hw = Math.sqrt(shape.rx * shape.rx * cos * cos + shape.ry * shape.ry * sin * sin);
  const hh = Math.sqrt(shape.rx * shape.rx * sin * sin + shape.ry * shape.ry * cos * cos);
  return { x: shape.cx - hw, y: shape.cy - hh, width: hw * 2, height: hh * 2 };
}

/** Bounds of the outer ring; holes cannot extend it. */
export function polygonBounds(shape: PolygonShape): Rect {
  return rectFromPoints(shape.rings[0] ?? []);
}

export function polylineBounds(shape: PolylineShape): Rect {
  return rectFromPoints(shape.points);
}

/** Bounds of every point, those with visibility 0 included. */
export function keypointsBounds(shape: KeypointsShape): Rect {
  return rectFromPoints(shape.points);
}

// ---------- hit tests ----------

/** Squared distance in px² from point (px, py) to the segment a–b. */
export function distanceToSegmentSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  let position = lengthSquared === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / lengthSquared;
  position = Math.max(0, Math.min(1, position));
  const x = ax + position * dx - px;
  const y = ay + position * dy - py;
  return x * x + y * y;
}

/**
 * Squared distance in px² from point (px, py) to a flat [x, y, ...] path. `closed` adds the edge
 * back to the start. Infinite for an empty path.
 */
export function distanceToPolylineSq(
  points: readonly number[],
  px: number,
  py: number,
  closed = false,
): number {
  let best = Number.POSITIVE_INFINITY;
  const count = points.length / 2;
  const last = closed ? count : count - 1;
  for (let i = 0; i < last; i++) {
    const j = (i + 1) % count;
    const distance = distanceToSegmentSq(
      px,
      py,
      points[i * 2] ?? 0,
      points[i * 2 + 1] ?? 0,
      points[j * 2] ?? 0,
      points[j * 2 + 1] ?? 0,
    );
    if (distance < best) best = distance;
  }
  if (count === 1) {
    const dx = (points[0] ?? 0) - px;
    const dy = (points[1] ?? 0) - py;
    best = dx * dx + dy * dy;
  }
  return best;
}

/** Whether an image point lies in the rotated box, grown by `tolerance` image px. */
export function hitBBox(shape: BBoxShape, px: number, py: number, tolerance: number): boolean {
  const rotation = shape.rotation ?? 0;
  const cx = shape.x + shape.width / 2;
  const cy = shape.y + shape.height / 2;
  const cos = Math.cos(-rotation);
  const sin = Math.sin(-rotation);
  const lx = (px - cx) * cos - (py - cy) * sin;
  const ly = (px - cx) * sin + (py - cy) * cos;
  return (
    Math.abs(lx) <= shape.width / 2 + tolerance && Math.abs(ly) <= shape.height / 2 + tolerance
  );
}

/** Whether an image point lies in the rotated ellipse, its radii grown by `tolerance` image px. */
export function hitEllipse(
  shape: EllipseShape,
  px: number,
  py: number,
  tolerance: number,
): boolean {
  const rotation = shape.rotation ?? 0;
  const cos = Math.cos(-rotation);
  const sin = Math.sin(-rotation);
  const lx = (px - shape.cx) * cos - (py - shape.cy) * sin;
  const ly = (px - shape.cx) * sin + (py - shape.cy) * cos;
  const rx = shape.rx + tolerance;
  const ry = shape.ry + tolerance;
  return (lx * lx) / (rx * rx) + (ly * ly) / (ry * ry) <= 1;
}

/**
 * Whether an image point lies in the polygon (Annotix fill rule) or within `tolerance` image px of
 * any ring, hole edges included.
 */
export function hitPolygon(
  shape: PolygonShape,
  px: number,
  py: number,
  tolerance: number,
): boolean {
  if (pointInPolygon(shape.rings, px, py)) return true;
  if (tolerance <= 0) return false;
  const toleranceSq = tolerance * tolerance;
  return shape.rings.some((ring) => distanceToPolylineSq(ring, px, py, true) <= toleranceSq);
}

/** Whether an image point lies within `tolerance` image px of the line. */
export function hitPolyline(
  shape: PolylineShape,
  px: number,
  py: number,
  tolerance: number,
): boolean {
  return distanceToPolylineSq(shape.points, px, py) <= tolerance * tolerance;
}

/** Whether an image point lies within `tolerance` image px of a point with visibility above 0. */
export function hitKeypoints(
  shape: KeypointsShape,
  px: number,
  py: number,
  tolerance: number,
): boolean {
  const toleranceSq = tolerance * tolerance;
  for (let i = 0; i + 1 < shape.points.length; i += 2) {
    if ((shape.visibility?.[i / 2] ?? 2) === 0) continue;
    const dx = (shape.points[i] ?? 0) - px;
    const dy = (shape.points[i + 1] ?? 0) - py;
    if (dx * dx + dy * dy <= toleranceSq) return true;
  }
  return false;
}

// ---------- simplification ----------

/**
 * Ramer–Douglas–Peucker on a flat point array. Iterative so huge rings do not blow the stack.
 * Returns the input unchanged if nothing can be removed.
 */
export function simplifyFlat<T extends readonly number[]>(
  points: T,
  tolerance: number,
  closed = false,
): T | number[] {
  const pointCount = points.length / 2;
  if (pointCount <= (closed ? 4 : 2) || tolerance <= 0) return points;
  const keep = new Uint8Array(pointCount);
  keep[0] = 1;
  keep[pointCount - 1] = 1;
  const toleranceSq = tolerance * tolerance;
  const stack: number[] = [0, pointCount - 1];
  for (;;) {
    const end = stack.pop();
    const start = stack.pop();
    if (end === undefined || start === undefined) break;
    let maxDistance = 0;
    let index = -1;
    const ax = points[start * 2] ?? 0;
    const ay = points[start * 2 + 1] ?? 0;
    const bx = points[end * 2] ?? 0;
    const by = points[end * 2 + 1] ?? 0;
    for (let i = start + 1; i < end; i++) {
      const distance = distanceToSegmentSq(
        points[i * 2] ?? 0,
        points[i * 2 + 1] ?? 0,
        ax,
        ay,
        bx,
        by,
      );
      if (distance > maxDistance) {
        maxDistance = distance;
        index = i;
      }
    }
    if (index !== -1 && maxDistance > toleranceSq) {
      keep[index] = 1;
      stack.push(start, index, index, end);
    }
  }
  let count = 0;
  for (let i = 0; i < pointCount; i++) count += keep[i] ?? 0;
  if (count === pointCount) return points;
  if (closed && count < 3) return points;
  const out = new Array<number>(count * 2);
  let k = 0;
  for (let i = 0; i < pointCount; i++) {
    if (keep[i]) {
      out[k] = points[i * 2] ?? 0;
      out[k + 1] = points[i * 2 + 1] ?? 0;
      k += 2;
    }
  }
  return out;
}

/**
 * Splits a path (flat x,y list) into dashes: `on` units drawn, `off` units skipped, the
 * pattern running on across corners. Returns one flat point list per dash. Paths that
 * would need more than `maxDashes` come back whole (solid), so a dash never costs more
 * than a bounded amount of geometry.
 */
export function dashLine(
  points: ArrayLike<number>,
  closed: boolean,
  on: number,
  off: number,
  maxDashes = 10_000,
): number[][] {
  const count = points.length >> 1;
  if (count < 2 || on <= 0) return [];
  const whole = () => {
    const path = Array.from(points);
    if (closed) path.push(path[0] ?? 0, path[1] ?? 0);
    return [path];
  };
  if (off <= 0) return whole();
  const segmentCount = closed ? count : count - 1;
  let total = 0;
  for (let i = 0; i < segmentCount; i++) {
    const j = (i + 1) % count;
    total += Math.hypot(
      (points[j * 2] ?? 0) - (points[i * 2] ?? 0),
      (points[j * 2 + 1] ?? 0) - (points[i * 2 + 1] ?? 0),
    );
  }
  if (total / (on + off) > maxDashes) return whole();
  const period = on + off;
  const out: number[][] = [];
  let position = 0; // position within the pattern
  let current: number[] | null = [points[0] ?? 0, points[1] ?? 0];
  for (let i = 0; i < segmentCount; i++) {
    const j = (i + 1) % count;
    const ax = points[i * 2] ?? 0;
    const ay = points[i * 2 + 1] ?? 0;
    const dx = (points[j * 2] ?? 0) - ax;
    const dy = (points[j * 2 + 1] ?? 0) - ay;
    const length = Math.hypot(dx, dy);
    let travelled = 0;
    while (travelled < length) {
      const drawing = position < on;
      const step = Math.min((drawing ? on : period) - position, length - travelled);
      travelled += step;
      position += step;
      const x = ax + (dx * travelled) / length;
      const y = ay + (dy * travelled) / length;
      if (drawing && current) current.push(x, y);
      if (drawing && position >= on) {
        if (current && current.length >= 4) out.push(current);
        current = null;
      }
      if (position >= period) {
        position = 0;
        current = [x, y];
      }
    }
  }
  if (current && current.length >= 4) out.push(current);
  return out;
}
