import { describe, expect, it } from 'vitest';
import {
  imageFilterMatrix,
  isIdentityFilter,
  polygonArea,
  polygonDifference,
  polygonIntersection,
  polygonUnion,
  shapeArea,
  shapeLength,
  shapeToRings,
} from '../src';

const apply = (m: number[], rgb: [number, number, number]) => {
  const at = (i: number) => m[i] ?? 0;
  return [0, 1, 2].map(
    (r) => at(r * 5) * rgb[0] + at(r * 5 + 1) * rgb[1] + at(r * 5 + 2) * rgb[2] + at(r * 5 + 4),
  );
};

describe('image filter', () => {
  it('identity and simple ops', () => {
    expect(isIdentityFilter({})).toBe(true);
    expect(isIdentityFilter({ brightness: 1, contrast: 1, channels: {} })).toBe(true);
    expect(isIdentityFilter({ gamma: 2 })).toBe(false);
    expect(apply(imageFilterMatrix({ brightness: 2 }), [0.2, 0.3, 0.4])).toEqual([0.4, 0.6, 0.8]);
    const c = apply(imageFilterMatrix({ contrast: 2 }), [0.5, 0.75, 0.25]);
    expect(c[0]).toBeCloseTo(0.5);
    expect(c[1]).toBeCloseTo(1);
    expect(c[2]).toBeCloseTo(0);
    expect(apply(imageFilterMatrix({ invert: true }), [0.2, 0.5, 1])).toEqual([0.8, 0.5, 0]);
    const grey = apply(imageFilterMatrix({ saturation: 0 }), [1, 0, 0]);
    expect(grey[0]).toBeCloseTo(grey[1] as number);
    expect(apply(imageFilterMatrix({ channels: { g: false } }), [0.3, 0.6, 0.9])).toEqual([
      0.3, 0, 0.9,
    ]);
  });
});

describe('polygon boolean ops', () => {
  const sq = (x: number, y: number, s: number) => [[x, y, x + s, y, x + s, y + s, x, y + s]];
  it('union, difference, intersection', () => {
    const u = polygonUnion(sq(0, 0, 10), sq(5, 0, 10));
    expect(u).toHaveLength(1);
    expect(polygonArea(u[0] as number[][])).toBeCloseTo(150);
    const d = polygonDifference(sq(0, 0, 10), sq(2, 2, 4));
    expect(d[0]).toHaveLength(2); // outer + hole
    expect(polygonArea(d[0] as number[][])).toBeCloseTo(84);
    const i = polygonIntersection(sq(0, 0, 10), sq(5, 5, 10));
    expect(polygonArea(i[0] as number[][])).toBeCloseTo(25);
    expect(polygonUnion(sq(0, 0, 1), sq(5, 5, 1))).toHaveLength(2);
  });
});

describe('shape measures', () => {
  it('converts shapes to rings and measures them', () => {
    const box = { type: 'bbox', x: 0, y: 0, width: 10, height: 20 } as const;
    expect(shapeToRings(box)).toEqual([[0, 0, 10, 0, 10, 20, 0, 20]]);
    expect(shapeArea(box)).toBe(200);
    expect(shapeLength(box)).toBe(60);
    const el = { type: 'ellipse', cx: 0, cy: 0, rx: 100, ry: 50 } as const;
    const rings = shapeToRings(el) as number[][];
    expect(polygonArea(rings)).toBeGreaterThan(shapeArea(el) * 0.99);
    expect(shapeLength(el)).toBeCloseTo(484.42, 1);
    expect(shapeLength({ type: 'polyline', points: [0, 0, 3, 4, 3, 10] })).toBe(11);
    expect(shapeToRings({ type: 'polyline', points: [0, 0, 1, 1] })).toBeNull();
    expect(shapeArea({ type: 'custom-thing' })).toBe(0);
  });
});
