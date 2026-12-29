// @vitest-environment jsdom
import type { Annotation, Point } from '@annotix/core';
import type { Annotix } from '@annotix/pixi';
import { Container } from 'pixi.js';
import { describe, expect, it } from 'vitest';

import { createEditor } from '../src';

type Listener = (event: unknown) => void;

const box: Annotation = {
  id: 'a',
  shape: { type: 'bbox', x: 0, y: 0, width: 100, height: 100 },
};

interface FakeControls {
  emit(type: string, event: unknown): void;
  move(screen: Point): void;
  remove(id: string): void;
}

/** Stands in for the engine: jsdom has no WebGL. Only has what the editor calls. */
function fakeEngine(): Annotix & FakeControls {
  const listeners = new Map<string, Set<Listener>>();
  const annotations = new Map([[box.id, box]]);
  return Object.assign(Object.create(null), {
    layers: { screen: new Container() },
    viewport: {
      mountElement: document.createElement('div'),
      getSize: () => ({ width: 200, height: 200 }),
    },
    pixelSize: 1,
    get: (id: string) => annotations.get(id),
    getState: () => ({}),
    imageToScreen: (point: Point) => point,
    requestRender: () => {},
    on(type: string, listener: Listener) {
      const set = listeners.get(type) ?? new Set();
      listeners.set(type, set.add(listener));
      return () => set.delete(listener);
    },
    emit(type: string, event: unknown) {
      for (const listener of listeners.get(type) ?? []) listener(event);
    },
    move(screen: Point) {
      this.emit('pointermove', { original: { buttons: 0 }, screen, stopPropagation: () => {} });
    },
    remove(id: string) {
      annotations.delete(id);
      this.emit('change', { type: 'remove', ids: [id] });
    },
  });
}

/** An editor with the pointer over the bottom-right resize handle. */
function hovering() {
  const engine = fakeEngine();
  const editor = createEditor(engine);
  editor.attach('a');
  engine.move([100, 100]);
  const { style } = engine.viewport.mountElement;
  expect(style.cursor).toBe('nwse-resize');
  return { engine, editor, style };
}

describe('Editor', () => {
  it('resets the cursor when the pointer leaves a handle', () => {
    const { engine, style } = hovering();
    engine.move([50, 50]);
    expect(style.cursor).toBe('');
  });

  it('resets the cursor when the handles go away under the pointer', () => {
    const detached = hovering();
    detached.editor.attach(undefined);
    expect(detached.style.cursor).toBe('');

    const disabled = hovering();
    disabled.editor.setEnabled(false);
    expect(disabled.style.cursor).toBe('');

    const removed = hovering();
    removed.engine.remove('a');
    expect(removed.style.cursor).toBe('');

    const destroyed = hovering();
    destroyed.editor.destroy();
    expect(destroyed.style.cursor).toBe('');
  });

  it('leaves a cursor set by others alone', () => {
    const { engine, editor, style } = hovering();
    engine.move([50, 50]);
    style.cursor = 'crosshair';
    editor.attach(undefined);
    expect(style.cursor).toBe('crosshair');
  });
});
