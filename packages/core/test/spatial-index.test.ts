import { describe, expect, it } from 'vitest';

import { SpatialIndex } from '../src';
import type { Rect } from '../src';
import { createRandom } from './helpers';

describe('SpatialIndex size tiers', () => {
  it('filters by minimum size and keeps everything findable', () => {
    const index = new SpatialIndex();
    const items = [0.5, 1, 3, 4, 7, 8, 100, 1000].map((size, i) => ({
      id: `s${size}`,
      bounds: { x: i * 2000, y: 0, width: size, height: size / 2 },
    }));
    index.load(items);
    const all = { x: -1, y: -1, width: 1_000_000, height: 1_000_000 };
    expect(index.search(all).sort()).toEqual(items.map((i) => i.id).sort());
    expect(index.search(all, 4).sort()).toEqual(['s4', 's7', 's8', 's100', 's1000'].sort());
    expect(index.search(all, 8).sort()).toEqual(['s8', 's100', 's1000'].sort());
    expect(index.search(all, 5000)).toEqual([]);

    // Moving to another tier on update.
    index.set('s0.5', { x: 0, y: 0, width: 50, height: 50 });
    expect(index.search(all, 40)).toContain('s0.5');
    index.delete('s1000');
    expect(index.search(all, 500)).toEqual([]);
    expect(index.size).toBe(7);
  });
});

describe('SpatialIndex static + dynamic', () => {
  it('matches brute force through loads, moves, deletes and compactions', () => {
    const random = createRandom(5);
    const box = () => {
      const width = random() < 0.1 ? random() * 5000 : random() * 50;
      return { x: random() * 10_000, y: random() * 10_000, width, height: random() * width };
    };
    const truth = new Map<string, Rect>();
    const index = new SpatialIndex();
    const items = Array.from({ length: 3000 }, (_, i) => ({ id: `a${i}`, bounds: box() }));
    index.load(items);
    for (const item of items) truth.set(item.id, item.bounds);
    const check = () => {
      for (let round = 0; round < 20; round++) {
        const area = {
          x: random() * 10_000,
          y: random() * 10_000,
          width: random() * 3000,
          height: random() * 3000,
        };
        const min = random() < 0.5 ? 0 : random() * 200;
        const want = [...truth]
          .filter(
            ([, bounds]) =>
              bounds.x <= area.x + area.width &&
              bounds.x + bounds.width >= area.x &&
              bounds.y <= area.y + area.height &&
              bounds.y + bounds.height >= area.y &&
              Math.max(bounds.width, bounds.height) >= min,
          )
          .map(([id]) => id)
          .sort();
        expect(index.search(area, min).sort()).toEqual(want);
      }
      expect(index.size).toBe(truth.size);
    };
    check();
    for (let round = 0; round < 4; round++) {
      // Moves and deletes enough to force static rebuilds.
      for (let i = 0; i < 1200; i++) {
        const id = `a${Math.floor(random() * 3000)}`;
        if (random() < 0.5) {
          index.delete(id);
          truth.delete(id);
        } else {
          const b = box();
          index.set(id, b);
          truth.set(id, b);
        }
      }
      check();
      for (const [id, bounds] of truth) {
        const got = index.get(id);
        // Stored as corners: width comes back as (x + w) - x.
        expect(got?.x).toBe(bounds.x);
        expect(got?.width).toBeCloseTo(bounds.width, 6);
      }
    }
  });

  it('rebuilds a tier with hundreds of thousands of moved entries', () => {
    const index = new SpatialIndex();
    const count = 300_000;
    const boxAt = (i: number): Rect => ({
      x: i % 1000,
      y: Math.floor(i / 1000),
      width: 1,
      height: 1,
    });
    index.load(Array.from({ length: count }, (_, i) => ({ id: `a${i}`, bounds: boxAt(i) })));
    for (let i = 0; i < count; i++) index.set(`a${i}`, boxAt(i));
    expect(index.size).toBe(count);
    expect(index.search({ x: 0.5, y: 0.5, width: 0.1, height: 0.1 })).toEqual(['a0']);
  });

  it('keeps the last of duplicate ids in a load', () => {
    const index = new SpatialIndex();
    index.load([
      { id: 'x', bounds: { x: 0, y: 0, width: 1, height: 1 } },
      { id: 'x', bounds: { x: 50, y: 50, width: 1, height: 1 } },
    ]);
    expect(index.size).toBe(1);
    expect(index.search({ x: 0, y: 0, width: 2, height: 2 })).toEqual([]);
    expect(index.search({ x: 49, y: 49, width: 3, height: 3 })).toEqual(['x']);
  });
});

describe('SpatialIndex', () => {
  it('searches, updates and deletes', () => {
    const index = new SpatialIndex();
    index.load([
      { id: 'a', bounds: { x: 0, y: 0, width: 10, height: 10 } },
      { id: 'b', bounds: { x: 100, y: 100, width: 10, height: 10 } },
    ]);
    expect(index.search({ x: 5, y: 5, width: 1, height: 1 })).toEqual(['a']);
    index.set('a', { x: 200, y: 200, width: 1, height: 1 });
    expect(index.search({ x: 5, y: 5, width: 1, height: 1 })).toEqual([]);
    index.delete('b');
    expect(index.size).toBe(1);
  });
});
