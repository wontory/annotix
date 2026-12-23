import type { Annotation } from '@annotix/core';
import { describe, expect, it } from 'vitest';

import { keepInside } from '../src';

const R = { x: 0, y: 0, width: 100, height: 100 };
const box = (x: number, y: number, w = 10, h = 10, rotation?: number): Annotation => ({
  id: 'a',
  shape: { type: 'bbox', x, y, width: w, height: h, rotation },
});

describe('keepInside', () => {
  const c = keepInside(R);
  it('slides moves along the edge', () => {
    expect(c(box(95, -5), box(50, 50), { action: 'move' })?.shape).toMatchObject({ x: 90, y: 0 });
  });
  it('clamps handle drags; rotated shapes stop', () => {
    expect(c(box(80, 80, 40, 10), box(80, 80), { action: 'handle' })?.shape).toMatchObject({
      width: 20,
    });
    const prev = box(10, 10, 10, 10, 0.3);
    expect(c(box(-10, 10, 30, 10, 0.3), prev, { action: 'handle' })).toBe(prev);
  });
  it('lets shapes already outside come back but not go further', () => {
    const prev = box(-20, 0);
    expect(c(box(-10, 0), prev, { action: 'move' })?.shape).toMatchObject({ x: -10 });
    expect(c(box(-30, 0), prev, { action: 'move' })).toBe(prev);
  });
  it('accepts a getter', () => {
    expect(keepInside(() => R)(box(1, 1), box(1, 1), { action: 'move' })?.shape).toMatchObject({
      x: 1,
    });
  });
});
