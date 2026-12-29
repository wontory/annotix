import type { Annotation, Size } from '@annotix/core';

/** A whole-slide image, the size the engine is built for. */
export const IMAGE: Size = { width: 200_000, height: 200_000 };

/** Seeded generator, so every run measures the same shapes. */
export function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

/** A wobbly closed outline around a center, like a hand-drawn cell. */
export function blob(
  cx: number,
  cy: number,
  radius: number,
  points: number,
  random: () => number,
): number[] {
  const ring: number[] = [];
  for (let i = 0; i < points; i++) {
    const angle = (i / points) * Math.PI * 2;
    const distance = radius * (0.8 + random() * 0.4);
    ring.push(cx + Math.cos(angle) * distance, cy + Math.sin(angle) * distance);
  }
  return ring;
}

/** Boxes, ellipses, polygons, polylines and keypoints spread evenly over the image. */
export function makeAnnotations(count: number, seed = 1): Annotation[] {
  const next = random(seed);
  const out: Annotation[] = [];
  for (let i = 0; i < count; i++) {
    const x = next() * IMAGE.width;
    const y = next() * IMAGE.height;
    const size = 100 + next() * next() * 1900;
    const kind = next();
    const base = { id: `a${i}`, classId: `c${i % 4}` };
    if (kind < 0.35) {
      out.push({ ...base, shape: { type: 'bbox', x, y, width: size, height: size * 0.8 } });
    } else if (kind < 0.55) {
      const shape = {
        type: 'ellipse' as const,
        cx: x,
        cy: y,
        rx: size / 2,
        ry: size / 3,
        rotation: next() * Math.PI,
      };
      out.push({ ...base, shape });
    } else if (kind < 0.85) {
      const ring = blob(x, y, size / 2, 8 + Math.floor(next() * 24), next);
      out.push({ ...base, shape: { type: 'polygon', rings: [ring] } });
    } else if (kind < 0.95) {
      const points = [x, y];
      for (let k = 1; k < 6; k++) points.push(x + k * size * 0.4, y + (next() - 0.5) * size);
      out.push({ ...base, shape: { type: 'polyline', points } });
    } else {
      const half = size / 2;
      out.push({
        ...base,
        shape: {
          type: 'keypoints',
          points: [x, y - half, x - half, y, x + half, y],
          visibility: [2, 2, 1],
          edges: [
            [0, 1],
            [0, 2],
          ],
        },
      });
    }
  }
  return out;
}
