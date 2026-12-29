import { describe, expect, it } from 'vitest';

import { MaskData } from '../src';
import { createRandom } from './helpers';

const brute = (mask: MaskData) => {
  let count = 0;
  mask.forEachTile((_x, _y, data) => {
    for (const value of data) if (value) count++;
  });
  return count;
};

describe('MaskData.area', () => {
  it('counts painted pixels and follows edits, undo, translate, compaction', () => {
    const mask = new MaskData({ width: 3000, height: 2000 }, { tileSize: 256 });
    expect(mask.area()).toBe(0);
    mask.paintCircle(400, 400, 120);
    const a = mask.area();
    expect(a).toBe(brute(mask));
    expect(a).toBeGreaterThan(Math.PI * 115 * 115);
    // A big fill makes uniform tiles: counted without decoding.
    mask.paintPolygon([[0, 0, 1024, 0, 1024, 1024, 0, 1024]]);
    expect(mask.area()).toBe(brute(mask));
    const recorder = mask.record();
    mask.paintStroke(1500, 100, 2900, 1900, 30, 0);
    mask.paintStroke(1500, 1900, 2900, 100, 30);
    const patch = recorder.end();
    expect(mask.area()).toBe(brute(mask));
    const edited = mask.area();
    mask.applyPatch(patch, 'undo');
    expect(mask.area()).toBe(brute(mask));
    mask.applyPatch(patch, 'redo');
    expect(mask.area()).toBe(edited);
    mask.translate(37, -15);
    expect(mask.area()).toBe(brute(mask));
    mask.compact(0);
    expect(mask.area()).toBe(brute(mask));
    mask.clear();
    expect(mask.area()).toBe(0);
  });
});

describe('big brush strokes', () => {
  it('paints whole tiles uniformly with the same pixels as row-by-row, undoable', () => {
    const size = { width: 3000, height: 2200 };
    // Tiles larger than the brush: the plain row-span path, as the reference.
    const ref = new MaskData(size, { tileSize: 4096 });
    const mask = new MaskData(size, { tileSize: 128 });
    const recorder = mask.record();
    for (const data of [ref, mask]) {
      data.paintStroke(200, 300, 2700, 1900, 420);
      data.paintCircle(2600, 400, 500);
      data.paintStroke(400, 1800, 2900, 2100, 300, 0); // eraser through both
    }
    const patch = recorder.end();
    const all = { x: 0, y: 0, ...size };
    expect(mask.readRegion(all)).toEqual(ref.readRegion(all));
    expect(mask.area()).toBe(ref.area());
    // Most covered tiles stay solid: no raw buffers for them.
    expect(mask.memory().uniformTiles).toBeGreaterThan(100);
    mask.applyPatch(patch, 'undo');
    expect(mask.area()).toBe(0);
  });
});

describe('bounds after strokes', () => {
  it('grows exactly while painting and shrinks after erasing', () => {
    const size = { width: 4000, height: 3000 };
    const mask = new MaskData(size, { tileSize: 128 });
    const scan = () => {
      const data = mask.readRegion({ x: 0, y: 0, ...size });
      let x0 = Number.POSITIVE_INFINITY;
      let y0 = Number.POSITIVE_INFINITY;
      let x1 = -1;
      let y1 = -1;
      for (let y = 0; y < size.height; y++) {
        for (let x = 0; x < size.width; x++) {
          if (data[y * size.width + x]) {
            x0 = Math.min(x0, x);
            y0 = Math.min(y0, y);
            x1 = Math.max(x1, x + 1);
            y1 = Math.max(y1, y + 1);
          }
        }
      }
      return x1 < 0 ? undefined : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    };
    expect(mask.getBounds()).toBeUndefined();
    mask.paintCircle(900, 800, 300);
    expect(mask.getBounds()).toEqual(scan());
    mask.paintStroke(1000, 900, 3900, 2900, 450); // runs off the image edge
    expect(mask.getBounds()).toEqual(scan());
    mask.paintStroke(2500, 1500, 4000, 3000, 900, 0);
    expect(mask.getBounds()).toEqual(scan());
  });
});

describe('area while painting', () => {
  it('stays exact when kept up to date stroke by stroke', () => {
    const mask = new MaskData({ width: 2500, height: 2000 }, { tileSize: 64 });
    const random = createRandom(3);
    for (let i = 0; i < 60; i++) {
      mask.area(); // cached, so the next stroke updates it instead of recounting
      const radius = 10 + random() * 350;
      const value = random() < 0.25 ? 0 : random() < 0.5 ? 255 : 128;
      if (random() < 0.3) mask.paintCircle(random() * 2500, random() * 2000, radius, value);
      else
        mask.paintStroke(
          random() * 2500,
          random() * 2000,
          random() * 2500,
          random() * 2000,
          radius,
          value,
        );
      expect(mask.area()).toBe(brute(mask));
    }
  });
});

describe('continued strokes', () => {
  it('writes only the new part and gives the same pixels as full segments', () => {
    const size = { width: 3000, height: 2400 };
    for (const [radius, value] of [
      [3.5, 255],
      [40, 255],
      [380.25, 128],
      [900, 255],
    ] as const) {
      const full = new MaskData(size, { tileSize: 128 });
      const continued = new MaskData(size, { tileSize: 128 });
      full.paintCircle(1300, 1000, 500, 77); // something underneath
      continued.paintCircle(1300, 1000, 500, 77);
      const random = createRandom(11);
      let last: [number, number] = [-50 + random() * 400, random() * 2400];
      full.paintCircle(last[0], last[1], radius, value);
      continued.paintCircle(last[0], last[1], radius, value);
      for (let i = 0; i < 80; i++) {
        const next: [number, number] = [
          last[0] + (random() - 0.3) * radius * 0.6 + 12,
          last[1] + (random() - 0.5) * radius * 0.6,
        ];
        full.paintStroke(last[0], last[1], next[0], next[1], radius, value);
        continued.paintStroke(last[0], last[1], next[0], next[1], radius, value, {
          continued: true,
        });
        last = next;
      }
      // The eraser through it, continued too.
      full.paintStroke(0, 0, 3000, 2400, radius, 0);
      continued.paintCircle(0, 0, radius, 0);
      continued.paintStroke(0, 0, 1500, 1200, radius, 0, { continued: true });
      continued.paintStroke(1500, 1200, 3000, 2400, radius, 0, { continued: true });
      const all = { x: 0, y: 0, ...size };
      expect(continued.readRegion(all)).toEqual(full.readRegion(all));
      expect(continued.area()).toBe(brute(continued));
      expect(continued.getBounds()).toEqual(full.getBounds());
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
    for (const value of mask.readTile(0, 0) ?? []) if (value) count++;
    expect(mask.area()).toBe(count);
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

describe('area of edge tiles', () => {
  it('does not count the padding outside the image', () => {
    const mask = new MaskData({ width: 100, height: 100 }, { tileSize: 64 });
    mask.setTile(1, 1, new Uint8Array(64 * 64).fill(255));
    expect(mask.area()).toBe(36 * 36);
    // A uniform edge tile gets its padding filled once it is decompressed.
    mask.paintPolygon([[0, 0, 100, 0, 100, 100, 0, 100]]);
    mask.getTile(1, 1);
    mask.writeRegion({ x: 64, y: 64, width: 1, height: 1 }, [0]);
    expect(mask.area()).toBe(100 * 100 - 1);
  });
});
