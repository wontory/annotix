import { describe, expect, it } from 'vitest';

import { MaskData } from '../src';

describe('MaskData.translate', () => {
  it('moves pixels across tile borders and is undoable', () => {
    const mask = new MaskData({ width: 2000, height: 1500 }, { tileSize: 256 });
    mask.paintCircle(250, 250, 40, 200);
    const before = mask.getBounds();
    const recorder = mask.record();
    mask.translate(301.4, -120.6); // rounds to (301, -121)
    const patch = recorder.end();
    const after = mask.getBounds();
    expect(after).toEqual({ ...before, x: (before?.x ?? 0) + 301, y: (before?.y ?? 0) - 121 });
    expect(mask.getValue(250 + 301, 250 - 121)).toBe(200);
    expect(mask.getValue(250, 250)).toBe(0);
    mask.applyPatch(patch, 'undo');
    expect(mask.getBounds()).toEqual(before);
    expect(mask.getValue(250, 250)).toBe(200);
    mask.applyPatch(patch, 'redo');
    expect(mask.getBounds()).toEqual(after);
  });

  it('drops pixels pushed past the image edge', () => {
    const mask = new MaskData({ width: 600, height: 600 }, { tileSize: 256 });
    mask.paintPolygon([[500, 100, 590, 100, 590, 200, 500, 200]]);
    mask.translate(50, 0);
    const bounds = mask.getBounds();
    expect(bounds?.x).toBe(550);
    expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(600);
    // Nothing leaks into the padding of the edge tile.
    mask.translate(-200, 0);
    expect(mask.getBounds()?.width).toBe(50);
  });

  it('keeps big uniform fills uniform (no raw tiles)', () => {
    const mask = new MaskData({ width: 8192, height: 8192 }, { tileSize: 512 });
    mask.paintPolygon([[0, 0, 4096, 0, 4096, 4096, 0, 4096]]);
    mask.compact(0);
    mask.translate(1024, 512);
    const mem = mask.memory();
    // Interior tiles stay uniform; only the border row/column needs pixels (none here: whole-tile shift).
    expect(mem.rawTiles).toBe(0);
    expect(mask.getBounds()).toEqual({ x: 1024, y: 512, width: 4096, height: 4096 });
  });
});

describe('readRegion / writeRegion', () => {
  it('round-trips a region across tiles, clipped to the image', () => {
    const mask = new MaskData({ width: 100, height: 80 }, { tileSize: 32 });
    const width = 50;
    const height = 40;
    const data = new Uint8Array(width * height);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) data[y * width + x] = (x + y) % 3 ? 255 : 0;
    const recorder = mask.record();
    mask.writeRegion({ x: 20, y: 10, width: width, height: height }, data);
    expect(mask.getValue(21, 10)).toBe(255);
    expect(mask.getValue(20, 10)).toBe(0);
    expect(mask.readRegion({ x: 20, y: 10, width: width, height: height })).toEqual(data);
    // Partly outside: the outside reads as 0.
    const edge = mask.readRegion({ x: 90, y: 70, width: 20, height: 20 });
    expect(edge[19 * 20 + 19]).toBe(0);
    mask.applyPatch(recorder.end(), 'undo');
    expect(mask.getBounds()).toBeUndefined();
    // skipZero merges.
    mask.writeRegion({ x: 0, y: 0, width: 2, height: 1 }, [255, 255]);
    mask.writeRegion({ x: 0, y: 0, width: 2, height: 1 }, [0, 7], { skipZero: true });
    expect([mask.getValue(0, 0), mask.getValue(1, 0)]).toEqual([255, 7]);
  });
});
