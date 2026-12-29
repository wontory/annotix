import { describe, expect, it } from 'vitest';

import { dashLine } from '../src';

const length = (points: number[]) => {
  let total = 0;
  for (let i = 2; i < points.length; i += 2)
    total += Math.hypot(
      (points[i] ?? 0) - (points[i - 2] ?? 0),
      (points[i + 1] ?? 0) - (points[i - 1] ?? 0),
    );
  return total;
};

describe('dashLine', () => {
  it('cuts a straight line into on/off pieces', () => {
    const dashes = dashLine([0, 0, 100, 0], false, 10, 5);
    expect(dashes).toHaveLength(7); // 0-10, 15-25, ..., 90-100
    expect(dashes[0]).toEqual([0, 0, 10, 0]);
    expect(dashes[1]).toEqual([15, 0, 25, 0]);
    expect(dashes[6]).toEqual([90, 0, 100, 0]);
  });

  it('carries the pattern around corners and closes rings', () => {
    // 40 x 40 square, perimeter 160; dashes of 30 with gaps of 10 tile it exactly.
    const dashes = dashLine([0, 0, 40, 0, 40, 40, 0, 40], true, 30, 10);
    expect(dashes).toHaveLength(4);
    expect(dashes[0]).toEqual([0, 0, 30, 0]);
    // The second dash starts right at the first corner, on the next side.
    expect(dashes[1]).toEqual([40, 0, 40, 30]);
    for (const piece of dashes) expect(length(piece)).toBeCloseTo(30);
    const drawn = dashes.reduce((sum, dash) => sum + length(dash), 0);
    expect(drawn).toBeCloseTo(120);
  });

  it('bends a dash through a corner', () => {
    const dashes = dashLine([0, 0, 5, 0, 5, 20], false, 10, 100);
    expect(dashes).toEqual([[0, 0, 5, 0, 5, 5]]);
  });

  it('returns the whole path when there would be too many dashes or no gaps', () => {
    expect(dashLine([0, 0, 1000, 0], false, 1, 1, 10)).toEqual([[0, 0, 1000, 0]]);
    expect(dashLine([0, 0, 10, 0, 10, 10], true, 5, 0)).toEqual([[0, 0, 10, 0, 10, 10, 0, 0]]);
    expect(dashLine([0, 0], false, 5, 5)).toEqual([]);
  });
});
