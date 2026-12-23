import { bboxCorners } from './geometry';
import { polygonArea } from './polygon';
import { isBuiltinShape } from './types';
import type { EllipseShape, Shape } from './types';

/**
 * Ellipse as a polygon ring. Segment count follows the size (about one vertex per `step`
 * image px of perimeter, clamped to 16..512), so small and huge ellipses both stay round.
 */
export function ellipseRing(shape: EllipseShape, step = 4): number[] {
  const perimeter =
    Math.PI *
    (3 * (shape.rx + shape.ry) - Math.sqrt((3 * shape.rx + shape.ry) * (shape.rx + 3 * shape.ry)));
  const n = Math.max(16, Math.min(512, Math.ceil(perimeter / Math.max(step, 1e-6))));
  const rotation = shape.rotation ?? 0;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const out = new Array<number>(n * 2);
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const x = Math.cos(t) * shape.rx;
    const y = Math.sin(t) * shape.ry;
    out[i * 2] = shape.cx + x * cos - y * sin;
    out[i * 2 + 1] = shape.cy + x * sin + y * cos;
  }
  return out;
}

/**
 * Closed area shapes as polygon rings (`[outer, ...holes]`), ready for `polygonUnion`,
 * `polygonDifference` etc. Returns undefined for shapes without an area (polyline, keypoints,
 * masks, custom types).
 */
export function shapeToRings(
  shape: Shape,
  options: { ellipseStep?: number } = {},
): number[][] | undefined {
  if (!isBuiltinShape(shape)) return undefined;
  const s = shape;
  switch (s.type) {
    case 'bbox':
      return [bboxCorners(s)];
    case 'ellipse':
      return [ellipseRing(s, options.ellipseStep)];
    case 'polygon':
      return s.rings.map((r) => r.slice());
    default:
      return undefined;
  }
}

/** Filled area in image px² (exact for bbox/ellipse, fill-rule aware for polygons). 0 for others. */
export function shapeArea(shape: Shape): number {
  if (!isBuiltinShape(shape)) return 0;
  const s = shape;
  switch (s.type) {
    case 'bbox':
      return s.width * s.height;
    case 'ellipse':
      return Math.PI * s.rx * s.ry;
    case 'polygon':
      return polygonArea(s.rings);
    default:
      return 0;
  }
}

function pathLength(p: readonly number[], closed: boolean): number {
  const n = p.length / 2;
  let len = 0;
  for (let i = 1; i < n; i++)
    len += Math.hypot(
      (p[i * 2] ?? 0) - (p[i * 2 - 2] ?? 0),
      (p[i * 2 + 1] ?? 0) - (p[i * 2 - 1] ?? 0),
    );
  if (closed && n > 2)
    len += Math.hypot((p[0] ?? 0) - (p[n * 2 - 2] ?? 0), (p[1] ?? 0) - (p[n * 2 - 1] ?? 0));
  return len;
}

/**
 * Outline length in image px: perimeter for area shapes (outer ring only), path length for
 * polylines. 0 for keypoints, masks and custom types.
 */
export function shapeLength(shape: Shape): number {
  if (!isBuiltinShape(shape)) return 0;
  const s = shape;
  switch (s.type) {
    case 'bbox':
      return 2 * (s.width + s.height);
    case 'ellipse':
      // Ramanujan's approximation.
      return Math.PI * (3 * (s.rx + s.ry) - Math.sqrt((3 * s.rx + s.ry) * (s.rx + 3 * s.ry)));
    case 'polygon':
      return pathLength(s.rings[0] ?? [], true);
    case 'polyline':
      return pathLength(s.points, false);
    default:
      return 0;
  }
}
