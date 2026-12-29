import Flatbush from 'flatbush';
import RBush from 'rbush';

import type { Rect } from '../types';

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
function tierOf(box: { minX: number; minY: number; maxX: number; maxY: number }): number {
  const size = Math.max(box.maxX - box.minX, box.maxY - box.minY);
  return size < 1 ? 0 : Math.min(TIERS - 1, Math.floor(Math.log2(size)));
}

/**
 * Bulk-loaded entries: a packed Hilbert R-tree (Flatbush), built in one pass from typed
 * arrays. It builds several times faster than an R-tree and takes a fraction of the memory.
 * It cannot change, so removed entries are only flagged.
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
 * with 100K tiny annotations on screen that query stays almost free.
 */
export class SpatialIndex {
  private tiers: (Tier | undefined)[] = [];
  private readonly entries = new Map<string, Entry>();

  get size(): number {
    return this.entries.size;
  }

  private tier(index: number): Tier {
    let tier = this.tiers[index];
    if (!tier) {
      tier = { fixed: null, dynamic: null };
      this.tiers[index] = tier;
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
      const entry = toEntry(id, bounds);
      this.entries.set(id, entry);
      let list = lists[entry.tier];
      if (!list) {
        list = [];
        lists[entry.tier] = list;
      }
      list.push(entry);
    }
    lists.forEach((list, index) => {
      if (list) this.tier(index).fixed = buildStatic(list.filter((entry) => entry.slot !== -2));
    });
  }

  set(id: string, bounds: Rect): void {
    this.delete(id);
    const entry = toEntry(id, bounds);
    this.entries.set(id, entry);
    const tier = this.tier(entry.tier);
    tier.dynamic ??= new RBush<Entry>();
    tier.dynamic.insert(entry);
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
    const fixed = tier.fixed;
    if (!fixed) return true;
    fixed.dead[old.slot] = 1;
    fixed.deadCount++;
    if (fixed.deadCount * 2 > fixed.entries.length) this.compactTier(tier);
    return true;
  }

  /** Rebuilds a tier's static tree from its live entries (static and dynamic). */
  private compactTier(tier: Tier): void {
    const fixed = tier.fixed;
    const live = fixed ? fixed.entries.filter((entry, i) => !fixed.dead[i]) : [];
    // One by one: spreading a big tier into `push` overflows the stack.
    if (tier.dynamic) for (const entry of tier.dynamic.all()) live.push(entry);
    tier.dynamic = null;
    tier.fixed = live.length > 0 ? buildStatic(live) : null;
  }

  /** Box around every entry, or undefined when empty. */
  extent(): Rect | undefined {
    let x0 = Number.POSITIVE_INFINITY;
    let y0 = Number.POSITIVE_INFINITY;
    let x1 = Number.NEGATIVE_INFINITY;
    let y1 = Number.NEGATIVE_INFINITY;
    for (const tier of this.tiers) {
      if (!tier) continue;
      const fixed = tier.fixed;
      if (fixed) {
        x0 = Math.min(x0, fixed.tree.minX);
        y0 = Math.min(y0, fixed.tree.minY);
        x1 = Math.max(x1, fixed.tree.maxX);
        y1 = Math.max(y1, fixed.tree.maxY);
      }
      const root:
        | { minX: number; minY: number; maxX: number; maxY: number; children: unknown[] }
        | undefined = tier.dynamic?.toJSON();
      if (root && root.children.length > 0) {
        x0 = Math.min(x0, root.minX);
        y0 = Math.min(y0, root.minY);
        x1 = Math.max(x1, root.maxX);
        y1 = Math.max(y1, root.maxY);
      }
    }
    return x0 <= x1 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : undefined;
  }

  get(id: string): Rect | undefined {
    const entry = this.entries.get(id);
    return (
      entry && {
        x: entry.minX,
        y: entry.minY,
        width: entry.maxX - entry.minX,
        height: entry.maxY - entry.minY,
      }
    );
  }

  /** Ids whose box intersects `rect`, optionally only those with a side of at least `minSize`. */
  search(rect: Rect, minSize = 0): string[] {
    const out: string[] = [];
    this.visit(rect, minSize, (id) => {
      out.push(id);
    });
    return out;
  }

  /**
   * Calls `fn` with the id and box (minX, minY, maxX, maxY) of every entry intersecting `rect`,
   * without building an array. Order is unspecified.
   */
  visit(
    rect: Rect,
    minSize: number,
    fn: (id: string, minX: number, minY: number, maxX: number, maxY: number) => void,
  ): void {
    const x0 = rect.x;
    const y0 = rect.y;
    const x1 = rect.x + rect.width;
    const y1 = rect.y + rect.height;
    const area = { minX: x0, minY: y0, maxX: x1, maxY: y1 };
    for (let index = 0; index < this.tiers.length; index++) {
      const tier = this.tiers[index];
      if (!tier || 2 ** (index + 1) <= minSize) continue;
      const exact = index > 0 && 2 ** index >= minSize;
      const fixed = tier.fixed;
      if (fixed) {
        const { entries, dead } = fixed;
        fixed.tree.search(x0, y0, x1, y1, (i, minX, minY, maxX, maxY) => {
          const entry = entries[i];
          if (entry && !dead[i] && (exact || Math.max(maxX - minX, maxY - minY) >= minSize))
            fn(entry.id, minX, minY, maxX, maxY);
          return false;
        });
      }
      if (tier.dynamic) {
        for (const entry of tier.dynamic.search(area)) {
          if (exact || Math.max(entry.maxX - entry.minX, entry.maxY - entry.minY) >= minSize)
            fn(entry.id, entry.minX, entry.minY, entry.maxX, entry.maxY);
        }
      }
    }
  }

  clear(): void {
    this.tiers = [];
    this.entries.clear();
  }
}

function buildStatic(list: Entry[]): Static {
  const tree = new Flatbush(list.length);
  let slot = 0;
  for (const entry of list) {
    entry.slot = slot;
    slot++;
    tree.add(entry.minX, entry.minY, entry.maxX, entry.maxY);
  }
  tree.finish();
  return { tree, entries: list, dead: new Uint8Array(list.length), deadCount: 0 };
}

function toEntry(id: string, bounds: Rect): Entry {
  const entry = {
    id,
    minX: bounds.x,
    minY: bounds.y,
    maxX: bounds.x + bounds.width,
    maxY: bounds.y + bounds.height,
    tier: 0,
    slot: -1,
  };
  entry.tier = tierOf(entry);
  return entry;
}
