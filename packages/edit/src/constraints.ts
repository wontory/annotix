import {
  type Annotation,
  clipShapeToRect,
  type Rect,
  shapeBounds,
  shapeInsideRect,
  translateShape,
} from '@annotix/core';
import type { ConstrainContext } from './editor';

/**
 * A `constrain` that keeps shapes inside `rect` (usually the image: `{ x: 0, y: 0, ...imageSize }`).
 * Moving slides the shape along the edge; dragging a handle past it clamps the points
 * (unrotated boxes, polygons, polylines, keypoints) or stops at the last step that fit
 * (rotated boxes, ellipses). Shapes already sticking out may still be edited back in.
 * Masks and custom shapes are left alone.
 */
export function keepInside(rect: Rect | (() => Rect)) {
  return (next: Annotation, prev: Annotation, ctx: ConstrainContext): Annotation | null => {
    const r = typeof rect === 'function' ? rect() : rect;
    const s = next.shape;
    if (shapeInsideRect(s, r)) return next;
    const b = shapeBounds(s);
    if (!b) return next;
    // Already outside before this step: don't trap it, only refuse to make it worse.
    if (!shapeInsideRect(prev.shape, r)) {
      const pb = shapeBounds(prev.shape) as Rect;
      return overflow(b, r) <= overflow(pb, r) + 1e-9 ? next : prev;
    }
    if (ctx.action === 'move') {
      const dx =
        b.width > r.width
          ? r.x - b.x
          : Math.max(r.x - b.x, Math.min(0, r.x + r.width - b.x - b.width));
      const dy =
        b.height > r.height
          ? r.y - b.y
          : Math.max(r.y - b.y, Math.min(0, r.y + r.height - b.y - b.height));
      return { ...next, shape: translateShape(s, dx, dy) };
    }
    const clamp = (pts: readonly number[]) =>
      pts.map((v, i) =>
        i % 2 === 0
          ? Math.min(r.x + r.width, Math.max(r.x, v))
          : Math.min(r.y + r.height, Math.max(r.y, v)),
      );
    switch (s.type) {
      case 'bbox':
        if (s.rotation) return prev;
        return { ...next, shape: clipShapeToRect(s, r)[0] ?? prev.shape };
      case 'polygon':
        return { ...next, shape: { ...s, rings: (s.rings as number[][]).map(clamp) } };
      case 'polyline':
      case 'keypoints':
        return { ...next, shape: { ...s, points: clamp(s.points as number[]) } };
      default:
        return prev;
    }
  };
}

/** Total px the rect sticks out of `r` on all sides. */
function overflow(b: Rect, r: Rect): number {
  return (
    Math.max(0, r.x - b.x) +
    Math.max(0, r.y - b.y) +
    Math.max(0, b.x + b.width - r.x - r.width) +
    Math.max(0, b.y + b.height - r.y - r.height)
  );
}
