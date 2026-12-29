import { describe, expect, it } from 'vitest';

import {
  clipShapeToRect,
  isShapeType,
  polygonArea,
  shapeBounds,
  shapeInsideRect,
  translateShape,
} from '../src';

const RECT = { x: 0, y: 0, width: 100, height: 100 };

describe('shape ops', () => {
  it('computes bounds and moves shapes', () => {
    expect(shapeBounds({ type: 'ellipse', cx: 10, cy: 20, rx: 5, ry: 3 })).toEqual({
      x: 5,
      y: 17,
      width: 10,
      height: 6,
    });
    expect(translateShape({ type: 'polyline', points: [0, 0, 1, 1] }, 2, 3)).toEqual({
      type: 'polyline',
      points: [2, 3, 3, 4],
    });
    expect(translateShape({ type: 'mask', maskId: 'm' }, 2, 3)).toEqual({
      type: 'mask',
      maskId: 'm',
      offset: [2, 3],
    });
    expect(shapeBounds({ type: 'mask', maskId: 'm' })).toBeUndefined();
  });

  it('clips boxes, rotated shapes and polygons', () => {
    const inside = { type: 'bbox', x: 1, y: 1, width: 5, height: 5 } as const;
    expect(clipShapeToRect(inside, RECT)[0]).toBe(inside);
    expect(clipShapeToRect({ type: 'bbox', x: 90, y: -10, width: 20, height: 20 }, RECT)).toEqual([
      { type: 'bbox', x: 90, y: 0, width: 10, height: 10 },
    ]);
    expect(clipShapeToRect({ type: 'bbox', x: 200, y: 0, width: 5, height: 5 }, RECT)).toEqual([]);
    const circle = clipShapeToRect({ type: 'ellipse', cx: 0, cy: 50, rx: 20, ry: 20 }, RECT);
    expect(circle).toHaveLength(1);
    const [half] = circle;
    if (!half || !isShapeType(half, 'polygon')) throw new Error('Expected a polygon.');
    const area = polygonArea(half.rings);
    expect(area).toBeGreaterThan(Math.PI * 400 * 0.48);
    expect(area).toBeLessThan(Math.PI * 400 * 0.52);
    expect(shapeInsideRect(half, RECT)).toBe(true);
  });

  it('splits polylines and hides keypoints outside', () => {
    const pieces = clipShapeToRect(
      { type: 'polyline', points: [50, 50, 150, 50, 150, 60, 50, 60] },
      RECT,
    );
    expect(pieces.map((shape) => isShapeType(shape, 'polyline') && shape.points)).toEqual([
      [50, 50, 100, 50],
      [100, 60, 50, 60],
    ]);
    expect(clipShapeToRect({ type: 'keypoints', points: [10, 10, 120, 50] }, RECT)).toEqual([
      { type: 'keypoints', points: [10, 10, 100, 50], visibility: [2, 0] },
    ]);
  });
});
