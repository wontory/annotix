import {
  bboxBounds,
  ellipseBounds,
  keypointsBounds,
  polygonBounds,
  polylineBounds,
} from './geometry';
import { shapeToRings } from './measure';
import { polygonIntersection } from './polygon';
import type {
  BBoxShape,
  EllipseShape,
  KeypointsShape,
  PolygonShape,
  PolylineShape,
  Rect,
  Shape,
} from './types';

const moveFlat = (pts: readonly number[], dx: number, dy: number) =>
  pts.map((v, i) => (i % 2 === 0 ? v + dx : v + dy));

/** Axis-aligned bounds of a built-in vector shape, or null (masks, custom shapes). */
export function shapeBounds(shape: Shape): Rect | null {
  switch (shape.type) {
    case 'bbox':
      return bboxBounds(shape as BBoxShape);
    case 'ellipse':
      return ellipseBounds(shape as EllipseShape);
    case 'polygon':
      return polygonBounds(shape as PolygonShape);
    case 'polyline':
      return polylineBounds(shape as PolylineShape);
    case 'keypoints':
      return keypointsBounds(shape as KeypointsShape);
    default:
      return null;
  }
}

/** The shape moved by (dx, dy). Masks get their `offset` moved; custom shapes come back as is. */
export function translateShape<S extends Shape>(shape: S, dx: number, dy: number): S {
  return translateAny(shape, dx, dy) as S;
}

function translateAny(s: Shape, dx: number, dy: number): Shape {
  switch (s.type) {
    case 'bbox':
      return { ...s, x: (s.x as number) + dx, y: (s.y as number) + dy };
    case 'ellipse':
      return { ...s, cx: (s.cx as number) + dx, cy: (s.cy as number) + dy };
    case 'polygon':
      return { ...s, rings: (s.rings as number[][]).map((r) => moveFlat(r, dx, dy)) };
    case 'polyline':
    case 'keypoints':
      return { ...s, points: moveFlat(s.points as number[], dx, dy) };
    case 'mask': {
      const [ox, oy] = (s.offset as [number, number] | undefined) ?? [0, 0];
      return { ...s, offset: [ox + dx, oy + dy] };
    }
    default:
      return s;
  }
}

/** Bounds of the shape lie fully inside `rect` (within `eps` px). Unknown shapes count as inside. */
export function shapeInsideRect(shape: Shape, rect: Rect, eps = 1e-6): boolean {
  const b = shapeBounds(shape);
  if (!b) return true;
  return (
    b.x >= rect.x - eps &&
    b.y >= rect.y - eps &&
    b.x + b.width <= rect.x + rect.width + eps &&
    b.y + b.height <= rect.y + rect.height + eps
  );
}

/**
 * Cut a shape to `rect` (e.g. the image: `{ x: 0, y: 0, ...imageSize }`). Returns the pieces
 * inside: [] if nothing is left, `[shape]` unchanged if it was inside already.
 * - unrotated boxes stay boxes; rotated boxes, ellipses and polygons become polygons
 * - polylines are split where they leave the rect
 * - keypoints outside get visibility 0 (COCO: not labeled) and are clamped onto the edge
 * Masks and custom shapes are returned unchanged.
 */
export function clipShapeToRect(shape: Shape, rect: Rect): Shape[] {
  if (shapeInsideRect(shape, rect)) return [shape];
  const x0 = rect.x;
  const y0 = rect.y;
  const x1 = rect.x + rect.width;
  const y1 = rect.y + rect.height;
  switch (shape.type) {
    case 'bbox': {
      const s = shape as BBoxShape;
      if (!s.rotation) {
        const nx = Math.max(x0, s.x);
        const ny = Math.max(y0, s.y);
        const w = Math.min(x1, s.x + s.width) - nx;
        const h = Math.min(y1, s.y + s.height) - ny;
        return w > 0 && h > 0 ? [{ ...s, x: nx, y: ny, width: w, height: h }] : [];
      }
      return clipArea(shape, rect);
    }
    case 'ellipse':
    case 'polygon':
      return clipArea(shape, rect);
    case 'polyline':
      return clipPolyline((shape as PolylineShape).points, rect).map((points): PolylineShape => ({
        ...(shape as PolylineShape),
        points,
      }));
    case 'keypoints': {
      const s = shape as KeypointsShape;
      const pts = s.points.slice();
      const vis = Array.from({ length: pts.length / 2 }, (_, i) => s.visibility?.[i] ?? 2);
      for (let i = 0; i < vis.length; i++) {
        const x = pts[i * 2] as number;
        const y = pts[i * 2 + 1] as number;
        if (x >= x0 && x <= x1 && y >= y0 && y <= y1) continue;
        vis[i] = 0;
        pts[i * 2] = Math.min(x1, Math.max(x0, x));
        pts[i * 2 + 1] = Math.min(y1, Math.max(y0, y));
      }
      return [{ ...s, points: pts, visibility: vis }];
    }
    default:
      return [shape];
  }
}

function clipArea(shape: Shape, rect: Rect): Shape[] {
  const rings = shapeToRings(shape);
  if (!rings) return [shape];
  const { x, y, width: w, height: h } = rect;
  const box = [[x, y, x + w, y, x + w, y + h, x, y + h]];
  return polygonIntersection(rings, box).map((r): PolygonShape => ({ type: 'polygon', rings: r }));
}

/** Liang–Barsky per segment; consecutive inside pieces are joined into one polyline. */
function clipPolyline(points: readonly number[], rect: Rect): number[][] {
  const out: number[][] = [];
  let cur: number[] | null = null;
  const x0 = rect.x;
  const y0 = rect.y;
  const x1 = rect.x + rect.width;
  const y1 = rect.y + rect.height;
  for (let i = 0; i + 3 < points.length; i += 2) {
    const ax = points[i] as number;
    const ay = points[i + 1] as number;
    const bx = points[i + 2] as number;
    const by = points[i + 3] as number;
    const dx = bx - ax;
    const dy = by - ay;
    let t0 = 0;
    let t1 = 1;
    let ok = true;
    for (const [p, q] of [
      [-dx, ax - x0],
      [dx, x1 - ax],
      [-dy, ay - y0],
      [dy, y1 - ay],
    ] as const) {
      if (p === 0) {
        if (q < 0) ok = false;
        continue;
      }
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
    }
    if (!ok || t0 > t1) {
      cur = null;
      continue;
    }
    const sx = ax + dx * t0;
    const sy = ay + dy * t0;
    const ex = ax + dx * t1;
    const ey = ay + dy * t1;
    if (!cur || t0 > 0) {
      cur = [sx, sy];
      out.push(cur);
    }
    cur.push(ex, ey);
    if (t1 < 1) cur = null;
  }
  return out.filter((p) => p.length >= 4);
}
