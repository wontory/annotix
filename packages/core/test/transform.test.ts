import { describe, expect, it } from 'vitest';

import { imageToScreen, screenToImage, visibleImageBounds } from '../src';

describe('transform', () => {
  const transform = { x: 120, y: -40, scale: 0.37, rotation: 0.6 };
  it('round-trips image ↔ screen', () => {
    const [sx, sy] = imageToScreen(transform, 10_000, 54_321);
    const [ix, iy] = screenToImage(transform, sx, sy);
    expect(ix).toBeCloseTo(10_000, 6);
    expect(iy).toBeCloseTo(54_321, 6);
  });
  it('visible bounds without rotation', () => {
    const bounds = visibleImageBounds(
      { x: -100, y: -50, scale: 2, rotation: 0 },
      { width: 800, height: 600 },
    );
    expect(bounds).toEqual({ x: 50, y: 25, width: 400, height: 300 });
  });
});
