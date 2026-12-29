import { describe, expect, it } from 'vitest';

import { MaskData } from '../src';

describe('readRegion / writeRegion', () => {
  it('round-trips a region across tiles, clipped to the image', () => {
    const mask = new MaskData({ width: 100, height: 80 }, { tileSize: 32 });
    const width = 50;
    const height = 40;
    const data = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) data[y * width + x] = (x + y) % 3 ? 255 : 0;
    }
    const recorder = mask.record();
    mask.writeRegion({ x: 20, y: 10, width, height }, data);
    expect(mask.getValue(21, 10)).toBe(255);
    expect(mask.getValue(20, 10)).toBe(0);
    expect(mask.readRegion({ x: 20, y: 10, width, height })).toEqual(data);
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
