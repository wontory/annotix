import { describe, expect, it } from 'vitest';

import { polygonArea, shapeArea, shapeLength, shapeToRings } from '../src';

describe('shape measures', () => {
  it('converts shapes to rings and measures them', () => {
    const box = { type: 'bbox', x: 0, y: 0, width: 10, height: 20 } as const;
    expect(shapeToRings(box)).toEqual([[0, 0, 10, 0, 10, 20, 0, 20]]);
    expect(shapeArea(box)).toBe(200);
    expect(shapeLength(box)).toBe(60);
    const element = { type: 'ellipse', cx: 0, cy: 0, rx: 100, ry: 50 } as const;
    const rings = shapeToRings(element) ?? [];
    expect(polygonArea(rings)).toBeGreaterThan(shapeArea(element) * 0.99);
    expect(shapeLength(element)).toBeCloseTo(484.42, 1);
    expect(shapeLength({ type: 'polyline', points: [0, 0, 3, 4, 3, 10] })).toBe(11);
    expect(shapeToRings({ type: 'polyline', points: [0, 0, 1, 1] })).toBeUndefined();
    expect(shapeArea({ type: 'custom-thing' })).toBe(0);
  });
});
