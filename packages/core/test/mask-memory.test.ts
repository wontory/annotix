import { describe, expect, it } from 'vitest';

import {
  imageToScreen,
  MaskData,
  rleDecode,
  rleEncode,
  rleValueAt,
  screenToImage,
  transformFromSamples,
  visibleImageBounds,
} from '../src';

describe('rle', () => {
  it('round-trips and supports random access', () => {
    const data = new Uint8Array(1000);
    data.fill(255, 100, 600);
    data[700] = 12;
    const rle = rleEncode(data);
    expect(rle.length).toBeLessThan(20);
    expect([...rleDecode(rle, new Uint8Array(1000))]).toEqual([...data]);
    expect(rleValueAt(rle, 99)).toBe(0);
    expect(rleValueAt(rle, 100)).toBe(255);
    expect(rleValueAt(rle, 700)).toBe(12);
  });
});

describe('MaskData memory', () => {
  const solidBlob = (mask: MaskData) => mask.paintPolygon([[0, 0, 5000, 0, 5000, 5000, 0, 5000]]);

  it('stores fully painted tiles as a single value after compaction', () => {
    const mask = new MaskData({ width: 10_000, height: 10_000 });
    solidBlob(mask);
    // Fully covered tiles never get raw buffers; only the border is raw.
    expect(mask.memory().rawBytes).toBeLessThan(6 * 1024 * 1024);
    mask.compact(0);
    const mem = mask.memory();
    expect(mem.rawBytes).toBe(0);
    expect(mem.uniformTiles).toBeGreaterThan(80);
    // Partly covered edge tiles are RLE: ~1/70 of raw.
    expect(mem.compressedBytes).toBeLessThan(100_000);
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

  it('erasing a tile to empty frees it on compaction', () => {
    const mask = new MaskData({ width: 1024, height: 1024 });
    mask.paintCircle(100, 100, 20);
    mask.paintCircle(100, 100, 30, 0);
    mask.compact(0);
    expect(mask.tileCount).toBe(0);
  });

  it('undo patches are small and restore exactly', () => {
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

  it('readTile does not make tiles hot', () => {
    const mask = new MaskData({ width: 1024, height: 1024 });
    mask.paintCircle(100, 100, 40);
    mask.compact(0);
    const before = mask.memory().rawBytes;
    const data = mask.readTile(0, 0, new Uint8Array(512 * 512));
    expect(data?.[100 * 512 + 100]).toBe(255);
    expect(mask.memory().rawBytes).toBe(before);
  });
});

describe('flipped transforms', () => {
  const flippedView = { x: 300, y: 200, scale: 0.5, rotation: 0.3, flipped: true };
  it('round-trips', () => {
    const [sx, sy] = imageToScreen(flippedView, 123, 456);
    const [ix, iy] = screenToImage(flippedView, sx, sy);
    expect(ix).toBeCloseTo(123, 8);
    expect(iy).toBeCloseTo(456, 8);
  });
  it('is recovered from three samples', () => {
    const ref = 1000;
    const transform = transformFromSamples(
      imageToScreen(flippedView, 0, 0),
      imageToScreen(flippedView, ref, 0),
      imageToScreen(flippedView, 0, ref),
      ref,
    );
    expect(transform.flipped).toBe(true);
    expect(transform.scale).toBeCloseTo(0.5, 8);
    expect(transform.rotation).toBeCloseTo(0.3, 8);
  });
  it('visible bounds account for the mirror', () => {
    const bounds = visibleImageBounds(
      { x: 800, y: 0, scale: 1, rotation: Math.PI, flipped: true },
      { width: 800, height: 600 },
    );
    expect(bounds.x).toBeCloseTo(0);
    expect(bounds.y).toBeCloseTo(0);
    expect(bounds.width).toBeCloseTo(800);
    expect(bounds.height).toBeCloseTo(600);
  });
});

describe('fast polygon fill', () => {
  it('fills a huge region as uniform tiles without raw allocation', () => {
    const mask = new MaskData({ width: 200_000, height: 200_000 });
    const t0 = performance.now();
    mask.paintPolygon([[50_000, 50_000, 90_000, 50_000, 90_000, 90_000, 50_000, 90_000]]);
    const ms = performance.now() - t0;
    const mem = mask.memory();
    expect(mem.uniformTiles).toBeGreaterThan(5800);
    // Only partly covered border tiles are raw.
    expect(mem.rawTiles).toBeLessThan(400);
    expect(mask.getValue(50_000, 50_000)).toBe(255);
    expect(mask.getValue(89_999, 89_999)).toBe(255);
    expect(mask.getValue(90_000, 70_000)).toBe(0);
    expect(mask.getValue(49_999, 70_000)).toBe(0);
    console.log(`40k² polygon fill: ${ms.toFixed(0)} ms`);
  });
  it('erases with a polygon too, freeing covered tiles', () => {
    const mask = new MaskData({ width: 10_000, height: 10_000 });
    mask.paintPolygon([[0, 0, 8000, 0, 8000, 8000, 0, 8000]]);
    mask.paintPolygon([[0, 0, 8000, 0, 8000, 8000, 0, 8000]], 0);
    mask.compact(0);
    expect(mask.tileCount).toBe(0);
  });
});

describe('MaskData.getBounds', () => {
  it('tracks painted pixels across tiles and edits', () => {
    const mask = new MaskData({ width: 4000, height: 3000 }, { tileSize: 512 });
    expect(mask.getBounds()).toBeUndefined();
    mask.paintCircle(500, 500, 10);
    let bounds = mask.getBounds();
    expect(bounds?.x).toBeGreaterThanOrEqual(489);
    expect(bounds?.width).toBeLessThanOrEqual(22);
    mask.paintCircle(3000, 2000, 5);
    bounds = mask.getBounds();
    expect(bounds && bounds.x + bounds.width).toBeGreaterThanOrEqual(3004);
    // Erasing the far stroke shrinks the bounds back.
    mask.paintCircle(3000, 2000, 8, 0);
    bounds = mask.getBounds();
    expect(bounds && bounds.x + bounds.width).toBeLessThan(600);
    mask.clear();
    expect(mask.getBounds()).toBeUndefined();
  });
});
