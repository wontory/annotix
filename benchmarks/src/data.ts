import type { Annotation, Size } from '@annotix/core';

/** A whole-slide image, the size the engine is built for. */
export const IMAGE: Size = { width: 200_000, height: 200_000 };

/** Random numbers from 0 up to 1 (mulberry32); the same seed gives the same sequence. */
export function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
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
  const random = createRandom(seed);
  const out: Annotation[] = [];
  for (let i = 0; i < count; i++) {
    const x = random() * IMAGE.width;
    const y = random() * IMAGE.height;
    const size = 100 + random() * random() * 1900;
    const kind = random();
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
        rotation: random() * Math.PI,
      };
      out.push({ ...base, shape });
    } else if (kind < 0.85) {
      const ring = blob(x, y, size / 2, 8 + Math.floor(random() * 24), random);
      out.push({ ...base, shape: { type: 'polygon', rings: [ring] } });
    } else if (kind < 0.95) {
      const points = [x, y];
      for (let k = 1; k < 6; k++) points.push(x + k * size * 0.4, y + (random() - 0.5) * size);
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
