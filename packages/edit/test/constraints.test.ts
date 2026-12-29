import type { Annotation } from '@annotix/core';
import { describe, expect, it } from 'vitest';

import { keepInside } from '../src';

const area = { x: 0, y: 0, width: 100, height: 100 };
const box = (x: number, y: number, width = 10, height = 10, rotation?: number): Annotation => ({
  id: 'a',
  shape: { type: 'bbox', x, y, width: width, height: height, rotation },
});

describe('keepInside', () => {
  const constrain = keepInside(area);
  it('slides moves along the edge', () => {
    expect(constrain(box(95, -5), box(50, 50), { action: 'move' })?.shape).toMatchObject({
      x: 90,
      y: 0,
    });
  });
  it('clamps handle drags; rotated shapes stop', () => {
    expect(constrain(box(80, 80, 40, 10), box(80, 80), { action: 'handle' })?.shape).toMatchObject({
      width: 20,
    });
    const previous = box(10, 10, 10, 10, 0.3);
    expect(constrain(box(-10, 10, 30, 10, 0.3), previous, { action: 'handle' })).toBe(previous);
  });
  it('lets shapes already outside come back but not go further', () => {
    const previous = box(-20, 0);
    expect(constrain(box(-10, 0), previous, { action: 'move' })?.shape).toMatchObject({ x: -10 });
    expect(constrain(box(-30, 0), previous, { action: 'move' })).toBe(previous);
  });
  it('accepts a getter', () => {
    expect(keepInside(() => area)(box(1, 1), box(1, 1), { action: 'move' })?.shape).toMatchObject({
      x: 1,
    });
  });
});
