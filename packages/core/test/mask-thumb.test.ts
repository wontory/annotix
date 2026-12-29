import { describe, expect, it } from 'vitest';

import { downsampleTile, MaskData } from '../src';

const tileOf = (mask: MaskData, tx: number, ty: number): Uint8Array => {
  const tile = mask.readTile(tx, ty);
  if (!tile) throw new Error(`tile ${tx},${ty} is empty`);
  return tile;
};

describe('MaskData.tileThumb', () => {
  it('is the max-downsampled tile, refreshed after edits', () => {
    const mask = new MaskData({ width: 600, height: 600 }, { tileSize: 256 });
    expect(mask.thumbSize).toBe(8);
    expect(mask.tileThumb(0, 0)).toBeUndefined();
    expect(mask.tileMax(0, 0)).toBe(0);
    mask.paintCircle(40, 40, 3, 120);
    const ref = () => downsampleTile(tileOf(mask, 0, 0), 256, 32);
    expect(mask.tileThumb(0, 0)).toEqual(ref());
    expect(mask.tileMax(0, 0)).toBe(120);
    mask.paintCircle(200, 200, 2, 250);
    expect(mask.tileThumb(0, 0)).toEqual(ref());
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
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 80; i++) {
      const x = rnd() * 700;
      const y = rnd() * 500;
      mask.paintStroke(x, y, x + rnd() * 80, y + rnd() * 80, 2 + rnd() * 40, rnd() < 0.2 ? 0 : 255);
      if (i % 5 === 0) mask.forEachTileKey((tx, ty) => mask.tileThumb(tx, ty));
    }
    mask.forEachTileKey((tx, ty) => {
      const ref = downsampleTile(tileOf(mask, tx, ty), 256, 32);
      expect(mask.tileThumb(tx, ty)).toEqual(ref);
    });
  });
});

describe('downsampleTile', () => {
  it('max-pools any values, at every factor and row range', () => {
    const ts = 64;
    const tile = new Uint8Array(ts * ts);
    let seed = 3;
    for (let i = 0; i < tile.length; i++) {
      seed = (seed * 16807) % 2147483647;
      const kind = seed % 10;
      tile[i] = kind < 6 ? 0 : kind < 8 ? 255 : seed % 256;
    }
    for (const factor of [1, 2, 4, 8, 16, 64]) {
      const size = ts / factor;
      const ref = new Uint8Array(size * size);
      for (let y = 0; y < ts; y++)
        for (let x = 0; x < ts; x++) {
          const index = Math.floor(y / factor) * size + Math.floor(x / factor);
          ref[index] = Math.max(ref[index] ?? 0, tile[y * ts + x] ?? 0);
        }
      expect(downsampleTile(tile, ts, factor)).toEqual(ref);
      // One row in the middle (row 0 when there is just one).
      const radius = size >> 1;
      const part = downsampleTile(tile, ts, factor, new Uint8Array(size * size), [
        radius,
        radius + 1,
      ]);
      expect(part.subarray(radius * size, (radius + 1) * size)).toEqual(
        ref.subarray(radius * size, (radius + 1) * size),
      );
    }
  });
});

describe('area with unaligned tiles', () => {
  it('counts tiles that are views at odd offsets', () => {
    const mask = new MaskData({ width: 64, height: 64 }, { tileSize: 64 });
    const buffer = new Uint8Array(64 * 64 + 3);
    buffer.fill(9, 3, 3 + 100);
    mask.setTile(0, 0, buffer.subarray(3));
    expect(mask.area()).toBe(100);
    mask.paintStroke(10, 10, 50, 10, 4, 255);
    let count = 0;
    for (const value of tileOf(mask, 0, 0)) if (value) count++;
    expect(mask.area()).toBe(count);
  });
});

describe('rleEncode word scanning', () => {
  it('round-trips runs of every length, aligned or not', async () => {
    const { rleDecode, rleEncode } = await import('../src');
    const buffer = new Uint8Array(5000);
    let seed = 11;
    let i = 0;
    while (i < buffer.length) {
      seed = (seed * 16807) % 2147483647;
      const length = 1 + (seed % 37);
      buffer.fill(seed % 3 === 0 ? 0 : seed % 3 === 1 ? 255 : seed % 256, i, i + length);
      i += length;
    }
    for (const offset of [0, 1, 2, 3]) {
      const data = buffer.subarray(offset, 4000 + offset);
      expect(rleDecode(rleEncode(data), new Uint8Array(data.length))).toEqual(data);
    }
  });
});

describe('MaskData.compact budget', () => {
  it('stops early and reports idle tiles left, then finishes', () => {
    const mask = new MaskData({ width: 4096, height: 4096 }, { tileSize: 256 });
    for (let i = 0; i < 40; i++) mask.paintCircle(100 + i * 100, 100 + i * 100, 30, 255);
    expect(mask.memory().rawTiles).toBeGreaterThan(30);
    expect(mask.compact(0, 0)).toBe(true);
    expect(mask.memory().rawTiles).toBeGreaterThan(0);
    while (mask.compact(0, 0));
    expect(mask.memory().rawTiles).toBe(0);
    expect(mask.compact(0)).toBe(false);
  });
});
