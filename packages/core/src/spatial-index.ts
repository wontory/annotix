import Flatbush from 'flatbush';
import RBush from 'rbush';
import type { Rect } from './types';

interface Entry {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  id: string;
  tier: number;
  /** Slot in the tier's static tree, or -1 when the entry lives in the dynamic one. */
  slot: number;
}

const TIERS = 40;

/** Size tier of a box: floor(log2(longest side)), so tier t holds sizes in [2^t, 2^(t+1)). */
function tierOf(e: { minX: number; minY: number; maxX: number; maxY: number }): number {
  const size = Math.max(e.maxX - e.minX, e.maxY - e.minY);
  return size < 1 ? 0 : Math.min(TIERS - 1, Math.floor(Math.log2(size)));
}

/**
 * Bulk-loaded entries: a packed Hilbert R-tree (Flatbush), built in one pass from typed
 * arrays: several times faster to build than an R-tree and a fraction of the memory.
 * It can't change, so removed entries are only flagged.
 */
interface Static {
  tree: Flatbush;
  entries: Entry[];
  dead: Uint8Array;
  deadCount: number;
}

interface Tier {
  fixed: Static | null;
  /** Entries added or changed after the last bulk load. */
  dynamic: RBush<Entry> | null;
}

/**
 * Spatial index keyed by id. Bulk loads go into a static packed tree; later inserts and
 * moves go into a dynamic R-tree; queries ask both. A static tree with more than half of
 * its entries removed is rebuilt from what is left.
 *
 * Entries are split into one index per size tier, so "everything here at least N px big"
 * (labels, decorators) only touches the tiers that can contain such boxes — at an overview
 * with 100k tiny annotations on screen that query stays almost free.
 */
export class SpatialIndex {
  private tiers: (Tier | undefined)[] = [];
  private entries = new Map<string, Entry>();

  get size(): number {
    return this.entries.size;
  }

  private tier(t: number): Tier {
    let tier = this.tiers[t];
    if (!tier) {
      tier = { fixed: null, dynamic: null };
      this.tiers[t] = tier;
    }
    return tier;
  }

  /** Replaces everything. Builds static trees, much faster than inserting one by one. */
  load(items: Iterable<{ id: string; bounds: Rect }>): void {
    this.clear();
    const lists: Entry[][] = [];
    for (const { id, bounds } of items) {
      const old = this.entries.get(id);
      if (old) old.slot = -2; // a later duplicate wins
      const e = toEntry(id, bounds);
      this.entries.set(id, e);
      let list = lists[e.tier];
      if (!list) {
        list = [];
        lists[e.tier] = list;
      }
      list.push(e);
    }
    lists.forEach((list, t) => {
      if (list) this.tier(t).fixed = buildStatic(list.filter((e) => e.slot !== -2));
    });
  }

  set(id: string, bounds: Rect): void {
    this.delete(id);
    const e = toEntry(id, bounds);
    this.entries.set(id, e);
    const tier = this.tier(e.tier);
    tier.dynamic ??= new RBush<Entry>();
    tier.dynamic.insert(e);
  }

  delete(id: string): boolean {
    const old = this.entries.get(id);
    if (!old) return false;
    this.entries.delete(id);
    const tier = this.tiers[old.tier];
    if (!tier) return true;
    if (old.slot < 0) {
      tier.dynamic?.remove(old);
      return true;
    }
    const f = tier.fixed;
    if (!f) return true;
    f.dead[old.slot] = 1;
    f.deadCount++;
    if (f.deadCount * 2 > f.entries.length) this.compactTier(tier);
    return true;
  }

  /** Rebuilds a tier's static tree from its live entries (static and dynamic). */
  private compactTier(tier: Tier): void {
    const live: Entry[] = [];
    const f = tier.fixed;
    if (f)
      for (let i = 0; i < f.entries.length; i++) if (!f.dead[i]) live.push(f.entries[i] as Entry);
    if (tier.dynamic) live.push(...tier.dynamic.all());
    tier.dynamic = null;
    tier.fixed = live.length ? buildStatic(live) : null;
  }

  /** Box around every entry, or null when empty. */
  extent(): Rect | null {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const tier of this.tiers) {
      if (!tier) continue;
      const f = tier.fixed;
      if (f) {
        x0 = Math.min(x0, f.tree.minX);
        y0 = Math.min(y0, f.tree.minY);
        x1 = Math.max(x1, f.tree.maxX);
        y1 = Math.max(y1, f.tree.maxY);
      }
      const d = tier.dynamic?.toJSON() as
        | { minX: number; minY: number; maxX: number; maxY: number; children: unknown[] }
        | undefined;
      if (d?.children.length) {
        x0 = Math.min(x0, d.minX);
        y0 = Math.min(y0, d.minY);
        x1 = Math.max(x1, d.maxX);
        y1 = Math.max(y1, d.maxY);
      }
    }
    return x0 <= x1 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
  }

  get(id: string): Rect | undefined {
    const e = this.entries.get(id);
    return e && { x: e.minX, y: e.minY, width: e.maxX - e.minX, height: e.maxY - e.minY };
  }

  /** Ids whose box intersects `r`, optionally only those with a side of at least `minSize`. */
  search(r: Rect, minSize = 0): string[] {
    const out: string[] = [];
    this.visit(r, minSize, (id) => {
      out.push(id);
    });
    return out;
  }

  /**
   * Calls `fn` with the id and box (minX, minY, maxX, maxY) of every entry intersecting `r`,
   * without building an array. Order is unspecified.
   */
  visit(
    r: Rect,
    minSize: number,
    fn: (id: string, minX: number, minY: number, maxX: number, maxY: number) => void,
  ): void {
    const x0 = r.x;
    const y0 = r.y;
    const x1 = r.x + r.width;
    const y1 = r.y + r.height;
    const q = { minX: x0, minY: y0, maxX: x1, maxY: y1 };
    for (let t = 0; t < this.tiers.length; t++) {
      const tier = this.tiers[t];
      if (!tier || 2 ** (t + 1) <= minSize) continue;
      const exact = t > 0 && 2 ** t >= minSize;
      const f = tier.fixed;
      if (f) {
        const { entries, dead } = f;
        f.tree.search(x0, y0, x1, y1, (i, a, b, c, d) => {
          if (!dead[i] && (exact || Math.max(c - a, d - b) >= minSize))
            fn((entries[i] as Entry).id, a, b, c, d);
          return false;
        });
      }
      if (tier.dynamic)
        for (const e of tier.dynamic.search(q))
          if (exact || Math.max(e.maxX - e.minX, e.maxY - e.minY) >= minSize)
            fn(e.id, e.minX, e.minY, e.maxX, e.maxY);
    }
  }

  clear(): void {
    this.tiers = [];
    this.entries.clear();
  }
}

function buildStatic(list: Entry[]): Static {
  const tree = new Flatbush(list.length);
  for (let i = 0; i < list.length; i++) {
    const e = list[i] as Entry;
    e.slot = i;
    tree.add(e.minX, e.minY, e.maxX, e.maxY);
  }
  tree.finish();
  return { tree, entries: list, dead: new Uint8Array(list.length), deadCount: 0 };
}

function toEntry(id: string, b: Rect): Entry {
  const e = {
    id,
    minX: b.x,
    minY: b.y,
    maxX: b.x + b.width,
    maxY: b.y + b.height,
    tier: 0,
    slot: -1,
  };
  e.tier = tierOf(e);
  return e;
}
