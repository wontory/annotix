import { isBuiltinShape } from '../types';
import type { PolygonShape, Rect, Shape } from '../types';
import {
  bboxBounds,
  ellipseBounds,
  keypointsBounds,
  polygonBounds,
  polylineBounds,
} from './geometry';
import { shapeToRings } from './measure';
import { polygonIntersection } from './polygon';

const moveFlat = (points: readonly number[], dx: number, dy: number) =>
  points.map((value, i) => (i % 2 === 0 ? value + dx : value + dy));

/** Axis-aligned bounds of a built-in vector shape, or undefined (masks, custom shapes). */
export function shapeBounds(shape: Shape): Rect | undefined {
  if (!isBuiltinShape(shape)) return undefined;
  switch (shape.type) {
    case 'bbox':
      return bboxBounds(shape);
    case 'ellipse':
      return ellipseBounds(shape);
    case 'polygon':
      return polygonBounds(shape);
    case 'polyline':
      return polylineBounds(shape);
    case 'keypoints':
      return keypointsBounds(shape);
    case 'mask':
      return undefined;
  }
}

/** The shape moved by (dx, dy). Masks get their `offset` moved; custom shapes come back as is. */
export function translateShape<S extends Shape>(shape: S, dx: number, dy: number): S;
export function translateShape(shape: Shape, dx: number, dy: number): Shape {
  if (!isBuiltinShape(shape)) return shape;
  switch (shape.type) {
    case 'bbox':
      return { ...shape, x: shape.x + dx, y: shape.y + dy };
    case 'ellipse':
      return { ...shape, cx: shape.cx + dx, cy: shape.cy + dy };
    case 'polygon':
      return { ...shape, rings: shape.rings.map((ring) => moveFlat(ring, dx, dy)) };
    case 'polyline':
    case 'keypoints':
      return { ...shape, points: moveFlat(shape.points, dx, dy) };
    case 'mask': {
      const [ox, oy] = shape.offset ?? [0, 0];
      return { ...shape, offset: [ox + dx, oy + dy] };
    }
  }
}

/** Bounds of the shape lie fully inside `rect` (within `eps` px). Unknown shapes count as inside. */
export function shapeInsideRect(shape: Shape, rect: Rect, eps = 1e-6): boolean {
  const bounds = shapeBounds(shape);
  if (!bounds) return true;
  return (
    bounds.x >= rect.x - eps &&
    bounds.y >= rect.y - eps &&
    bounds.x + bounds.width <= rect.x + rect.width + eps &&
    bounds.y + bounds.height <= rect.y + rect.height + eps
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
  if (!isBuiltinShape(shape) || shapeInsideRect(shape, rect)) return [shape];
  const x0 = rect.x;
  const y0 = rect.y;
  const x1 = rect.x + rect.width;
  const y1 = rect.y + rect.height;
  switch (shape.type) {
    case 'bbox': {
      const box = shape;
      if (!box.rotation) {
        const nx = Math.max(x0, box.x);
        const ny = Math.max(y0, box.y);
        const width = Math.min(x1, box.x + box.width) - nx;
        const height = Math.min(y1, box.y + box.height) - ny;
        return width > 0 && height > 0
          ? [{ ...box, x: nx, y: ny, width: width, height: height }]
          : [];
      }
      return clipArea(shape, rect);
    }
    case 'ellipse':
    case 'polygon':
      return clipArea(shape, rect);
    case 'polyline':
      return clipPolyline(shape.points, rect).map((points) => ({ ...shape, points }));
    case 'keypoints': {
      const line = shape;
      const points = line.points.slice();
      const visibility = Array.from(
        { length: points.length / 2 },
        (_, i) => line.visibility?.[i] ?? 2,
      );
      for (let i = 0; i < visibility.length; i++) {
        const x = points[i * 2] ?? 0;
        const y = points[i * 2 + 1] ?? 0;
        if (x >= x0 && x <= x1 && y >= y0 && y <= y1) continue;
        visibility[i] = 0;
        points[i * 2] = Math.min(x1, Math.max(x0, x));
        points[i * 2 + 1] = Math.min(y1, Math.max(y0, y));
      }
      return [{ ...line, points, visibility }];
    }
    case 'mask':
      return [shape];
  }
}

function clipArea(shape: Shape, rect: Rect): Shape[] {
  const rings = shapeToRings(shape);
  if (!rings) return [shape];
  const { x, y, width, height } = rect;
  const box = [[x, y, x + width, y, x + width, y + height, x, y + height]];
  return polygonIntersection(rings, box).map((pieces): PolygonShape => ({
    type: 'polygon',
    rings: pieces,
  }));
}

/** Liang–Barsky per segment; consecutive inside pieces are joined into one polyline. */
function clipPolyline(points: readonly number[], rect: Rect): number[][] {
  const out: number[][] = [];
  let current: number[] | null = null;
  const x0 = rect.x;
  const y0 = rect.y;
  const x1 = rect.x + rect.width;
  const y1 = rect.y + rect.height;
  for (let i = 0; i + 3 < points.length; i += 2) {
    const ax = points[i] ?? 0;
    const ay = points[i + 1] ?? 0;
    const bx = points[i + 2] ?? 0;
    const by = points[i + 3] ?? 0;
    const dx = bx - ax;
    const dy = by - ay;
    let t0 = 0;
    let t1 = 1;
    let ok = true;
    for (const [slope, offset] of [
      [-dx, ax - x0],
      [dx, x1 - ax],
      [-dy, ay - y0],
      [dy, y1 - ay],
    ] as const) {
      if (slope === 0) {
        if (offset < 0) ok = false;
        continue;
      }
      const ratio = offset / slope;
      if (slope < 0) t0 = Math.max(t0, ratio);
      else t1 = Math.min(t1, ratio);
    }
    if (!ok || t0 > t1) {
      current = null;
      continue;
    }
    const sx = ax + dx * t0;
    const sy = ay + dy * t0;
    const ex = ax + dx * t1;
    const ey = ay + dy * t1;
    if (!current || t0 > 0) {
      current = [sx, sy];
      out.push(current);
    }
    current.push(ex, ey);
    if (t1 < 1) current = null;
  }
  return out.filter((points) => points.length >= 4);
}
