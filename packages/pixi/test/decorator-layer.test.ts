// @vitest-environment jsdom
import type { Annotation, Rect, Size, ViewTransform } from '@annotix/core';
import { describe, expect, it } from 'vitest';

import { AnnotationLayer } from '../src/annotation-layer';
import { DecoratorLayer } from '../src/decorator-layer';
import { builtinShapes } from '../src/shapes';
import { defaultStyle } from '../src/style';

const box = (id: string, x: number): Annotation => ({
  id,
  shape: { type: 'bbox', x, y: 0, width: 8, height: 8 },
});

const transform: ViewTransform = { x: 0, y: 0, scale: 1, rotation: 0 };

function setup(): DecoratorLayer {
  const layer = new AnnotationLayer(new Map(Object.entries(builtinShapes)), defaultStyle, {
    chunkSize: 1024,
    rebuildBudget: 1000,
    activeMs: 0,
  });
  layer.setAll([box('near', 10), box('far', 300)]);
  const decorators = new DecoratorLayer(layer);
  decorators.add('label', { kind: 'html', create: () => document.createElement('span') });
  return decorators;
}

/** Runs frames until the layer asks for no more, as the engine does. */
async function settle(decorators: DecoratorLayer, size: Size): Promise<void> {
  const visible: Rect = { x: 0, y: 0, ...size };
  while (decorators.frame(transform, visible, size))
    await new Promise((resolve) => setTimeout(resolve, 10));
}

describe('DecoratorLayer', () => {
  it('decorates what a resize uncovers', async () => {
    const decorators = setup();
    await settle(decorators, { width: 100, height: 100 });
    expect(decorators.getView('label', 'near')).toBeDefined();
    expect(decorators.getView('label', 'far')).toBeUndefined();

    await settle(decorators, { width: 400, height: 100 });
    expect(decorators.getView('label', 'far')).toBeDefined();
  });
});
