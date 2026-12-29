import { describe, expect, it } from 'vitest';

import { downsampleTile, MaskData } from '../src';

describe('MaskData', () => {
  it('allocates only touched tiles on a huge image', () => {
    const mask = new MaskData({ width: 200_000, height: 200_000 });
    mask.paintCircle(100_000, 100_000, 10);
    expect(mask.tileCount).toBe(1);
    const tile = mask.getTile(195, 195);
    expect(tile?.[(100_000 - 195 * 512) * 512 + (100_000 - 195 * 512)]).toBe(255);
  });

  it('paints across tile borders and reports dirty regions', () => {
    const mask = new MaskData({ width: 2048, height: 2048 });
    const seen: number[] = [];
    mask.onChange((dirty) => seen.push(dirty.length));
    mask.paintStroke(500, 500, 530, 500, 8);
    expect(mask.tileCount).toBe(2);
    expect(seen).toEqual([2]);
  });

  it('fills polygons with holes', () => {
    const mask = new MaskData({ width: 100, height: 100 }, { tileSize: 100 });
    mask.paintPolygon([
      [0, 0, 20, 0, 20, 20, 0, 20],
      [5, 5, 15, 5, 15, 15, 5, 15],
    ]);
    const tile = mask.getTile(0, 0);
    expect(tile?.[2 * 100 + 2]).toBe(255);
    expect(tile?.[10 * 100 + 10]).toBe(0);
    expect(tile?.[25 * 100 + 25]).toBe(0);
  });

  it('records patches for undo/redo', () => {
    const mask = new MaskData({ width: 1024, height: 1024 });
    const recorder = mask.record();
    mask.paintCircle(100, 100, 5);
    mask.paintCircle(102, 100, 5);
    const patch = recorder.end();
    expect(patch.tiles).toHaveLength(1);
    mask.applyPatch(patch, 'undo');
    expect(mask.tileCount).toBe(0);
    mask.applyPatch(patch, 'redo');
    expect(mask.getTile(0, 0)?.[100 * 512 + 100]).toBe(255);
  });

  it('downsamples with max pooling', () => {
    const tile = new Uint8Array(8 * 8);
    tile[9] = 200;
    const small = downsampleTile(tile, 8, 4);
    expect([...small]).toEqual([200, 0, 0, 0]);
  });
});
