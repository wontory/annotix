import { describe, expect, it } from 'vitest';

import { imageFilterMatrix, isIdentityFilter } from '../src';

const apply = (matrix: number[], rgb: [number, number, number]) => {
  const at = (i: number) => matrix[i] ?? 0;
  return [0, 1, 2].map(
    (row) =>
      at(row * 5) * rgb[0] + at(row * 5 + 1) * rgb[1] + at(row * 5 + 2) * rgb[2] + at(row * 5 + 4),
  );
};

describe('image filter', () => {
  it('recognizes the identity and applies simple filters', () => {
    expect(isIdentityFilter({})).toBe(true);
    expect(isIdentityFilter({ brightness: 1, contrast: 1, channels: {} })).toBe(true);
    expect(isIdentityFilter({ gamma: 2 })).toBe(false);
    expect(apply(imageFilterMatrix({ brightness: 2 }), [0.2, 0.3, 0.4])).toEqual([0.4, 0.6, 0.8]);
    const color = apply(imageFilterMatrix({ contrast: 2 }), [0.5, 0.75, 0.25]);
    expect(color[0]).toBeCloseTo(0.5);
    expect(color[1]).toBeCloseTo(1);
    expect(color[2]).toBeCloseTo(0);
    expect(apply(imageFilterMatrix({ invert: true }), [0.2, 0.5, 1])).toEqual([0.8, 0.5, 0]);
    const gray = apply(imageFilterMatrix({ saturation: 0 }), [1, 0, 0]);
    expect(gray[0]).toBeCloseTo(gray[1] ?? 0);
    expect(apply(imageFilterMatrix({ channels: { g: false } }), [0.3, 0.6, 0.9])).toEqual([
      0.3, 0, 0.9,
    ]);
  });
});
