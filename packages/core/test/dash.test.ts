import { describe, expect, it } from 'vitest';
import { dashLine } from '../src';

const length = (d: number[]) => {
  let l = 0;
  for (let i = 2; i < d.length; i += 2)
    l += Math.hypot(
      (d[i] as number) - (d[i - 2] as number),
      (d[i + 1] as number) - (d[i - 1] as number),
    );
  return l;
};

describe('dashLine', () => {
  it('cuts a straight line into on/off pieces', () => {
    const d = dashLine([0, 0, 100, 0], false, 10, 5);
    expect(d.length).toBe(7); // 0-10, 15-25, ..., 90-100
    expect(d[0]).toEqual([0, 0, 10, 0]);
    expect(d[1]).toEqual([15, 0, 25, 0]);
    expect(d[6]).toEqual([90, 0, 100, 0]);
  });

  it('carries the pattern around corners and closes rings', () => {
    // 40 x 40 square, perimeter 160; dashes of 30 with gaps of 10 tile it exactly.
    const d = dashLine([0, 0, 40, 0, 40, 40, 0, 40], true, 30, 10);
    expect(d.length).toBe(4);
    expect(d[0]).toEqual([0, 0, 30, 0]);
    // The second dash starts right at the first corner, on the next side.
    expect(d[1]).toEqual([40, 0, 40, 30]);
    for (const piece of d) expect(length(piece)).toBeCloseTo(30);
    const drawn = d.reduce((s, p) => s + length(p), 0);
    expect(drawn).toBeCloseTo(120);
  });

  it('bends a dash through a corner', () => {
    const d = dashLine([0, 0, 5, 0, 5, 20], false, 10, 100);
    expect(d).toEqual([[0, 0, 5, 0, 5, 5]]);
  });

  it('returns the whole path when there would be too many dashes or no gaps', () => {
    expect(dashLine([0, 0, 1000, 0], false, 1, 1, 10)).toEqual([[0, 0, 1000, 0]]);
    expect(dashLine([0, 0, 10, 0, 10, 10], true, 5, 0)).toEqual([[0, 0, 10, 0, 10, 10, 0, 0]]);
    expect(dashLine([0, 0], false, 5, 5)).toEqual([]);
  });
});
