import { describe, expect, it } from 'vitest';

import { imageToScreen, screenToImage, transformFromSamples, visibleImageBounds } from '../src';

describe('transform', () => {
  const transform = { x: 120, y: -40, scale: 0.37, rotation: 0.6 };

  it('round-trips image ↔ screen', () => {
    const [sx, sy] = imageToScreen(transform, 10_000, 54_321);
    const [ix, iy] = screenToImage(transform, sx, sy);
    expect(ix).toBeCloseTo(10_000, 6);
    expect(iy).toBeCloseTo(54_321, 6);
  });

  it('computes the visible bounds without rotation', () => {
    const bounds = visibleImageBounds(
      { x: -100, y: -50, scale: 2, rotation: 0 },
      { width: 800, height: 600 },
    );
    expect(bounds).toEqual({ x: 50, y: 25, width: 400, height: 300 });
  });
});

describe('flipped transforms', () => {
  const flippedView = { x: 300, y: 200, scale: 0.5, rotation: 0.3, flipped: true };

  it('round-trips', () => {
    const [sx, sy] = imageToScreen(flippedView, 123, 456);
    const [ix, iy] = screenToImage(flippedView, sx, sy);
    expect(ix).toBeCloseTo(123, 8);
    expect(iy).toBeCloseTo(456, 8);
  });

  it('is recovered from three samples', () => {
    const distance = 1000;
    const transform = transformFromSamples(
      imageToScreen(flippedView, 0, 0),
      imageToScreen(flippedView, distance, 0),
      imageToScreen(flippedView, 0, distance),
      distance,
    );
    expect(transform.flipped).toBe(true);
    expect(transform.scale).toBeCloseTo(0.5, 8);
    expect(transform.rotation).toBeCloseTo(0.3, 8);
  });

  it('accounts for the mirror in the visible bounds', () => {
    const bounds = visibleImageBounds(
      { x: 800, y: 0, scale: 1, rotation: Math.PI, flipped: true },
      { width: 800, height: 600 },
    );
    expect(bounds.x).toBeCloseTo(0);
    expect(bounds.y).toBeCloseTo(0);
    expect(bounds.width).toBeCloseTo(800);
    expect(bounds.height).toBeCloseTo(600);
  });
});
