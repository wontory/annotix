import { describe, expect, it } from 'vitest';

import { MaskData } from '../src';

describe('MaskData memory', () => {
  const solidBlob = (mask: MaskData) => mask.paintPolygon([[0, 0, 5000, 0, 5000, 5000, 0, 5000]]);

  it('stores fully painted tiles as a single value after compaction', () => {
    const mask = new MaskData({ width: 10_000, height: 10_000 });
    solidBlob(mask);
    // Fully covered tiles never get raw buffers; only the border is raw.
    expect(mask.memory().rawBytes).toBeLessThan(6 * 1024 * 1024);
    mask.compact(0);
    const memory = mask.memory();
    expect(memory.rawBytes).toBe(0);
    expect(memory.uniformTiles).toBeGreaterThan(80);
    // Partly covered edge tiles are RLE: ~1/70 of raw.
    expect(memory.compressedBytes).toBeLessThan(100_000);
    expect(mask.getValue(10, 10)).toBe(255);
    expect(mask.getValue(4999, 4999)).toBe(255);
    expect(mask.getValue(5001, 10)).toBe(0);
  });

  it('keeps raw memory under the budget while painting', () => {
    const mask = new MaskData({ width: 20_000, height: 20_000 }, { maxRawBytes: 4 * 1024 * 1024 });
    mask.paintPolygon([[0, 0, 15_000, 0, 15_000, 15_000, 0, 15_000]]);
    expect(mask.memory().rawBytes).toBeLessThanOrEqual(4 * 1024 * 1024);
    expect(mask.getValue(14_000, 14_000)).toBe(255);
  });

  it('does not decompress when painting over an already solid tile', () => {
    const mask = new MaskData({ width: 2048, height: 2048 });
    mask.paintPolygon([[0, 0, 512, 0, 512, 512, 0, 512]]);
    mask.compact(0);
    expect(mask.tileFill(0, 0)).toBe(255);
    mask.paintCircle(256, 256, 50);
    expect(mask.tileFill(0, 0)).toBe(255);
    expect(mask.memory().rawBytes).toBe(0);
  });

  it('frees a tile erased to empty on compaction', () => {
    const mask = new MaskData({ width: 1024, height: 1024 });
    mask.paintCircle(100, 100, 20);
    mask.paintCircle(100, 100, 30, 0);
    mask.compact(0);
    expect(mask.tileCount).toBe(0);
  });

  it('keeps undo patches small and restores exactly', () => {
    const mask = new MaskData({ width: 4096, height: 4096 });
    const recorder = mask.record();
    mask.paintPolygon([[0, 0, 3000, 0, 3000, 3000, 0, 3000]]);
    const patch = recorder.end();
    expect(patch.bytes).toBeLessThan(50_000); // vs ~9 MB of raw tiles
    mask.applyPatch(patch, 'undo');
    expect(mask.getValue(100, 100)).toBe(0);
    mask.applyPatch(patch, 'redo');
    expect(mask.getValue(2999, 2999)).toBe(255);
    expect(mask.getValue(3001, 100)).toBe(0);
  });

  it('reads a tile without making it hot', () => {
    const mask = new MaskData({ width: 1024, height: 1024 });
    mask.paintCircle(100, 100, 40);
    mask.compact(0);
    const before = mask.memory().rawBytes;
    const data = mask.readTile(0, 0, new Uint8Array(512 * 512));
    expect(data?.[100 * 512 + 100]).toBe(255);
    expect(mask.memory().rawBytes).toBe(before);
  });
});

describe('fast polygon fill', () => {
  it('fills a huge region as uniform tiles without raw allocation', () => {
    const mask = new MaskData({ width: 200_000, height: 200_000 });
    mask.paintPolygon([[50_000, 50_000, 90_000, 50_000, 90_000, 90_000, 50_000, 90_000]]);
    const memory = mask.memory();
    expect(memory.uniformTiles).toBeGreaterThan(5800);
    // Only partly covered border tiles are raw.
    expect(memory.rawTiles).toBeLessThan(400);
    expect(mask.getValue(50_000, 50_000)).toBe(255);
    expect(mask.getValue(89_999, 89_999)).toBe(255);
    expect(mask.getValue(90_000, 70_000)).toBe(0);
    expect(mask.getValue(49_999, 70_000)).toBe(0);
  });

  it('erases with a polygon too, freeing covered tiles', () => {
    const mask = new MaskData({ width: 10_000, height: 10_000 });
    mask.paintPolygon([[0, 0, 8000, 0, 8000, 8000, 0, 8000]]);
    mask.paintPolygon([[0, 0, 8000, 0, 8000, 8000, 0, 8000]], 0);
    mask.compact(0);
    expect(mask.tileCount).toBe(0);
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
