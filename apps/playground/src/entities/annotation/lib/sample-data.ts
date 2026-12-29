import { MaskData } from '@annotix/core';
import type { Annotation, MaskShape, Size } from '@annotix/core';

import { CLASSES } from '../model/classes';

function rng(seed: number) {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

/** Random mix of every built-in shape, sized relative to the image. */
export function generateAnnotations(count: number, image: Size, seed = 1): Annotation[] {
  const random = rng(seed);
  const out: Annotation[] = [];
  const base = Math.max(image.width, image.height) / 400;
  for (let i = 0; i < count; i++) {
    const x = random() * image.width;
    const y = random() * image.height;
    const size = base * (0.3 + random() * random() * 4);
    const cls = CLASSES[Math.floor(random() * CLASSES.length)]?.id ?? 'cell';
    const kind = random();
    const id = `gen-${seed}-${i}`;
    if (kind < 0.35) {
      out.push({
        id,
        classId: cls,
        shape: { type: 'bbox', x, y, width: size, height: size * (0.5 + random()) },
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
          ry: (size / 2) * (0.5 + random() * 0.5),
          rotation: random() * Math.PI,
        },
      });
    } else if (kind < 0.85) {
      const corners = 8 + Math.floor(random() * 24);
      const ring: number[] = [];
      for (let k = 0; k < corners; k++) {
        const angle = (k / corners) * Math.PI * 2;
        const rad = (size / 2) * (0.6 + random() * 0.5);
        ring.push(x + Math.cos(angle) * rad, y + Math.sin(angle) * rad);
      }
      out.push({ id, classId: cls, shape: { type: 'polygon', rings: [ring] } });
    } else if (kind < 0.95) {
      const points: number[] = [x, y];
      for (let k = 1; k < 6; k++) points.push(x + k * size * 0.4, y + (random() - 0.5) * size);
      out.push({ id, classId: 'vessel', shape: { type: 'polyline', points } });
    } else {
      const half = size * 0.6;
      out.push({
        id,
        classId: cls,
        shape: {
          type: 'keypoints',
          points: [
            x,
            y - half,
            x - half,
            y,
            x + half,
            y,
            x - half * 0.6,
            y + half,
            x + half * 0.6,
            y + half,
          ],
          visibility: [2, 2, 2, random() > 0.5 ? 1 : 2, 2],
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

/**
 * Instance masks: one MaskData per object, each shown through a `{ type: 'mask' }` annotation
 * so it can be selected, hovered, decorated and deleted like any other shape. The app owns the
 * masks; Annotix only renders them.
 */
export interface MaskStore {
  /** maskId → pixels. */
  masks: Map<string, MaskData>;
  /** The mask annotations to load with the rest. */
  annotations: Annotation<MaskShape>[];
}

export function createMasks(image: Size, seed = 3): MaskStore {
  const random = rng(seed);
  const masks = new Map<string, MaskData>();
  const annotations: Annotation<MaskShape>[] = [];
  const base = Math.min(image.width, image.height) / 200;
  for (let i = 0; i < 10; i++) {
    const cx = random() * image.width;
    const cy = random() * image.height;
    const ring: number[] = [];
    const corners = 40;
    for (let k = 0; k < corners; k++) {
      const angle = (k / corners) * Math.PI * 2;
      const rad = base * (0.6 + 0.4 * Math.sin(angle * 3 + i) + random() * 0.2);
      ring.push(cx + Math.cos(angle) * rad, cy + Math.sin(angle) * rad);
    }
    const mask = new MaskData(image);
    mask.paintPolygon([ring]);
    const maskId = `mask-tumor-${i}`;
    masks.set(maskId, mask);
    annotations.push({ id: maskId, classId: 'tumor', shape: { type: 'mask', maskId } });
  }
  return { masks, annotations };
}
