import { isBuiltinShape } from '@annotix/core';
import type { Annotation, Point, Shape } from '@annotix/core';
import type { Annotix } from '@annotix/pixi';

import { CLASSES, isPrediction } from '@/entities/annotation';
import type { PredictionData } from '@/entities/annotation';

/** Seeded so the same labels always give the same "model output". */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** Moves and scales every coordinate of a shape about `c`. */
function warp(shape: Shape, center: Point, k: number, offset: Point): Shape | undefined {
  const px = (x: number) => center[0] + (x - center[0]) * k + offset[0];
  const py = (y: number) => center[1] + (y - center[1]) * k + offset[1];
  const flat = (p: readonly number[]) => p.map((v, i) => (i % 2 ? py(v) : px(v)));
  if (!isBuiltinShape(shape)) return undefined;
  switch (shape.type) {
    case 'bbox':
      return {
        ...shape,
        x: px(shape.x),
        y: py(shape.y),
        width: shape.width * k,
        height: shape.height * k,
      };
    case 'ellipse':
      return {
        ...shape,
        cx: px(shape.cx),
        cy: py(shape.cy),
        rx: shape.rx * k,
        ry: shape.ry * k,
      };
    case 'polygon':
      return { ...shape, rings: shape.rings.map(flat) };
    case 'polyline':
    case 'keypoints':
      return { ...shape, points: flat(shape.points) };
    case 'mask':
      return undefined; // no fake model output for masks
  }
}

/**
 * Stand-in model output for the comparison demo: most labels come back slightly off with a
 * confidence, a few are missed, a few get the wrong class (with a low score).
 */
export function addPredictions(engine: Annotix, seed = 7): number {
  const r = rng(seed);
  const out: Annotation[] = [];
  engine.forEach((annotation, bounds) => {
    if (isPrediction(annotation)) return;
    if (r() < 0.08) return; // missed
    const size = Math.max(bounds.width, bounds.height);
    const shape = warp(
      annotation.shape,
      [bounds.x + bounds.width / 2, bounds.y + bounds.height / 2],
      1 + (r() - 0.5) * 0.16,
      [(r() - 0.5) * 0.1 * size, (r() - 0.5) * 0.1 * size],
    );
    if (!shape) return;
    const wrong = r() < 0.06;
    const classId = wrong ? CLASSES[Math.floor(r() * CLASSES.length)]?.id : annotation.classId;
    const score = wrong ? 0.2 + r() * 0.4 : 0.45 + r() ** 0.5 * 0.55;
    const data: PredictionData = { prediction: true, score: Math.round(score * 100) / 100 };
    out.push({ id: `pred:${annotation.id}`, classId, shape, data, zIndex: annotation.zIndex });
  });
  engine.add(out);
  // Model output is read-only: tools and the editor skip locked labels.
  engine.setState(
    out.map((annotation) => annotation.id),
    { locked: true },
  );
  return out.length;
}

export function removePredictions(engine: Annotix): void {
  const ids: string[] = [];
  engine.forEach((annotation) => {
    if (isPrediction(annotation)) ids.push(annotation.id);
  });
  engine.remove(ids);
}
