// @vitest-environment jsdom
import OpenSeadragon from 'openseadragon';
import { describe, expect, it, vi } from 'vitest';

import { createOsdViewport } from '../src';

type Handler = (event: unknown) => void;

/** The event methods of an OpenSeadragon object. */
function events() {
  const handlers = new Map<string, Set<Handler>>();
  const addHandler = (name: string, handler: Handler) => {
    handlers.set(name, (handlers.get(name) ?? new Set()).add(handler));
  };
  const removeHandler = (name: string, handler: Handler) => handlers.get(name)?.delete(handler);
  return {
    addHandler,
    // As in OpenSeadragon, the registered handler is a wrapper: `removeHandler` does not find it.
    addOnceHandler: (name: string, handler: Handler) => {
      const once = (event: unknown) => {
        removeHandler(name, once);
        handler(event);
      };
      addHandler(name, once);
    },
    removeHandler,
    raise: (name: string, event: unknown = {}) => {
      for (const handler of handlers.get(name) ?? []) handler(event);
    },
    count: () => [...handlers.values()].reduce((total, set) => total + set.size, 0),
  };
}

/** Stands in for a viewer: jsdom has no canvas. Shows the image at half size, 10 px from the left. */
function fakeViewer({ open = true, flipped = false } = {}) {
  const canvas = document.createElement('div');
  Object.defineProperty(canvas, 'clientWidth', { value: 400 });
  Object.defineProperty(canvas, 'clientHeight', { value: 300 });
  const item = {
    getContentSize: () => new OpenSeadragon.Point(800, 600),
    imageToViewerElementCoordinates: (point: OpenSeadragon.Point) =>
      new OpenSeadragon.Point(point.x / 2 + 10, point.y / 2),
  };
  const items = open ? [item] : [];
  const world = { ...events(), getItemAt: (index: number) => items[index] };
  const controls = {
    ...events(),
    world,
    show: () => {
      items.push(item);
      world.raise('add-item');
    },
  };
  const viewer: OpenSeadragon.Viewer = Object.assign(Object.create(null), controls, {
    canvas,
    element: document.createElement('div'),
    viewport: { getFlip: () => flipped },
  });
  return { viewer, controls };
}

describe('createOsdViewport', () => {
  it('reports the size and transform of the image', async () => {
    const viewport = await createOsdViewport(fakeViewer().viewer);
    expect(viewport.imageSize).toEqual({ width: 800, height: 600 });
    expect(viewport.getSize()).toEqual({ width: 400, height: 300 });
    expect(viewport.getTransform()).toMatchObject({ x: 10, y: 0, scale: 0.5, flipped: false });
  });

  it('mirrors the transform of a flipped viewer', async () => {
    const viewport = await createOsdViewport(fakeViewer({ flipped: true }).viewer);
    expect(viewport.getTransform()).toMatchObject({ x: 390, y: 0, scale: 0.5, flipped: true });
  });

  it('waits for the image to open', async () => {
    const { viewer, controls } = fakeViewer({ open: false });
    const opening = createOsdViewport(viewer);
    controls.show();
    const viewport = await opening;
    expect(viewport.imageSize).toEqual({ width: 800, height: 600 });
    viewport.destroy();
    expect(controls.count()).toBe(0);
  });

  it('rejects when the image fails to open', async () => {
    const { viewer, controls } = fakeViewer({ open: false });
    const opening = createOsdViewport(viewer);
    controls.raise('open-failed', { message: 'not found' });
    await expect(opening).rejects.toThrow('not found');
  });

  it('follows the viewer until it is destroyed', async () => {
    const { viewer, controls } = fakeViewer();
    const viewport = await createOsdViewport(viewer);
    const listener = vi.fn<() => void>();
    viewport.onChange(listener);
    controls.raise('update-viewport');
    expect(listener).toHaveBeenCalledTimes(1);
    viewport.destroy();
    controls.raise('update-viewport');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(controls.count()).toBe(0);
  });
});
