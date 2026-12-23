import type { Annotation, MaskShape, Size } from '@annotix/core';
import { MaskData } from '@annotix/core';

import { CLASSES } from '../model/classes';

function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

/** Random mix of every built-in shape, sized relative to the image. */
export function generateAnnotations(count: number, image: Size, seed = 1): Annotation[] {
  const r = rng(seed);
  const out: Annotation[] = [];
  const base = Math.max(image.width, image.height) / 400;
  for (let i = 0; i < count; i++) {
    const x = r() * image.width;
    const y = r() * image.height;
    const size = base * (0.3 + r() * r() * 4);
    const cls = CLASSES[Math.floor(r() * CLASSES.length)]?.id ?? 'cell';
    const kind = r();
    const id = `gen-${seed}-${i}`;
    if (kind < 0.35) {
      out.push({
        id,
        classId: cls,
        shape: { type: 'bbox', x, y, width: size, height: size * (0.5 + r()) },
      });
    } else if (kind < 0.55) {
      out.push({
        id,
        classId: cls,
        shape: {
          type: 'ellipse',
          cx: x,
          cy: y,
          rx: size / 2,
          ry: (size / 2) * (0.5 + r() * 0.5),
          rotation: r() * Math.PI,
        },
      });
    } else if (kind < 0.85) {
      const n = 8 + Math.floor(r() * 24);
      const ring: number[] = [];
      for (let k = 0; k < n; k++) {
        const t = (k / n) * Math.PI * 2;
        const rad = (size / 2) * (0.6 + r() * 0.5);
        ring.push(x + Math.cos(t) * rad, y + Math.sin(t) * rad);
      }
      out.push({ id, classId: cls, shape: { type: 'polygon', rings: [ring] } });
    } else if (kind < 0.95) {
      const points: number[] = [x, y];
      for (let k = 1; k < 6; k++) points.push(x + k * size * 0.4, y + (r() - 0.5) * size);
      out.push({ id, classId: 'vessel', shape: { type: 'polyline', points } });
    } else {
      const s = size * 0.6;
      out.push({
        id,
        classId: cls,
        shape: {
          type: 'keypoints',
          points: [x, y - s, x - s, y, x + s, y, x - s * 0.6, y + s, x + s * 0.6, y + s],
          visibility: [2, 2, 2, r() > 0.5 ? 1 : 2, 2],
          edges: [
            [0, 1],
            [0, 2],
            [1, 3],
            [2, 4],
          ],
        },
      });
    }
  }
  return out;
}

/** Masks are owned by the app; annotix only renders them. One per class here. */
/**
 * Instance masks: one MaskData per object, each shown through a `{ type: 'mask' }` annotation
 * so it can be selected, hovered, decorated and deleted like any other shape.
 */
export interface MaskStore {
  /** maskId → pixels. */
  masks: Map<string, MaskData>;
  /** The mask annotations to load with the rest. */
  annotations: Annotation<MaskShape>[];
}

export function createMasks(image: Size, seed = 3): MaskStore {
  const r = rng(seed);
  const masks = new Map<string, MaskData>();
  const annotations: Annotation<MaskShape>[] = [];
  const base = Math.min(image.width, image.height) / 200;
  for (let i = 0; i < 10; i++) {
    const cx = r() * image.width;
    const cy = r() * image.height;
    const ring: number[] = [];
    const n = 40;
    for (let k = 0; k < n; k++) {
      const t = (k / n) * Math.PI * 2;
      const rad = base * (0.6 + 0.4 * Math.sin(t * 3 + i) + r() * 0.2);
      ring.push(cx + Math.cos(t) * rad, cy + Math.sin(t) * rad);
    }
    const mask = new MaskData(image);
    mask.paintPolygon([ring]);
    const maskId = `mask-tumor-${i}`;
    masks.set(maskId, mask);
    annotations.push({ id: maskId, classId: 'tumor', shape: { type: 'mask', maskId } });
  }
  return { masks, annotations };
}
