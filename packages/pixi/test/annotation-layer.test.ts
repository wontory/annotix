// @vitest-environment jsdom
import type { Annotation } from '@annotix/core';
import { describe, expect, it } from 'vitest';

import { AnnotationLayer } from '../src/annotation-layer';
import { builtinShapes } from '../src/shapes';
import { defaultStyle } from '../src/style';

const box = (id: string, x: number): Annotation => ({
  id,
  shape: { type: 'bbox', x, y: 0, width: 8, height: 8 },
});

const view = { scale: 1, bounds: { x: 0, y: 0, width: 1000, height: 100 } };

/** Runs frames until the layer asks for no more. Returns how many chunks were rebuilt. */
function settle(layer: AnnotationLayer): number {
  let rebuilt = 0;
  for (let i = 0; i < 100; i++) {
    const more = layer.frame(view);
    rebuilt += layer.stats.rebuiltChunks;
    if (!more) return rebuilt;
  }
  throw new Error('The layer never settled.');
}

describe('AnnotationLayer', () => {
  it('finishes the rebuild of an edited chunk that takes more than one frame', () => {
    // A box costs 4, so a chunk of 100 of them needs several frames of this budget.
    const layer = new AnnotationLayer(new Map(Object.entries(builtinShapes)), defaultStyle, {
      chunkSize: 1024,
      rebuildBudget: 40,
      activeMs: 0,
      settleMs: 0,
    });
    layer.setAll(Array.from({ length: 100 }, (_, i) => box(`a${i}`, i * 9)));
    expect(settle(layer)).toBe(1);

    layer.add(box('new', 950));
    expect(settle(layer)).toBe(1);
  });
});
