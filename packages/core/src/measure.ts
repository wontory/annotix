import { bboxCorners } from './geometry';
import { polygonArea } from './polygon';
import type { BuiltinShape, EllipseShape, Shape } from './types';

const builtin = (s: Shape): BuiltinShape | null =>
  ['bbox', 'ellipse', 'polygon', 'polyline', 'keypoints', 'mask'].includes(s.type)
    ? (s as BuiltinShape)
    : null;

/**
 * Ellipse as a polygon ring. Segment count follows the size (about one vertex per `step`
 * image px of perimeter, clamped to 16..512), so small and huge ellipses both stay round.
 */
export function ellipseRing(s: EllipseShape, step = 4): number[] {
  const perim = Math.PI * (3 * (s.rx + s.ry) - Math.sqrt((3 * s.rx + s.ry) * (s.rx + 3 * s.ry)));
  const n = Math.max(16, Math.min(512, Math.ceil(perim / Math.max(step, 1e-6))));
  const r = s.rotation ?? 0;
  const c = Math.cos(r);
  const sn = Math.sin(r);
  const out = new Array<number>(n * 2);
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const x = Math.cos(t) * s.rx;
    const y = Math.sin(t) * s.ry;
    out[i * 2] = s.cx + x * c - y * sn;
    out[i * 2 + 1] = s.cy + x * sn + y * c;
  }
  return out;
}

/**
 * Closed area shapes as polygon rings (`[outer, ...holes]`), ready for `polygonUnion`,
 * `polygonDifference` etc. Returns null for shapes without an area (polyline, keypoints,
 * masks, custom types).
 */
export function shapeToRings(
  shape: Shape,
  options: { ellipseStep?: number } = {},
): number[][] | null {
  const s = builtin(shape);
  if (!s) return null;
  switch (s.type) {
    case 'bbox':
      return [bboxCorners(s)];
    case 'ellipse':
      return [ellipseRing(s, options.ellipseStep)];
    case 'polygon':
      return s.rings.map((r) => r.slice());
    default:
      return null;
  }
}

/** Filled area in image px² (exact for bbox/ellipse, fill-rule aware for polygons). 0 for others. */
export function shapeArea(shape: Shape): number {
  const s = builtin(shape);
  if (!s) return 0;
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
      (p[i * 2] as number) - (p[i * 2 - 2] as number),
      (p[i * 2 + 1] as number) - (p[i * 2 - 1] as number),
    );
  if (closed && n > 2)
    len += Math.hypot(
      (p[0] as number) - (p[n * 2 - 2] as number),
      (p[1] as number) - (p[n * 2 - 1] as number),
    );
  return len;
}

/**
 * Outline length in image px: perimeter for area shapes (outer ring only), path length for
 * polylines. 0 for keypoints, masks and custom types.
 */
export function shapeLength(shape: Shape): number {
  const s = builtin(shape);
  if (!s) return 0;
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
