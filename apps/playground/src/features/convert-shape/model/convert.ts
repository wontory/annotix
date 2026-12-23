import {
  type Annotation,
  clipShapeToRect,
  type MaskData,
  maskOutlinePoints,
  maskToPolygons,
  minAreaRect,
  type PolygonShape,
  type PolylineShape,
  type Shape,
  shapeInsideRect,
  shapeToRings,
  simplifyFlat,
} from '@annotix/core';
import type { Annotix } from '@annotix/pixi';
import type { History } from '@/shared/lib';
import { unlocked } from '@/entities/annotation';

/** Points whose hull is the shape's hull, for any shape we can fit a box to. */
function hullPoints(a: Annotation, masks: Map<string, MaskData>): number[] | null {
  const s = a.shape;
  if (s.type === 'mask') {
    const m = masks.get(s.maskId as string);
    return m ? maskOutlinePoints(m) : null;
  }
  if (s.type === 'polyline' || s.type === 'keypoints') return (s.points as number[]).slice();
  return shapeToRings(s)?.[0] ?? null;
}

export const canFitBox = (a: Annotation | undefined) =>
  !!a &&
  a.shape.type !== 'bbox' &&
  ['mask', 'polygon', 'ellipse', 'polyline', 'keypoints'].includes(a.shape.type);

/**
 * Replace annotations by their minimum-area rotated box (minAreaRect), one undo step.
 * Masks become boxes too; their pixels are kept in the store (undo brings them back).
 */
export function fitRotatedBoxes(
  engine: Annotix,
  history: History | null,
  ids: string[],
  masks: Map<string, MaskData>,
): string[] {
  ids = unlocked(engine, ids);
  const made: string[] = [];
  const run = () => {
    for (const id of ids) {
      const before = engine.get(id);
      if (!canFitBox(before) || !before) continue;
      const pts = hullPoints(before, masks);
      const box = pts && minAreaRect(pts);
      if (!box) continue;
      const after: Annotation = { ...before, id: `${id}-box`, shape: box };
      engine.remove(id);
      history?.push({ kind: 'remove', a: before });
      engine.add(after);
      history?.push({ kind: 'add', a: after });
      made.push(after.id);
    }
  };
  if (history) history.group(run);
  else run();
  if (made.length) engine.setExclusiveState('selected', made);
  return made;
}

export const canTracePolygon = (a: Annotation | undefined) => a?.shape.type === 'mask';

/**
 * Replace mask annotations by the polygons of their outline (maskToPolygons), one undo step.
 * One mask can become several polygons (separate blobs); holes are kept.
 */
export function masksToPolygons(
  engine: Annotix,
  history: History | null,
  ids: string[],
  masks: Map<string, MaskData>,
): string[] {
  ids = unlocked(engine, ids);
  const made: string[] = [];
  const run = () => {
    for (const id of ids) {
      const before = engine.get(id);
      if (!before || before.shape.type !== 'mask') continue;
      const m = masks.get(before.shape.maskId as string);
      if (!m) continue;
      const polys = maskToPolygons(m, { minArea: 4 });
      if (!polys.length) continue;
      const [ox, oy] = (before.shape.offset as [number, number] | undefined) ?? [0, 0];
      engine.remove(id);
      history?.push({ kind: 'remove', a: before });
      polys.forEach((rings, i) => {
        const shape: PolygonShape = {
          type: 'polygon',
          rings: ox || oy ? rings.map((r) => r.map((v, k) => v + (k % 2 ? oy : ox))) : rings,
        };
        const after: Annotation = {
          ...before,
          id: polys.length === 1 ? `${id}-poly` : `${id}-poly-${i + 1}`,
          shape,
        };
        engine.add(after);
        history?.push({ kind: 'add', a: after });
        made.push(after.id);
      });
    }
  };
  if (history) history.group(run);
  else run();
  if (made.length) engine.setExclusiveState('selected', made);
  return made;
}

const imageRect = (engine: Annotix) => ({ x: 0, y: 0, ...engine.viewport.imageSize });

/** Sticks out of the image (vector shapes only: mask pixels can't leave it). */
export const isOutsideImage = (engine: Annotix, a: Annotation | undefined) =>
  !!a && a.shape.type !== 'mask' && !shapeInsideRect(a.shape, imageRect(engine));

/**
 * Cut annotations to the image, one undo step. Shapes fully outside are removed, a polyline
 * leaving and re-entering the image becomes several, polygons may split into pieces.
 */
export function clipToImage(engine: Annotix, history: History | null, ids: string[]): string[] {
  ids = unlocked(engine, ids);
  const kept: string[] = [];
  const r = imageRect(engine);
  const run = () => {
    for (const id of ids) {
      const before = engine.get(id);
      if (!before || !isOutsideImage(engine, before)) continue;
      const pieces = clipShapeToRect(before.shape, r);
      if (pieces.length === 1) {
        const after = { ...before, shape: pieces[0] as Shape };
        engine.update(after);
        history?.push({ kind: 'change', before, after });
        kept.push(id);
        continue;
      }
      engine.remove(id);
      history?.push({ kind: 'remove', a: before });
      pieces.forEach((shape, i) => {
        const a: Annotation = { ...before, id: `${id}-c${i + 1}`, shape };
        engine.add(a);
        history?.push({ kind: 'add', a });
        kept.push(a.id);
      });
    }
  };
  if (history) history.group(run);
  else run();
  engine.setExclusiveState('selected', kept);
  return kept;
}

const vertexCount = (a: Annotation | undefined): number => {
  const s = a?.shape;
  if (s?.type === 'polygon') return (s.rings as number[][]).reduce((n, r) => n + r.length / 2, 0);
  if (s?.type === 'polyline') return (s.points as number[]).length / 2;
  return 0;
};

export { vertexCount };

/** Worth simplifying: a polygon or polyline with many vertices. */
export const canSimplify = (a: Annotation | undefined) => vertexCount(a) > 8;

/**
 * Drop vertices that bend the outline by less than `tolerance` image px (Douglas–Peucker),
 * one undo step. Returns how many vertices were removed.
 */
export function simplifyShapes(
  engine: Annotix,
  history: History | null,
  ids: string[],
  tolerance: number,
): number {
  ids = unlocked(engine, ids);
  let removed = 0;
  const run = () => {
    for (const id of ids) {
      const before = engine.get(id);
      if (!before || !canSimplify(before)) continue;
      const s = before.shape;
      const shape: Shape =
        s.type === 'polygon'
          ? {
              ...s,
              rings: (s.rings as number[][]).map(
                (r) => simplifyFlat(r, tolerance, true) as number[],
              ),
            }
          : ({
              ...s,
              points: simplifyFlat((s as PolylineShape).points, tolerance) as number[],
            } as Shape);
      const after = { ...before, shape };
      const d = vertexCount(before) - vertexCount(after);
      if (!d) continue;
      removed += d;
      engine.update(after);
      history?.push({ kind: 'change', before, after });
    }
  };
  if (history) history.group(run);
  else run();
  return removed;
}
