import { describe, expect, it } from 'vitest';

import { bitmapToPolygons, MaskData, maskToPolygons, polygonArea } from '../src';

const set = (mask: MaskData, x: number, y: number, width: number, height: number, value = 255) =>
  mask.paintPolygon([[x, y, x + width, y, x + width, y + height, x, y + height]], value);

describe('maskToPolygons', () => {
  it('traces a rectangle as 4 corners', () => {
    const mask = new MaskData({ width: 100, height: 100 }, { tileSize: 32 });
    set(mask, 10, 20, 30, 15);
    const polys = maskToPolygons(mask, { simplify: 0 });
    expect(polys).toHaveLength(1);
    const ring = polys[0]?.[0] ?? [];
    expect(ring).toHaveLength(8);
    expect(polygonArea([ring])).toBe(30 * 15);
  });

  it('keeps holes and their owner, across tiles', () => {
    const mask = new MaskData({ width: 200, height: 200 }, { tileSize: 32 });
    set(mask, 10, 10, 100, 100);
    set(mask, 40, 40, 20, 20, 0);
    set(mask, 45, 45, 5, 5); // island inside the hole
    set(mask, 150, 150, 10, 10);
    const polys = maskToPolygons(mask, { simplify: 0 });
    expect(polys).toHaveLength(3);
    const big = polys[0] ?? [];
    expect(big).toHaveLength(2);
    expect(polygonArea(big)).toBe(100 * 100 - 20 * 20);
    expect(polys.map((polygon) => polygon.length)).toEqual([2, 1, 1]);
  });

  it('joins diagonal pixels (8-connected) and honors value / minArea', () => {
    const mask = new MaskData({ width: 10, height: 10 });
    set(mask, 1, 1, 1, 1);
    set(mask, 2, 2, 1, 1);
    set(mask, 6, 6, 2, 2, 7);
    expect(maskToPolygons(mask, { simplify: 0, value: 255 })).toHaveLength(1);
    expect(maskToPolygons(mask, { simplify: 0, value: 7 })).toHaveLength(1);
    expect(maskToPolygons(mask, { simplify: 0, minArea: 3 })).toHaveLength(1);
    expect(maskToPolygons(mask, { simplify: 0 })).toHaveLength(2);
  });

  it('simplifies staircases and respects region', () => {
    const mask = new MaskData({ width: 300, height: 300 });
    mask.paintCircle(150, 150, 100);
    const exact = maskToPolygons(mask, { simplify: 0 })[0]?.[0] ?? [];
    const simple = maskToPolygons(mask)[0]?.[0] ?? [];
    expect(simple.length).toBeLessThan(exact.length / 3);
    expect(Math.abs(polygonArea([simple]) - Math.PI * 100 * 100) / (Math.PI * 10_000)).toBeLessThan(
      0.01,
    );
    const half = maskToPolygons(mask, { region: { x: 0, y: 0, width: 150, height: 300 } });
    expect(Math.max(...(half[0]?.[0] ?? []).filter((_, i) => i % 2 === 0))).toBe(150);
  });
});

describe('bitmapToPolygons', () => {
  it('traces a raw bitmap with origin and scale', () => {
    // 4×3 bitmap, a 2×2 block at (1, 0).
    const bits = new Uint8Array([0, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0, 0]);
    const polys = bitmapToPolygons(bits, 4, 3, { simplify: 0, origin: [100, 50], scale: 10 });
    expect(polys).toHaveLength(1);
    const ring = polys[0]?.[0] ?? [];
    expect(polygonArea([ring])).toBe(20 * 20);
    expect(Math.min(...ring.filter((_, i) => i % 2 === 0))).toBe(110);
    expect(Math.min(...ring.filter((_, i) => i % 2 === 1))).toBe(50);
    expect(bitmapToPolygons(bits, 4, 3, { threshold: 1 })).toEqual([]);
    expect(bitmapToPolygons(bits, 4, 3, { minArea: 5 })).toEqual([]);
  });
});
