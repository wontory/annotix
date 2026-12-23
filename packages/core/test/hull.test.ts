import { describe, expect, it } from 'vitest';
import { bboxCorners, convexHull, MaskData, maskOutlinePoints, minAreaRect } from '../src';

describe('convexHull / minAreaRect', () => {
  it('drops interior points', () => {
    expect(convexHull([0, 0, 10, 0, 5, 5, 10, 10, 0, 10]).length / 2).toBe(4);
  });

  it('recovers a rotated rectangle', () => {
    const box = { type: 'bbox', x: 100, y: 50, width: 200, height: 60, rotation: 0.4 } as const;
    const r = minAreaRect([...bboxCorners(box), 200, 80]);
    expect(r?.rotation).toBeCloseTo(0.4, 6);
    expect(r?.width).toBeCloseTo(200, 6);
    expect(r?.height).toBeCloseTo(60, 6);
    expect((r?.x ?? 0) + (r?.width ?? 0) / 2).toBeCloseTo(200, 6);
    expect((r?.y ?? 0) + (r?.height ?? 0) / 2).toBeCloseTo(80, 6);
  });

  it('gives an axis-aligned box for axis-aligned input', () => {
    const r = minAreaRect([0, 0, 10, 0, 10, 4, 0, 4]);
    expect(r?.rotation).toBeCloseTo(0, 9);
    expect([r?.x, r?.y, r?.width, r?.height].map((v) => Math.round((v ?? 0) * 1e6) / 1e6)).toEqual([
      0, 0, 10, 4,
    ]);
  });

  it('fits a mask', () => {
    const m = new MaskData({ width: 2000, height: 2000 }, { tileSize: 256 });
    m.paintPolygon([
      bboxCorners({ type: 'bbox', x: 400, y: 400, width: 600, height: 150, rotation: -0.3 }),
    ]);
    const r = minAreaRect(maskOutlinePoints(m));
    expect(r?.rotation).toBeCloseTo(-0.3, 1);
    expect(r?.width).toBeGreaterThan(595);
    expect(r?.width).toBeLessThan(610);
    expect(r?.height).toBeGreaterThan(148);
    expect(r?.height).toBeLessThan(158);
  });
});
