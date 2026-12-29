import { isBuiltinShape } from '../types';
import type { EllipseShape, Shape } from '../types';
import { bboxCorners } from './geometry';
import { polygonArea } from './polygon';

/**
 * Ellipse as a polygon ring. Segment count follows the size (about one vertex per `step`
 * image px of perimeter, clamped to 16..512), so small and huge ellipses both stay round.
 */
export function ellipseRing(shape: EllipseShape, step = 4): number[] {
  const perimeter =
    Math.PI *
    (3 * (shape.rx + shape.ry) - Math.sqrt((3 * shape.rx + shape.ry) * (shape.rx + 3 * shape.ry)));
  const count = Math.max(16, Math.min(512, Math.ceil(perimeter / Math.max(step, 1e-6))));
  const rotation = shape.rotation ?? 0;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const out = new Array<number>(count * 2);
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2;
    const x = Math.cos(angle) * shape.rx;
    const y = Math.sin(angle) * shape.ry;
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
  const shapes = shape;
  switch (shapes.type) {
    case 'bbox':
      return [bboxCorners(shapes)];
    case 'ellipse':
      return [ellipseRing(shapes, options.ellipseStep)];
    case 'polygon':
      return shapes.rings.map((ring) => ring.slice());
    default:
      return undefined;
  }
}

/** Filled area in image px² (exact for bbox/ellipse, fill-rule aware for polygons). 0 for others. */
export function shapeArea(shape: Shape): number {
  if (!isBuiltinShape(shape)) return 0;
  const shapes = shape;
  switch (shapes.type) {
    case 'bbox':
      return shapes.width * shapes.height;
    case 'ellipse':
      return Math.PI * shapes.rx * shapes.ry;
    case 'polygon':
      return polygonArea(shapes.rings);
    default:
      return 0;
  }
}

function pathLength(points: readonly number[], closed: boolean): number {
  const count = points.length / 2;
  let length = 0;
  for (let i = 1; i < count; i++)
    length += Math.hypot(
      (points[i * 2] ?? 0) - (points[i * 2 - 2] ?? 0),
      (points[i * 2 + 1] ?? 0) - (points[i * 2 - 1] ?? 0),
    );
  if (closed && count > 2)
    length += Math.hypot(
      (points[0] ?? 0) - (points[count * 2 - 2] ?? 0),
      (points[1] ?? 0) - (points[count * 2 - 1] ?? 0),
    );
  return length;
}

/**
 * Outline length in image px: perimeter for area shapes (outer ring only), path length for
 * polylines. 0 for keypoints, masks and custom types.
 */
export function shapeLength(shape: Shape): number {
  if (!isBuiltinShape(shape)) return 0;
  const shapes = shape;
  switch (shapes.type) {
    case 'bbox':
      return 2 * (shapes.width + shapes.height);
    case 'ellipse':
      // Ramanujan's approximation.
      return (
        Math.PI *
        (3 * (shapes.rx + shapes.ry) -
          Math.sqrt((3 * shapes.rx + shapes.ry) * (shapes.rx + 3 * shapes.ry)))
      );
    case 'polygon':
      return pathLength(shapes.rings[0] ?? [], true);
    case 'polyline':
      return pathLength(shapes.points, false);
    default:
      return 0;
  }
}
