import { describe, expect, it } from 'vitest';
import { MaskData } from '../src';

describe('MaskData.translate', () => {
  it('moves pixels across tile borders and is undoable', () => {
    const m = new MaskData({ width: 2000, height: 1500 }, { tileSize: 256 });
    m.paintCircle(250, 250, 40, 200);
    const before = m.getBounds();
    const rec = m.record();
    m.translate(301.4, -120.6); // rounds to (301, -121)
    const patch = rec.end();
    const after = m.getBounds();
    expect(after).toEqual({ ...before, x: (before?.x ?? 0) + 301, y: (before?.y ?? 0) - 121 });
    expect(m.getValue(250 + 301, 250 - 121)).toBe(200);
    expect(m.getValue(250, 250)).toBe(0);
    m.applyPatch(patch, 'undo');
    expect(m.getBounds()).toEqual(before);
    expect(m.getValue(250, 250)).toBe(200);
    m.applyPatch(patch, 'redo');
    expect(m.getBounds()).toEqual(after);
  });

  it('drops pixels pushed past the image edge', () => {
    const m = new MaskData({ width: 600, height: 600 }, { tileSize: 256 });
    m.paintPolygon([[500, 100, 590, 100, 590, 200, 500, 200]]);
    m.translate(50, 0);
    const b = m.getBounds();
    expect(b?.x).toBe(550);
    expect((b?.x ?? 0) + (b?.width ?? 0)).toBeLessThanOrEqual(600);
    // Nothing leaks into the padding of the edge tile.
    m.translate(-200, 0);
    expect(m.getBounds()?.width).toBe(50);
  });

  it('keeps big uniform fills uniform (no raw tiles)', () => {
    const m = new MaskData({ width: 8192, height: 8192 }, { tileSize: 512 });
    m.paintPolygon([[0, 0, 4096, 0, 4096, 4096, 0, 4096]]);
    m.compact(0);
    m.translate(1024, 512);
    const mem = m.memory();
    // Interior tiles stay uniform; only the border row/column needs pixels (none here: whole-tile shift).
    expect(mem.rawTiles).toBe(0);
    expect(m.getBounds()).toEqual({ x: 1024, y: 512, width: 4096, height: 4096 });
  });
});

describe('readRegion / writeRegion', () => {
  it('round-trips a region across tiles, clipped to the image', () => {
    const m = new MaskData({ width: 100, height: 80 }, { tileSize: 32 });
    const w = 50;
    const h = 40;
    const data = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = (x + y) % 3 ? 255 : 0;
    const rec = m.record();
    m.writeRegion({ x: 20, y: 10, width: w, height: h }, data);
    expect(m.getValue(21, 10)).toBe(255);
    expect(m.getValue(20, 10)).toBe(0);
    expect(m.readRegion({ x: 20, y: 10, width: w, height: h })).toEqual(data);
    // Partly outside: the outside reads as 0.
    const edge = m.readRegion({ x: 90, y: 70, width: 20, height: 20 });
    expect(edge[19 * 20 + 19]).toBe(0);
    m.applyPatch(rec.end(), 'undo');
    expect(m.getBounds()).toBeNull();
    // skipZero merges.
    m.writeRegion({ x: 0, y: 0, width: 2, height: 1 }, [255, 255]);
    m.writeRegion({ x: 0, y: 0, width: 2, height: 1 }, [0, 7], { skipZero: true });
    expect([m.getValue(0, 0), m.getValue(1, 0)]).toEqual([255, 7]);
  });
});
