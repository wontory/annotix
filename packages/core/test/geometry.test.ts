import { describe, expect, it } from 'vitest';

import { ellipseBounds, hitBBox, hitPolygon, simplifyFlat } from '../src';

describe('geometry', () => {
  it('hits rotated boxes', () => {
    const box = {
      type: 'bbox' as const,
      x: 0,
      y: 0,
      width: 100,
      height: 10,
      rotation: Math.PI / 2,
    };
    expect(hitBBox(box, 50, 40, 0)).toBe(true);
    expect(hitBBox(box, 95, 5, 0)).toBe(false);
  });

  it('excludes polygon holes', () => {
    const polygon = {
      type: 'polygon' as const,
      rings: [
        [0, 0, 10, 0, 10, 10, 0, 10],
        [4, 4, 6, 4, 6, 6, 4, 6],
      ],
    };
    expect(hitPolygon(polygon, 2, 2, 0)).toBe(true);
    expect(hitPolygon(polygon, 5, 5, 0)).toBe(false);
  });

  it('computes the bounds of a rotated ellipse', () => {
    const bounds = ellipseBounds({
      type: 'ellipse',
      cx: 0,
      cy: 0,
      rx: 10,
      ry: 2,
      rotation: Math.PI / 2,
    });
    expect(bounds.width).toBeCloseTo(4);
    expect(bounds.height).toBeCloseTo(20);
  });

  it('simplifies collinear points', () => {
    expect(simplifyFlat([0, 0, 1, 0, 2, 0, 3, 0], 0.1)).toEqual([0, 0, 3, 0]);
  });
});
