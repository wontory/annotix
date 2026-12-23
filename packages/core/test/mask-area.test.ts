import { describe, expect, it } from 'vitest';
import { MaskData } from '../src';

const brute = (m: MaskData) => {
  let n = 0;
  m.forEachTile((_x, _y, d) => {
    for (const v of d) if (v) n++;
  });
  return n;
};

describe('MaskData.area', () => {
  it('counts painted pixels and follows edits, undo, translate, compaction', () => {
    const m = new MaskData({ width: 3000, height: 2000 }, { tileSize: 256 });
    expect(m.area()).toBe(0);
    m.paintCircle(400, 400, 120);
    const a = m.area();
    expect(a).toBe(brute(m));
    expect(a).toBeGreaterThan(Math.PI * 115 * 115);
    // A big fill makes uniform tiles: counted without decoding.
    m.paintPolygon([[0, 0, 1024, 0, 1024, 1024, 0, 1024]]);
    expect(m.area()).toBe(brute(m));
    const rec = m.record();
    m.paintStroke(1500, 100, 2900, 1900, 30, 0);
    m.paintStroke(1500, 1900, 2900, 100, 30);
    const patch = rec.end();
    expect(m.area()).toBe(brute(m));
    const edited = m.area();
    m.applyPatch(patch, 'undo');
    expect(m.area()).toBe(brute(m));
    m.applyPatch(patch, 'redo');
    expect(m.area()).toBe(edited);
    m.translate(37, -15);
    expect(m.area()).toBe(brute(m));
    m.compact(0);
    expect(m.area()).toBe(brute(m));
    m.clear();
    expect(m.area()).toBe(0);
  });
});

describe('big brush strokes', () => {
  it('paint whole tiles uniformly with the same pixels as row-by-row, undoable', () => {
    const size = { width: 3000, height: 2200 };
    // Tiles larger than the brush: the plain row-span path, as the reference.
    const ref = new MaskData(size, { tileSize: 4096 });
    const m = new MaskData(size, { tileSize: 128 });
    const rec = m.record();
    for (const t of [ref, m]) {
      t.paintStroke(200, 300, 2700, 1900, 420);
      t.paintCircle(2600, 400, 500);
      t.paintStroke(400, 1800, 2900, 2100, 300, 0); // eraser through both
    }
    const patch = rec.end();
    const all = { x: 0, y: 0, ...size };
    expect(m.readRegion(all)).toEqual(ref.readRegion(all));
    expect(m.area()).toBe(ref.area());
    // Most covered tiles stay solid: no raw buffers for them.
    expect(m.memory().uniformTiles).toBeGreaterThan(100);
    m.applyPatch(patch, 'undo');
    expect(m.area()).toBe(0);
  });
});

describe('bounds after strokes', () => {
  it('grow exactly while painting and shrink after erasing', () => {
    const size = { width: 4000, height: 3000 };
    const m = new MaskData(size, { tileSize: 128 });
    const scan = () => {
      const d = m.readRegion({ x: 0, y: 0, ...size });
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -1;
      let y1 = -1;
      for (let y = 0; y < size.height; y++)
        for (let x = 0; x < size.width; x++)
          if (d[y * size.width + x]) {
            x0 = Math.min(x0, x);
            y0 = Math.min(y0, y);
            x1 = Math.max(x1, x + 1);
            y1 = Math.max(y1, y + 1);
          }
      return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    };
    expect(m.getBounds()).toBeNull();
    m.paintCircle(900, 800, 300);
    expect(m.getBounds()).toEqual(scan());
    m.paintStroke(1000, 900, 3900, 2900, 450); // runs off the image edge
    expect(m.getBounds()).toEqual(scan());
    m.paintStroke(2500, 1500, 4000, 3000, 900, 0);
    expect(m.getBounds()).toEqual(scan());
  });
});

describe('area while painting', () => {
  it('stays exact when kept up to date stroke by stroke', () => {
    const m = new MaskData({ width: 5000, height: 4000 }, { tileSize: 128 });
    let seed = 3;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < 60; i++) {
      m.area(); // cached, so the next stroke updates it instead of recounting
      const r = 20 + rnd() * 700;
      const v = rnd() < 0.25 ? 0 : rnd() < 0.5 ? 255 : 128;
      if (rnd() < 0.3) m.paintCircle(rnd() * 5000, rnd() * 4000, r, v);
      else m.paintStroke(rnd() * 5000, rnd() * 4000, rnd() * 5000, rnd() * 4000, r, v);
      expect(m.area()).toBe(brute(m));
    }
  });
});

describe('continued strokes', () => {
  it('write only the new part and give the same pixels as full segments', () => {
    const size = { width: 3000, height: 2400 };
    for (const [radius, value] of [
      [3.5, 255],
      [40, 255],
      [380.25, 128],
      [900, 255],
    ] as const) {
      const full = new MaskData(size, { tileSize: 128 });
      const cont = new MaskData(size, { tileSize: 128 });
      full.paintCircle(1300, 1000, 500, 77); // something underneath
      cont.paintCircle(1300, 1000, 500, 77);
      let seed = 11;
      const rnd = () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
      };
      let last: [number, number] = [-50 + rnd() * 400, rnd() * 2400];
      full.paintCircle(last[0], last[1], radius, value);
      cont.paintCircle(last[0], last[1], radius, value);
      for (let i = 0; i < 80; i++) {
        const next: [number, number] = [
          last[0] + (rnd() - 0.3) * radius * 0.6 + 12,
          last[1] + (rnd() - 0.5) * radius * 0.6,
        ];
        full.paintStroke(last[0], last[1], next[0], next[1], radius, value);
        cont.paintStroke(last[0], last[1], next[0], next[1], radius, value, { continued: true });
        last = next;
      }
      // The eraser through it, continued too.
      full.paintStroke(0, 0, 3000, 2400, radius, 0);
      cont.paintCircle(0, 0, radius, 0);
      cont.paintStroke(0, 0, 1500, 1200, radius, 0, { continued: true });
      cont.paintStroke(1500, 1200, 3000, 2400, radius, 0, { continued: true });
      const all = { x: 0, y: 0, ...size };
      expect(cont.readRegion(all)).toEqual(full.readRegion(all));
      expect(cont.area()).toBe(brute(cont));
      expect(cont.getBounds()).toEqual(full.getBounds());
    }
  });
});
