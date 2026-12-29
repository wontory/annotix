import { describe, expect, it } from 'vitest';

import { bboxCorners, convexHull, MaskData, maskOutlinePoints, minAreaRect } from '../src';

describe('convexHull / minAreaRect', () => {
  it('drops interior points', () => {
    expect(convexHull([0, 0, 10, 0, 5, 5, 10, 10, 0, 10]).length / 2).toBe(4);
  });

  it('recovers a rotated rectangle', () => {
    const box = { type: 'bbox', x: 100, y: 50, width: 200, height: 60, rotation: 0.4 } as const;
    const shape = minAreaRect([...bboxCorners(box), 200, 80]);
    expect(shape?.rotation).toBeCloseTo(0.4, 6);
    expect(shape?.width).toBeCloseTo(200, 6);
    expect(shape?.height).toBeCloseTo(60, 6);
    expect((shape?.x ?? 0) + (shape?.width ?? 0) / 2).toBeCloseTo(200, 6);
    expect((shape?.y ?? 0) + (shape?.height ?? 0) / 2).toBeCloseTo(80, 6);
  });

  it('gives an axis-aligned box for axis-aligned input', () => {
    const shape = minAreaRect([0, 0, 10, 0, 10, 4, 0, 4]);
    expect(shape?.rotation).toBeCloseTo(0, 9);
    expect(
      [shape?.x, shape?.y, shape?.width, shape?.height].map(
        (value) => Math.round((value ?? 0) * 1_000_000) / 1_000_000,
      ),
    ).toEqual([0, 0, 10, 4]);
  });

  it('fits a mask', () => {
    const mask = new MaskData({ width: 2000, height: 2000 }, { tileSize: 256 });
    mask.paintPolygon([
      bboxCorners({ type: 'bbox', x: 400, y: 400, width: 600, height: 150, rotation: -0.3 }),
    ]);
    const shape = minAreaRect(maskOutlinePoints(mask));
    expect(shape?.rotation).toBeCloseTo(-0.3, 1);
    expect(shape?.width).toBeGreaterThan(595);
    expect(shape?.width).toBeLessThan(610);
    expect(shape?.height).toBeGreaterThan(148);
    expect(shape?.height).toBeLessThan(158);
  });
});
