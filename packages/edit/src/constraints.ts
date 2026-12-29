import {
  clipShapeToRect,
  isBuiltinShape,
  shapeBounds,
  shapeInsideRect,
  translateShape,
} from '@annotix/core';
import type { Annotation, Rect } from '@annotix/core';

import type { ConstrainContext } from './editor';

/**
 * A `constrain` that keeps shapes inside `rect` (usually the image: `{ x: 0, y: 0, ...imageSize }`).
 * Moving slides the shape along the edge; dragging a handle past it clamps the points
 * (unrotated boxes, polygons, polylines, keypoints) or stops at the last step that fit
 * (rotated boxes, ellipses). Shapes already sticking out may still be edited back in.
 * Masks and custom shapes are left alone.
 */
export function keepInside(
  rect: Rect | (() => Rect),
): (next: Annotation, previous: Annotation, ctx: ConstrainContext) => Annotation | undefined {
  return (next, previous, ctx) => {
    const box = typeof rect === 'function' ? rect() : rect;
    const shape = next.shape;
    if (!isBuiltinShape(shape) || shapeInsideRect(shape, box)) return next;
    const bounds = shapeBounds(shape);
    if (!bounds) return next;
    // Already outside before this step: do not trap it, only refuse to make it worse.
    if (!shapeInsideRect(previous.shape, box)) {
      const previousBounds = shapeBounds(previous.shape);
      return previousBounds && overflow(bounds, box) <= overflow(previousBounds, box) + 1e-9
        ? next
        : previous;
    }
    if (ctx.action === 'move') {
      const dx =
        bounds.width > box.width
          ? box.x - bounds.x
          : Math.max(box.x - bounds.x, Math.min(0, box.x + box.width - bounds.x - bounds.width));
      const dy =
        bounds.height > box.height
          ? box.y - bounds.y
          : Math.max(box.y - bounds.y, Math.min(0, box.y + box.height - bounds.y - bounds.height));
      return { ...next, shape: translateShape(shape, dx, dy) };
    }
    const clamp = (points: readonly number[]) =>
      points.map((value, i) =>
        i % 2 === 0
          ? Math.min(box.x + box.width, Math.max(box.x, value))
          : Math.min(box.y + box.height, Math.max(box.y, value)),
      );
    switch (shape.type) {
      case 'bbox':
        if (shape.rotation) return previous;
        return { ...next, shape: clipShapeToRect(shape, box)[0] ?? previous.shape };
      case 'polygon':
        return { ...next, shape: { ...shape, rings: shape.rings.map(clamp) } };
      case 'polyline':
      case 'keypoints':
        return { ...next, shape: { ...shape, points: clamp(shape.points) } };
      default:
        return previous;
    }
  };
}

/** Total px `bounds` sticks out of `rect` on all sides. */
function overflow(bounds: Rect, rect: Rect): number {
  return (
    Math.max(0, rect.x - bounds.x) +
    Math.max(0, rect.y - bounds.y) +
    Math.max(0, bounds.x + bounds.width - rect.x - rect.width) +
    Math.max(0, bounds.y + bounds.height - rect.y - rect.height)
  );
}
