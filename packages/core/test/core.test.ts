import { describe, expect, it } from 'vitest';
import {
  downsampleTile,
  ellipseBounds,
  hitBBox,
  hitPolygon,
  imageToScreen,
  MaskData,
  SpatialIndex,
  screenToImage,
  simplifyFlat,
  visibleImageBounds,
} from '../src';

describe('transform', () => {
  const t = { x: 120, y: -40, scale: 0.37, rotation: 0.6 };
  it('round-trips image ↔ screen', () => {
    const [sx, sy] = imageToScreen(t, 10_000, 54_321);
    const [ix, iy] = screenToImage(t, sx, sy);
    expect(ix).toBeCloseTo(10_000, 6);
    expect(iy).toBeCloseTo(54_321, 6);
  });
  it('visible bounds without rotation', () => {
    const b = visibleImageBounds(
      { x: -100, y: -50, scale: 2, rotation: 0 },
      { width: 800, height: 600 },
    );
    expect(b).toEqual({ x: 50, y: 25, width: 400, height: 300 });
  });
});

describe('geometry', () => {
  it('hits rotated boxes', () => {
    const box = {
      type: 'bbox' as const,
      x: 0,
      y: 0,
      width: 100,
      height: 10,
      rotation: Math.PI / 2,
    };
    expect(hitBBox(box, 50, 40, 0)).toBe(true);
    expect(hitBBox(box, 95, 5, 0)).toBe(false);
  });
  it('excludes polygon holes', () => {
    const p = {
      type: 'polygon' as const,
      rings: [
        [0, 0, 10, 0, 10, 10, 0, 10],
        [4, 4, 6, 4, 6, 6, 4, 6],
      ],
    };
    expect(hitPolygon(p, 2, 2, 0)).toBe(true);
    expect(hitPolygon(p, 5, 5, 0)).toBe(false);
  });
  it('bounds of a rotated ellipse', () => {
    const b = ellipseBounds({
      type: 'ellipse',
      cx: 0,
      cy: 0,
      rx: 10,
      ry: 2,
      rotation: Math.PI / 2,
    });
    expect(b.width).toBeCloseTo(4);
    expect(b.height).toBeCloseTo(20);
  });
  it('simplifies collinear points', () => {
    expect(simplifyFlat([0, 0, 1, 0, 2, 0, 3, 0], 0.1)).toEqual([0, 0, 3, 0]);
  });
});

describe('SpatialIndex', () => {
  it('searches, updates and deletes', () => {
    const idx = new SpatialIndex();
    idx.load([
      { id: 'a', bounds: { x: 0, y: 0, width: 10, height: 10 } },
      { id: 'b', bounds: { x: 100, y: 100, width: 10, height: 10 } },
    ]);
    expect(idx.search({ x: 5, y: 5, width: 1, height: 1 })).toEqual(['a']);
    idx.set('a', { x: 200, y: 200, width: 1, height: 1 });
    expect(idx.search({ x: 5, y: 5, width: 1, height: 1 })).toEqual([]);
    idx.delete('b');
    expect(idx.size).toBe(1);
  });
});

describe('MaskData', () => {
  it('only allocates touched tiles on a huge image', () => {
    const m = new MaskData({ width: 200_000, height: 200_000 });
    m.paintCircle(100_000, 100_000, 10);
    expect(m.tileCount).toBe(1);
    const t = m.getTile(195, 195);
    expect(t?.[(100_000 - 195 * 512) * 512 + (100_000 - 195 * 512)]).toBe(255);
  });
  it('paints across tile borders and reports dirty regions', () => {
    const m = new MaskData({ width: 2048, height: 2048 });
    const seen: number[] = [];
    m.onChange((d) => seen.push(d.length));
    m.paintStroke(500, 500, 530, 500, 8);
    expect(m.tileCount).toBe(2);
    expect(seen).toEqual([2]);
  });
  it('fills polygons with holes', () => {
    const m = new MaskData({ width: 100, height: 100 }, { tileSize: 100 });
    m.paintPolygon([
      [0, 0, 20, 0, 20, 20, 0, 20],
      [5, 5, 15, 5, 15, 15, 5, 15],
    ]);
    const t = m.getTile(0, 0) as Uint8Array;
    expect(t[2 * 100 + 2]).toBe(255);
    expect(t[10 * 100 + 10]).toBe(0);
    expect(t[25 * 100 + 25]).toBe(0);
  });
  it('records patches for undo/redo', () => {
    const m = new MaskData({ width: 1024, height: 1024 });
    const rec = m.record();
    m.paintCircle(100, 100, 5);
    m.paintCircle(102, 100, 5);
    const patch = rec.end();
    expect(patch.tiles).toHaveLength(1);
    m.applyPatch(patch, 'undo');
    expect(m.tileCount).toBe(0);
    m.applyPatch(patch, 'redo');
    expect(m.getTile(0, 0)?.[100 * 512 + 100]).toBe(255);
  });
  it('downsamples with max pooling', () => {
    const tile = new Uint8Array(8 * 8);
    tile[9] = 200;
    const d = downsampleTile(tile, 8, 4);
    expect([...d]).toEqual([200, 0, 0, 0]);
  });
});
