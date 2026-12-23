import { describe, expect, it } from 'vitest';
import { downsampleTile, MaskData } from '../src';

describe('MaskData.tileThumb', () => {
  it('is the max-downsampled tile, refreshed after edits', () => {
    const m = new MaskData({ width: 600, height: 600 }, { tileSize: 256 });
    expect(m.thumbSize).toBe(8);
    expect(m.tileThumb(0, 0)).toBeUndefined();
    expect(m.tileMax(0, 0)).toBe(0);
    m.paintCircle(40, 40, 3, 120);
    const ref = () => downsampleTile(m.readTile(0, 0) as Uint8Array, 256, 32);
    expect(m.tileThumb(0, 0)).toEqual(ref());
    expect(m.tileMax(0, 0)).toBe(120);
    m.paintCircle(200, 200, 2, 250);
    expect(m.tileThumb(0, 0)).toEqual(ref());
    expect(m.tileMax(0, 0)).toBe(250);
  });

  it('fills uniform tiles without decoding', () => {
    const m = new MaskData({ width: 512, height: 512 }, { tileSize: 256 });
    m.paintPolygon([[0, 0, 512, 0, 512, 512, 0, 512]], 77);
    expect(m.tileFill(1, 1)).toBe(77);
    expect([...(m.tileThumb(1, 1) as Uint8Array)].every((v) => v === 77)).toBe(true);
    m.setTile(1, 1, undefined);
    expect(m.tileThumb(1, 1)).toBeUndefined();
  });

  it('stays exact through many partial edits', () => {
    const m = new MaskData({ width: 700, height: 500 }, { tileSize: 256 });
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 80; i++) {
      const x = rnd() * 700;
      const y = rnd() * 500;
      m.paintStroke(x, y, x + rnd() * 80, y + rnd() * 80, 2 + rnd() * 40, rnd() < 0.2 ? 0 : 255);
      if (i % 5 === 0) m.forEachTileKey((tx, ty) => m.tileThumb(tx, ty));
    }
    m.forEachTileKey((tx, ty) => {
      const ref = downsampleTile(m.readTile(tx, ty) as Uint8Array, 256, 32);
      expect(m.tileThumb(tx, ty)).toEqual(ref);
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
      const r = seed % 10;
      tile[i] = r < 6 ? 0 : r < 8 ? 255 : seed % 256;
    }
    for (const f of [1, 2, 4, 8, 16, 64]) {
      const size = ts / f;
      const ref = new Uint8Array(size * size);
      for (let y = 0; y < ts; y++)
        for (let x = 0; x < ts; x++) {
          const o = Math.floor(y / f) * size + Math.floor(x / f);
          ref[o] = Math.max(ref[o] as number, tile[y * ts + x] as number);
        }
      expect(downsampleTile(tile, ts, f)).toEqual(ref);
      // One row in the middle (row 0 when there is just one).
      const r = size >> 1;
      const part = downsampleTile(tile, ts, f, new Uint8Array(size * size), [r, r + 1]);
      expect(part.subarray(r * size, (r + 1) * size)).toEqual(
        ref.subarray(r * size, (r + 1) * size),
      );
    }
  });
});

describe('area with unaligned tiles', () => {
  it('counts tiles that are views at odd offsets', () => {
    const m = new MaskData({ width: 64, height: 64 }, { tileSize: 64 });
    const buf = new Uint8Array(64 * 64 + 3);
    buf.fill(9, 3, 3 + 100);
    m.setTile(0, 0, buf.subarray(3));
    expect(m.area()).toBe(100);
    m.paintStroke(10, 10, 50, 10, 4, 255);
    let n = 0;
    for (const v of m.readTile(0, 0) as Uint8Array) if (v) n++;
    expect(m.area()).toBe(n);
  });
});

describe('rleEncode word scanning', () => {
  it('round-trips runs of every length, aligned or not', async () => {
    const { rleDecode, rleEncode } = await import('../src');
    const buf = new Uint8Array(5000);
    let seed = 11;
    let i = 0;
    while (i < buf.length) {
      seed = (seed * 16807) % 2147483647;
      const len = 1 + (seed % 37);
      buf.fill(seed % 3 === 0 ? 0 : seed % 3 === 1 ? 255 : seed % 256, i, i + len);
      i += len;
    }
    for (const off of [0, 1, 2, 3]) {
      const data = buf.subarray(off, 4000 + off);
      expect(rleDecode(rleEncode(data), new Uint8Array(data.length))).toEqual(data);
    }
  });
});

describe('MaskData.compact budget', () => {
  it('stops early and reports idle tiles left, then finishes', () => {
    const m = new MaskData({ width: 4096, height: 4096 }, { tileSize: 256 });
    for (let i = 0; i < 40; i++) m.paintCircle(100 + i * 100, 100 + i * 100, 30, 255);
    expect(m.memory().rawTiles).toBeGreaterThan(30);
    expect(m.compact(0, 0)).toBe(true);
    expect(m.memory().rawTiles).toBeGreaterThan(0);
    while (m.compact(0, 0));
    expect(m.memory().rawTiles).toBe(0);
    expect(m.compact(0)).toBe(false);
  });
});
