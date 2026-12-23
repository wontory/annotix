import { describe, expect, it } from 'vitest';
import { type Rect, SpatialIndex } from '../src';

describe('SpatialIndex size tiers', () => {
  it('filters by minimum size and keeps everything findable', () => {
    const idx = new SpatialIndex();
    const items = [0.5, 1, 3, 4, 7, 8, 100, 1000].map((s, i) => ({
      id: `s${s}`,
      bounds: { x: i * 2000, y: 0, width: s, height: s / 2 },
    }));
    idx.load(items);
    const all = { x: -1, y: -1, width: 1e6, height: 1e6 };
    expect(idx.search(all).sort()).toEqual(items.map((i) => i.id).sort());
    expect(idx.search(all, 4).sort()).toEqual(['s4', 's7', 's8', 's100', 's1000'].sort());
    expect(idx.search(all, 8).sort()).toEqual(['s8', 's100', 's1000'].sort());
    expect(idx.search(all, 5000)).toEqual([]);

    // Moving to another tier on update.
    idx.set('s0.5', { x: 0, y: 0, width: 50, height: 50 });
    expect(idx.search(all, 40)).toContain('s0.5');
    idx.delete('s1000');
    expect(idx.search(all, 500)).toEqual([]);
    expect(idx.size).toBe(7);
  });
});

describe('SpatialIndex static + dynamic', () => {
  it('matches brute force through loads, moves, deletes and compactions', () => {
    let seed = 5;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const box = () => {
      const w = rnd() < 0.1 ? rnd() * 5000 : rnd() * 50;
      return { x: rnd() * 10000, y: rnd() * 10000, width: w, height: rnd() * w };
    };
    const truth = new Map<string, Rect>();
    const idx = new SpatialIndex();
    const items = Array.from({ length: 3000 }, (_, i) => ({ id: `a${i}`, bounds: box() }));
    idx.load(items);
    for (const item of items) truth.set(item.id, item.bounds);
    const check = () => {
      for (let q = 0; q < 20; q++) {
        const r = { x: rnd() * 10000, y: rnd() * 10000, width: rnd() * 3000, height: rnd() * 3000 };
        const min = rnd() < 0.5 ? 0 : rnd() * 200;
        const want = [...truth]
          .filter(
            ([, b]) =>
              b.x <= r.x + r.width &&
              b.x + b.width >= r.x &&
              b.y <= r.y + r.height &&
              b.y + b.height >= r.y &&
              Math.max(b.width, b.height) >= min,
          )
          .map(([id]) => id)
          .sort();
        expect(idx.search(r, min).sort()).toEqual(want);
      }
      expect(idx.size).toBe(truth.size);
    };
    check();
    for (let round = 0; round < 4; round++) {
      // Moves and deletes enough to force static rebuilds.
      for (let i = 0; i < 1200; i++) {
        const id = `a${Math.floor(rnd() * 3000)}`;
        if (rnd() < 0.5) {
          idx.delete(id);
          truth.delete(id);
        } else {
          const b = box();
          idx.set(id, b);
          truth.set(id, b);
        }
      }
      check();
      for (const [id, b] of truth) {
        const got = idx.get(id) as Rect;
        // Stored as corners: width comes back as (x + w) - x.
        expect(got.x).toBe(b.x);
        expect(got.width).toBeCloseTo(b.width, 6);
      }
    }
  });

  it('keeps the last of duplicate ids in a load', () => {
    const idx = new SpatialIndex();
    idx.load([
      { id: 'x', bounds: { x: 0, y: 0, width: 1, height: 1 } },
      { id: 'x', bounds: { x: 50, y: 50, width: 1, height: 1 } },
    ]);
    expect(idx.size).toBe(1);
    expect(idx.search({ x: 0, y: 0, width: 2, height: 2 })).toEqual([]);
    expect(idx.search({ x: 49, y: 49, width: 3, height: 3 })).toEqual(['x']);
  });
});
