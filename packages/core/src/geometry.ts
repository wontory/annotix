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

export function bboxCorners(s: BBoxShape): number[] {
  const r = s.rotation ?? 0;
  const { x, y, width: w, height: h } = s;
  if (r === 0) return [x, y, x + w, y, x + w, y + h, x, y + h];
  const cx = x + w / 2;
  const cy = y + h / 2;
  const c = Math.cos(r);
  const sn = Math.sin(r);
  const out: number[] = [];
  for (const [dx, dy] of [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
  ] as const) {
    out.push(cx + dx * c - dy * sn, cy + dx * sn + dy * c);
  }
  return out;
}

export function bboxBounds(s: BBoxShape): Rect {
  if (!s.rotation) return { x: s.x, y: s.y, width: s.width, height: s.height };
  return rectFromPoints(bboxCorners(s));
}

export function ellipseBounds(s: EllipseShape): Rect {
  const r = s.rotation ?? 0;
  const c = Math.cos(r);
  const sn = Math.sin(r);
  const hw = Math.sqrt(s.rx * s.rx * c * c + s.ry * s.ry * sn * sn);
  const hh = Math.sqrt(s.rx * s.rx * sn * sn + s.ry * s.ry * c * c);
  return { x: s.cx - hw, y: s.cy - hh, width: hw * 2, height: hh * 2 };
}

export const polygonBounds = (s: PolygonShape): Rect => rectFromPoints(s.rings[0] ?? []);
export const polylineBounds = (s: PolylineShape): Rect => rectFromPoints(s.points);
export const keypointsBounds = (s: KeypointsShape): Rect => rectFromPoints(s.points);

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
      points[i * 2] as number,
      points[i * 2 + 1] as number,
      points[j * 2] as number,
      points[j * 2 + 1] as number,
    );
    if (d < best) best = d;
  }
  if (n === 1) {
    const dx = (points[0] as number) - px;
    const dy = (points[1] as number) - py;
    best = dx * dx + dy * dy;
  }
  return best;
}

export function hitBBox(s: BBoxShape, px: number, py: number, tol: number): boolean {
  const r = s.rotation ?? 0;
  const cx = s.x + s.width / 2;
  const cy = s.y + s.height / 2;
  const c = Math.cos(-r);
  const sn = Math.sin(-r);
  const lx = (px - cx) * c - (py - cy) * sn;
  const ly = (px - cx) * sn + (py - cy) * c;
  return Math.abs(lx) <= s.width / 2 + tol && Math.abs(ly) <= s.height / 2 + tol;
}

export function hitEllipse(s: EllipseShape, px: number, py: number, tol: number): boolean {
  const r = s.rotation ?? 0;
  const c = Math.cos(-r);
  const sn = Math.sin(-r);
  const lx = (px - s.cx) * c - (py - s.cy) * sn;
  const ly = (px - s.cx) * sn + (py - s.cy) * c;
  const rx = s.rx + tol;
  const ry = s.ry + tol;
  return (lx * lx) / (rx * rx) + (ly * ly) / (ry * ry) <= 1;
}

export function hitPolygon(s: PolygonShape, px: number, py: number, tol: number): boolean {
  if (pointInRings(s.rings, px, py)) return true;
  if (tol <= 0) return false;
  const t2 = tol * tol;
  return s.rings.some((ring) => distanceToPolylineSq(ring, px, py, true) <= t2);
}

export const hitPolyline = (s: PolylineShape, px: number, py: number, tol: number): boolean =>
  distanceToPolylineSq(s.points, px, py) <= tol * tol;

export function hitKeypoints(s: KeypointsShape, px: number, py: number, tol: number): boolean {
  const t2 = tol * tol;
  for (let i = 0; i + 1 < s.points.length; i += 2) {
    if ((s.visibility?.[i / 2] ?? 2) === 0) continue;
    const dx = (s.points[i] as number) - px;
    const dy = (s.points[i + 1] as number) - py;
    if (dx * dx + dy * dy <= t2) return true;
  }
  return false;
}

// ---------- simplification ----------

/**
 * Ramer–Douglas–Peucker on a flat point array. Iterative so huge rings don't blow the stack.
 * Returns the input unchanged if nothing can be removed.
 */
export function simplifyFlat(
  points: readonly number[],
  tolerance: number,
  closed = false,
): readonly number[] {
  const n = points.length / 2;
  if (n <= (closed ? 4 : 2) || tolerance <= 0) return points;
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const t2 = tolerance * tolerance;
  const stack: number[] = [0, n - 1];
  while (stack.length) {
    const end = stack.pop() as number;
    const start = stack.pop() as number;
    let maxD = 0;
    let idx = -1;
    const ax = points[start * 2] as number;
    const ay = points[start * 2 + 1] as number;
    const bx = points[end * 2] as number;
    const by = points[end * 2 + 1] as number;
    for (let i = start + 1; i < end; i++) {
      const d = distanceToSegmentSq(
        points[i * 2] as number,
        points[i * 2 + 1] as number,
        ax,
        ay,
        bx,
        by,
      );
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx !== -1 && maxD > t2) {
      keep[idx] = 1;
      stack.push(start, idx, idx, end);
    }
  }
  let count = 0;
  for (let i = 0; i < n; i++) count += keep[i] as number;
  if (count === n) return points;
  if (closed && count < 3) return points;
  const out = new Array<number>(count * 2);
  let k = 0;
  for (let i = 0; i < n; i++) {
    if (keep[i]) {
      out[k++] = points[i * 2] as number;
      out[k++] = points[i * 2 + 1] as number;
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
    if (closed) p.push(p[0] as number, p[1] as number);
    return [p];
  };
  if (off <= 0) return whole();
  const segs = closed ? n : n - 1;
  let total = 0;
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n;
    total += Math.hypot(
      (points[j * 2] as number) - (points[i * 2] as number),
      (points[j * 2 + 1] as number) - (points[i * 2 + 1] as number),
    );
  }
  if (total / (on + off) > maxDashes) return whole();
  const period = on + off;
  const out: number[][] = [];
  let t = 0; // position within the pattern
  let cur: number[] | null = [points[0] as number, points[1] as number];
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n;
    const ax = points[i * 2] as number;
    const ay = points[i * 2 + 1] as number;
    const dx = (points[j * 2] as number) - ax;
    const dy = (points[j * 2 + 1] as number) - ay;
    const len = Math.hypot(dx, dy);
    let pos = 0;
    while (pos < len) {
      const drawing = t < on;
      const step = Math.min((drawing ? on : period) - t, len - pos);
      pos += step;
      t += step;
      const x = ax + (dx * pos) / len;
      const y = ay + (dy * pos) / len;
      if (drawing && cur) cur.push(x, y);
      if (drawing && t >= on) {
        if (cur && cur.length >= 4) out.push(cur);
        cur = null;
      }
      if (t >= period) {
        t = 0;
        cur = [x, y];
      }
    }
  }
  if (cur && cur.length >= 4) out.push(cur);
  return out;
}
