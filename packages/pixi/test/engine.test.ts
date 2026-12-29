// @vitest-environment jsdom
import { MaskData } from '@annotix/core';
import type { ViewportAdapter } from '@annotix/core';
import { Application } from 'pixi.js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Annotix, createAnnotix } from '../src/engine';

const size = { width: 64, height: 64 };

function fakeViewport(attach?: ViewportAdapter['attach']): ViewportAdapter {
  const element = document.createElement('div');
  return {
    mountElement: element,
    eventElement: element,
    imageSize: size,
    getTransform: () => ({ x: 0, y: 0, scale: 1, rotation: 0 }),
    getSize: () => size,
    setNavigationEnabled: () => {},
    onChange: () => () => {},
    destroy: vi.fn<() => void>(),
    ...(attach && { attach }),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Annotix', () => {
  it('stops following a mask removed through its handle', () => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    const engine = new Annotix(new Application(), { viewport: fakeViewport() });
    const changed = vi.fn<(event: { readonly id: string }) => void>();
    engine.on('maskchange', changed);
    const mask = new MaskData(size);
    const handle = engine.addMask('mask', mask, { color: 0xff0000 });
    mask.paintCircle(10, 10, 4);
    expect(changed).toHaveBeenCalledTimes(1);

    handle.remove();
    mask.paintCircle(30, 30, 4);
    expect(engine.getMask('mask')).toBeUndefined();
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('hits a mask where its annotation shows it', () => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    const engine = new Annotix(new Application(), { viewport: fakeViewport() });
    const mask = new MaskData(size);
    mask.paintCircle(10, 10, 4);
    engine.addMask('mask', mask, { color: 0xff0000 });
    expect(engine.hitTestMasks([10, 10])).toEqual([{ id: 'mask', value: 255 }]);

    engine.add({ id: 'a', shape: { type: 'mask', maskId: 'mask', offset: [30, 0] } });
    expect(engine.hitTestMasks([40, 10])).toEqual([{ id: 'mask', value: 255 }]);
    expect(engine.hitTestMasks([10, 10])).toEqual([]);
  });

  it('destroys the viewport when the renderer fails to start', async () => {
    vi.spyOn(Application.prototype, 'init').mockRejectedValue(new Error('no WebGL'));
    const viewport = fakeViewport();
    await expect(createAnnotix({ viewport })).rejects.toThrow('no WebGL');
    expect(viewport.destroy).toHaveBeenCalledTimes(1);
  });

  it('frees everything when the viewport fails to attach', async () => {
    // jsdom has no WebGL, so the renderer never starts.
    vi.spyOn(Application.prototype, 'init').mockResolvedValue();
    vi.spyOn(Application.prototype, 'canvas', 'get').mockReturnValue(
      document.createElement('canvas'),
    );
    const destroyApp = vi.spyOn(Application.prototype, 'destroy').mockReturnValue();
    const viewport = fakeViewport(() => Promise.reject(new Error('no viewer')));
    await expect(createAnnotix({ viewport })).rejects.toThrow('no viewer');
    expect(destroyApp).toHaveBeenCalledTimes(1);
    expect(viewport.destroy).toHaveBeenCalledTimes(1);
  });
});
