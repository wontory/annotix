import { pointInPolygon } from './polygon';
import { rectFromPoints } from './rect';
import type {
  BBoxShape,
  EllipseShape,
  KeypointsShape,
  PolygonShape,
  PolylineShape,
  Rect,
} from './types';

// ---------- bounds ----------

export function bboxCorners(shape: BBoxShape): number[] {
  const rotation = shape.rotation ?? 0;
  const { x, y, width: w, height: h } = shape;
  if (rotation === 0) return [x, y, x + w, y, x + w, y + h, x, y + h];
  const cx = x + w / 2;
  const cy = y + h / 2;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const out: number[] = [];
  for (const [dx, dy] of [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
  ] as const) {
    out.push(cx + dx * cos - dy * sin, cy + dx * sin + dy * cos);
  }
  return out;
}

export function bboxBounds(shape: BBoxShape): Rect {
  if (!shape.rotation) return { x: shape.x, y: shape.y, width: shape.width, height: shape.height };
  return rectFromPoints(bboxCorners(shape));
}

export function ellipseBounds(shape: EllipseShape): Rect {
  const rotation = shape.rotation ?? 0;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const hw = Math.sqrt(shape.rx * shape.rx * cos * cos + shape.ry * shape.ry * sin * sin);
  const hh = Math.sqrt(shape.rx * shape.rx * sin * sin + shape.ry * shape.ry * cos * cos);
  return { x: shape.cx - hw, y: shape.cy - hh, width: hw * 2, height: hh * 2 };
}

export const polygonBounds = (shape: PolygonShape): Rect => rectFromPoints(shape.rings[0] ?? []);
export const polylineBounds = (shape: PolylineShape): Rect => rectFromPoints(shape.points);
export const keypointsBounds = (shape: KeypointsShape): Rect => rectFromPoints(shape.points);

// ---------- hit tests ----------

/** Point-in-polygon with the annotix fill rule (nonzero outer ring minus holes). */
export const pointInRings = pointInPolygon;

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
  const len = dx * dx + dy * dy;
  let t = len === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len;
  t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx - px;
  const y = ay + t * dy - py;
  return x * x + y * y;
}

export function distanceToPolylineSq(
  points: readonly number[],
  px: number,
  py: number,
  closed = false,
): number {
  let best = Number.POSITIVE_INFINITY;
  const n = points.length / 2;
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const j = (i + 1) % n;
    const d = distanceToSegmentSq(
      px,
      py,
      points[i * 2] ?? 0,
      points[i * 2 + 1] ?? 0,
      points[j * 2] ?? 0,
      points[j * 2 + 1] ?? 0,
    );
    if (d < best) best = d;
  }
  if (n === 1) {
    const dx = (points[0] ?? 0) - px;
    const dy = (points[1] ?? 0) - py;
    best = dx * dx + dy * dy;
  }
  return best;
}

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

export function hitPolygon(
  shape: PolygonShape,
  px: number,
  py: number,
  tolerance: number,
): boolean {
  if (pointInRings(shape.rings, px, py)) return true;
  if (tolerance <= 0) return false;
  const t2 = tolerance * tolerance;
  return shape.rings.some((ring) => distanceToPolylineSq(ring, px, py, true) <= t2);
}

export const hitPolyline = (
  shape: PolylineShape,
  px: number,
  py: number,
  tolerance: number,
): boolean => distanceToPolylineSq(shape.points, px, py) <= tolerance * tolerance;

export function hitKeypoints(
  shape: KeypointsShape,
  px: number,
  py: number,
  tolerance: number,
): boolean {
  const t2 = tolerance * tolerance;
  for (let i = 0; i + 1 < shape.points.length; i += 2) {
    if ((shape.visibility?.[i / 2] ?? 2) === 0) continue;
    const dx = (shape.points[i] ?? 0) - px;
    const dy = (shape.points[i + 1] ?? 0) - py;
    if (dx * dx + dy * dy <= t2) return true;
  }
  return false;
}

// ---------- simplification ----------

/**
 * Ramer–Douglas–Peucker on a flat point array. Iterative so huge rings don't blow the stack.
 * Returns the input unchanged if nothing can be removed.
 */
export function simplifyFlat<T extends readonly number[]>(
  points: T,
  tolerance: number,
  closed = false,
): T | number[] {
  const n = points.length / 2;
  if (n <= (closed ? 4 : 2) || tolerance <= 0) return points;
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const t2 = tolerance * tolerance;
  const stack: number[] = [0, n - 1];
  for (;;) {
    const end = stack.pop();
    const start = stack.pop();
    if (end === undefined || start === undefined) break;
    let maxD = 0;
    let index = -1;
    const ax = points[start * 2] ?? 0;
    const ay = points[start * 2 + 1] ?? 0;
    const bx = points[end * 2] ?? 0;
    const by = points[end * 2 + 1] ?? 0;
    for (let i = start + 1; i < end; i++) {
      const d = distanceToSegmentSq(points[i * 2] ?? 0, points[i * 2 + 1] ?? 0, ax, ay, bx, by);
      if (d > maxD) {
        maxD = d;
        index = i;
      }
    }
    if (index !== -1 && maxD > t2) {
      keep[index] = 1;
      stack.push(start, index, index, end);
    }
  }
  let count = 0;
  for (let i = 0; i < n; i++) count += keep[i] ?? 0;
  if (count === n) return points;
  if (closed && count < 3) return points;
  const out = new Array<number>(count * 2);
  let k = 0;
  for (let i = 0; i < n; i++) {
    if (keep[i]) {
      out[k++] = points[i * 2] ?? 0;
      out[k++] = points[i * 2 + 1] ?? 0;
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
  const n = points.length >> 1;
  if (n < 2 || on <= 0) return [];
  const whole = () => {
    const p = Array.from(points);
    if (closed) p.push(p[0] ?? 0, p[1] ?? 0);
    return [p];
  };
  if (off <= 0) return whole();
  const segs = closed ? n : n - 1;
  let total = 0;
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n;
    total += Math.hypot(
      (points[j * 2] ?? 0) - (points[i * 2] ?? 0),
      (points[j * 2 + 1] ?? 0) - (points[i * 2 + 1] ?? 0),
    );
  }
  if (total / (on + off) > maxDashes) return whole();
  const period = on + off;
  const out: number[][] = [];
  let t = 0; // position within the pattern
  let current: number[] | null = [points[0] ?? 0, points[1] ?? 0];
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n;
    const ax = points[i * 2] ?? 0;
    const ay = points[i * 2 + 1] ?? 0;
    const dx = (points[j * 2] ?? 0) - ax;
    const dy = (points[j * 2 + 1] ?? 0) - ay;
    const len = Math.hypot(dx, dy);
    let pos = 0;
    while (pos < len) {
      const drawing = t < on;
      const step = Math.min((drawing ? on : period) - t, len - pos);
      pos += step;
      t += step;
      const x = ax + (dx * pos) / len;
      const y = ay + (dy * pos) / len;
      if (drawing && current) current.push(x, y);
      if (drawing && t >= on) {
        if (current && current.length >= 4) out.push(current);
        current = null;
      }
      if (t >= period) {
        t = 0;
        current = [x, y];
      }
    }
  }
  if (current && current.length >= 4) out.push(current);
  return out;
}
