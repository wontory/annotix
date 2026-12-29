import { describe, expect, it } from 'vitest';

import { downsampleTile, MaskData } from '../src';
import { createRandom } from './helpers';

const tileOf = (mask: MaskData, tx: number, ty: number): Uint8Array => {
  const tile = mask.readTile(tx, ty);
  if (!tile) throw new Error(`Tile ${tx},${ty} is empty.`);
  return tile;
};

describe('MaskData.tileThumb', () => {
  it('is the max-downsampled tile, refreshed after edits', () => {
    const mask = new MaskData({ width: 600, height: 600 }, { tileSize: 256 });
    expect(mask.thumbSize).toBe(8);
    expect(mask.tileThumb(0, 0)).toBeUndefined();
    expect(mask.tileMax(0, 0)).toBe(0);
    mask.paintCircle(40, 40, 3, 120);
    const expected = () => downsampleTile(tileOf(mask, 0, 0), 256, 32);
    expect(mask.tileThumb(0, 0)).toEqual(expected());
    expect(mask.tileMax(0, 0)).toBe(120);
    mask.paintCircle(200, 200, 2, 250);
    expect(mask.tileThumb(0, 0)).toEqual(expected());
    expect(mask.tileMax(0, 0)).toBe(250);
  });

  it('fills uniform tiles without decoding', () => {
    const mask = new MaskData({ width: 512, height: 512 }, { tileSize: 256 });
    mask.paintPolygon([[0, 0, 512, 0, 512, 512, 0, 512]], 77);
    expect(mask.tileFill(1, 1)).toBe(77);
    expect([...(mask.tileThumb(1, 1) ?? [0])].every((value) => value === 77)).toBe(true);
    mask.setTile(1, 1, undefined);
    expect(mask.tileThumb(1, 1)).toBeUndefined();
  });

  it('stays exact through many partial edits', () => {
    const mask = new MaskData({ width: 700, height: 500 }, { tileSize: 256 });
    const random = createRandom(7);
    for (let i = 0; i < 80; i++) {
      const x = random() * 700;
      const y = random() * 500;
      mask.paintStroke(
        x,
        y,
        x + random() * 80,
        y + random() * 80,
        2 + random() * 40,
        random() < 0.2 ? 0 : 255,
      );
      if (i % 5 === 0) mask.forEachTileKey((tx, ty) => mask.tileThumb(tx, ty));
    }
    mask.forEachTileKey((tx, ty) => {
      const expected = downsampleTile(tileOf(mask, tx, ty), 256, 32);
      expect(mask.tileThumb(tx, ty)).toEqual(expected);
    });
  });
});

describe('downsampleTile', () => {
  it('max-pools any values, at every factor and row range', () => {
    const tileSize = 64;
    const tile = new Uint8Array(tileSize * tileSize);
    const random = createRandom(3);
    for (let i = 0; i < tile.length; i++) {
      const kind = random();
      tile[i] = kind < 0.6 ? 0 : kind < 0.8 ? 255 : Math.floor(random() * 256);
    }
    for (const factor of [1, 2, 4, 8, 16, 64]) {
      const size = tileSize / factor;
      const expected = new Uint8Array(size * size);
      for (let y = 0; y < tileSize; y++) {
        for (let x = 0; x < tileSize; x++) {
          const index = Math.floor(y / factor) * size + Math.floor(x / factor);
          expected[index] = Math.max(expected[index] ?? 0, tile[y * tileSize + x] ?? 0);
        }
      }
      expect(downsampleTile(tile, tileSize, factor)).toEqual(expected);
      // One row in the middle (row 0 when there is just one).
      const middle = size >> 1;
      const part = downsampleTile(tile, tileSize, factor, new Uint8Array(size * size), [
        middle,
        middle + 1,
      ]);
      expect(part.subarray(middle * size, (middle + 1) * size)).toEqual(
        expected.subarray(middle * size, (middle + 1) * size),
      );
    }
  });
});
