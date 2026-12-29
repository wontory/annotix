import {
  clipShapeToRect,
  isShapeType,
  maskOutlinePoints,
  maskToPolygons,
  minAreaRect,
  shapeInsideRect,
  shapeToRings,
  simplifyFlat,
} from '@annotix/core';
import type { Annotation, MaskData, PolygonShape, Shape } from '@annotix/core';
import type { Annotix } from '@annotix/pixi';

import { unlocked } from '@/entities/annotation';
import type { History } from '@/shared/lib';

/** Points whose hull is the shape's hull, for any shape a box can be fitted to. */
function hullPoints(annotation: Annotation, masks: Map<string, MaskData>): number[] | undefined {
  const shape = annotation.shape;
  if (isShapeType(shape, 'mask')) {
    const mask = masks.get(shape.maskId);
    return mask ? maskOutlinePoints(mask) : undefined;
  }
  if (isShapeType(shape, 'polyline') || isShapeType(shape, 'keypoints'))
    return shape.points.slice();
  return shapeToRings(shape)?.[0];
}

export function canFitBox(annotation: Annotation | undefined): boolean {
  return (
    annotation !== undefined &&
    annotation.shape.type !== 'bbox' &&
    ['mask', 'polygon', 'ellipse', 'polyline', 'keypoints'].includes(annotation.shape.type)
  );
}

/**
 * Replaces annotations by their minimum-area rotated box (minAreaRect), one undo step.
 * Masks become boxes too; their pixels are kept in the store (undo brings them back).
 */
export function fitRotatedBoxes(
  engine: Annotix,
  history: History | undefined,
  ids: readonly string[],
  masks: Map<string, MaskData>,
): string[] {
  ids = unlocked(engine, ids);
  const made: string[] = [];
  const run = () => {
    for (const id of ids) {
      const before = engine.get(id);
      if (!canFitBox(before) || !before) continue;
      const points = hullPoints(before, masks);
      const box = points && minAreaRect(points);
      if (!box) continue;
      const after: Annotation = { ...before, id: `${id}-box`, shape: box };
      engine.remove(id);
      history?.push({ kind: 'remove', annotation: before });
      engine.add(after);
      history?.push({ kind: 'add', annotation: after });
      made.push(after.id);
    }
  };
  if (history) history.group(run);
  else run();
  if (made.length > 0) engine.setExclusiveState('selected', made);
  return made;
}

export function canTracePolygon(annotation: Annotation | undefined): boolean {
  return annotation?.shape.type === 'mask';
}

/**
 * Replaces mask annotations by the polygons of their outline (maskToPolygons), one undo step.
 * One mask can become several polygons (separate blobs); holes are kept.
 */
export function masksToPolygons(
  engine: Annotix,
  history: History | undefined,
  ids: readonly string[],
  masks: Map<string, MaskData>,
): string[] {
  ids = unlocked(engine, ids);
  const made: string[] = [];
  const run = () => {
    for (const id of ids) {
      const before = engine.get(id);
      if (!before || !isShapeType(before.shape, 'mask')) continue;
      const mask = masks.get(before.shape.maskId);
      if (!mask) continue;
      const polygons = maskToPolygons(mask, { minArea: 4 });
      if (polygons.length === 0) continue;
      const [ox, oy] = before.shape.offset ?? [0, 0];
      engine.remove(id);
      history?.push({ kind: 'remove', annotation: before });
      polygons.forEach((rings, i) => {
        const shape: PolygonShape = {
          type: 'polygon',
          rings:
            ox || oy
              ? rings.map((ring) => ring.map((value, k) => value + (k % 2 ? oy : ox)))
              : rings,
        };
        const after: Annotation = {
          ...before,
          id: polygons.length === 1 ? `${id}-poly` : `${id}-poly-${i + 1}`,
          shape,
        };
        engine.add(after);
        history?.push({ kind: 'add', annotation: after });
        made.push(after.id);
      });
    }
  };
  if (history) history.group(run);
  else run();
  if (made.length > 0) engine.setExclusiveState('selected', made);
  return made;
}

const imageRect = (engine: Annotix) => ({ x: 0, y: 0, ...engine.viewport.imageSize });

/** Sticks out of the image (vector shapes only: mask pixels cannot leave it). */
export function isOutsideImage(engine: Annotix, annotation: Annotation | undefined): boolean {
  return (
    annotation !== undefined &&
    annotation.shape.type !== 'mask' &&
    !shapeInsideRect(annotation.shape, imageRect(engine))
  );
}

/**
 * Cuts annotations to the image, one undo step. Shapes fully outside are removed, a polyline
 * leaving and re-entering the image becomes several, polygons may split into pieces.
 */
export function clipToImage(
  engine: Annotix,
  history: History | undefined,
  ids: readonly string[],
): string[] {
  ids = unlocked(engine, ids);
  const kept: string[] = [];
  const bounds = imageRect(engine);
  const run = () => {
    for (const id of ids) {
      const before = engine.get(id);
      if (!before || !isOutsideImage(engine, before)) continue;
      const pieces = clipShapeToRect(before.shape, bounds);
      const [piece] = pieces;
      if (piece && pieces.length === 1) {
        const after = { ...before, shape: piece };
        engine.update(after);
        history?.push({ kind: 'change', before, after });
        kept.push(id);
        continue;
      }
      engine.remove(id);
      history?.push({ kind: 'remove', annotation: before });
      pieces.forEach((shape, i) => {
        const annotation: Annotation = { ...before, id: `${id}-c${i + 1}`, shape };
        engine.add(annotation);
        history?.push({ kind: 'add', annotation });
        kept.push(annotation.id);
      });
    }
  };
  if (history) history.group(run);
  else run();
  engine.setExclusiveState('selected', kept);
  return kept;
}

/** Vertices of a polygon or polyline; 0 for every other shape. */
export function vertexCount(annotation: Annotation | undefined): number {
  const shape = annotation?.shape;
  if (!shape) return 0;
  if (isShapeType(shape, 'polygon'))
    return shape.rings.reduce((total, ring) => total + ring.length / 2, 0);
  if (isShapeType(shape, 'polyline')) return shape.points.length / 2;
  return 0;
}

/** Worth simplifying: a polygon or polyline with many vertices. */
export function canSimplify(annotation: Annotation | undefined): boolean {
  return vertexCount(annotation) > 8;
}

const simplified = (shape: Shape, tolerance: number): Shape => {
  if (isShapeType(shape, 'polygon'))
    return { ...shape, rings: shape.rings.map((ring) => simplifyFlat(ring, tolerance, true)) };
  if (isShapeType(shape, 'polyline'))
    return { ...shape, points: simplifyFlat(shape.points, tolerance) };
  return shape;
};

/**
 * Drops vertices that bend the outline by less than `tolerance` image px (Douglas–Peucker),
 * one undo step. Returns how many vertices were removed.
 */
export function simplifyShapes(
  engine: Annotix,
  history: History | undefined,
  ids: readonly string[],
  tolerance: number,
): number {
  ids = unlocked(engine, ids);
  let removed = 0;
  const run = () => {
    for (const id of ids) {
      const before = engine.get(id);
      if (!before || !canSimplify(before)) continue;
      const shape = simplified(before.shape, tolerance);
      const after = { ...before, shape };
      const dropped = vertexCount(before) - vertexCount(after);
      if (!dropped) continue;
      removed += dropped;
      engine.update(after);
      history?.push({ kind: 'change', before, after });
    }
  };
  if (history) history.group(run);
  else run();
  return removed;
}
