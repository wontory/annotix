import type {
  Annotation,
  BBoxShape,
  EllipseShape,
  KeypointsShape,
  Point,
  PolygonShape,
  PolylineShape,
  Shape,
} from '@annotix/core';
import type { Annotix } from '@annotix/pixi';

import { CLASSES, isPrediction, type PredictionData } from '@/entities/annotation';

/** Seeded so the same labels always give the same "model output". */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** Moves and scales every coordinate of a shape about `c`. */
function warp(shape: Shape, c: Point, k: number, d: Point): Shape | null {
  const px = (x: number) => c[0] + (x - c[0]) * k + d[0];
  const py = (y: number) => c[1] + (y - c[1]) * k + d[1];
  const flat = (p: readonly number[]) => p.map((v, i) => (i % 2 ? py(v) : px(v)));
  switch (shape.type) {
    case 'bbox': {
      const r = shape as BBoxShape;
      return { ...r, x: px(r.x), y: py(r.y), width: r.width * k, height: r.height * k };
    }
    case 'ellipse': {
      const e = shape as EllipseShape;
      return { ...e, cx: px(e.cx), cy: py(e.cy), rx: e.rx * k, ry: e.ry * k };
    }
    case 'polygon': {
      const p = shape as PolygonShape;
      return { ...p, rings: p.rings.map(flat) };
    }
    case 'polyline':
    case 'keypoints': {
      const l = shape as PolylineShape | KeypointsShape;
      return { ...l, points: flat(l.points) };
    }
    default:
      return null; // masks and custom shapes: no fake model output
  }
}

/**
 * Stand-in model output for the comparison demo: most labels come back slightly off with a
 * confidence, a few are missed, a few get the wrong class (with a low score).
 */
export function addPredictions(engine: Annotix, seed = 7): number {
  const r = rng(seed);
  const out: Annotation[] = [];
  engine.forEach((a, b) => {
    if (isPrediction(a)) return;
    if (r() < 0.08) return; // missed
    const size = Math.max(b.width, b.height);
    const shape = warp(a.shape, [b.x + b.width / 2, b.y + b.height / 2], 1 + (r() - 0.5) * 0.16, [
      (r() - 0.5) * 0.1 * size,
      (r() - 0.5) * 0.1 * size,
    ]);
    if (!shape) return;
    const wrong = r() < 0.06;
    const classId = wrong ? CLASSES[Math.floor(r() * CLASSES.length)]?.id : a.classId;
    const score = wrong ? 0.2 + r() * 0.4 : 0.45 + r() ** 0.5 * 0.55;
    const data: PredictionData = { prediction: true, score: Math.round(score * 100) / 100 };
    out.push({ id: `pred:${a.id}`, classId, shape, data, zIndex: a.zIndex });
  });
  engine.add(out);
  // Model output is read-only: tools and the editor skip locked labels.
  engine.setState(
    out.map((a) => a.id),
    { locked: true },
  );
  return out.length;
}

export function removePredictions(engine: Annotix): void {
  const ids: string[] = [];
  engine.forEach((a) => {
    if (isPrediction(a)) ids.push(a.id);
  });
  engine.remove(ids);
}
