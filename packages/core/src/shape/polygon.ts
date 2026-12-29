import polygonClipping from 'polygon-clipping';
import type { Polygon as PcPolygon } from 'polygon-clipping';

/**
 * Polygon fill rule used everywhere in Annotix (rendering, hit testing, masks, area):
 * the first ring is the outer boundary filled with the **nonzero** rule (so a pentagram
 * drawn with crossing edges is a filled star, like SVG/Canvas), and every other ring is a
 * hole subtracted from it.
 */
export type Rings = readonly (readonly number[])[];

/** Winding number of a flat ring around a point. */
export function windingNumber(ring: readonly number[], px: number, py: number): number {
  let winding = 0;
  const count = ring.length / 2;
  for (let i = 0, j = count - 1; i < count; j = i++) {
    const xj = ring[j * 2] ?? 0;
    const yj = ring[j * 2 + 1] ?? 0;
    const xi = ring[i * 2] ?? 0;
    const yi = ring[i * 2 + 1] ?? 0;
    if (yj <= py) {
      if (yi > py && (xi - xj) * (py - yj) - (px - xj) * (yi - yj) > 0) winding++;
    } else if (yi <= py && (xi - xj) * (py - yj) - (px - xj) * (yi - yj) < 0) winding--;
  }
  return winding;
}

export function pointInPolygon(rings: Rings, px: number, py: number): boolean {
  const outer = rings[0];
  if (!outer || windingNumber(outer, px, py) === 0) return false;
  for (let i = 1; i < rings.length; i++) {
    const hole = rings[i];
    if (hole && windingNumber(hole, px, py) !== 0) return false;
  }
  return true;
}

function segmentsCross(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
  const d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
  const d3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** Up to this many vertices a direct pair test with a box reject beats the sweep. */
const DIRECT_MAX = 128;

/**
 * True if any two non-adjacent edges of the ring cross. Small rings (most labels) are tested
 * pair by pair without allocating; larger ones use a sweep over x.
 */
export function ringSelfIntersects(ring: readonly number[]): boolean {
  const count = ring.length >> 1;
  if (count < 4) return false;
  const flat = ring;
  if (count <= DIRECT_MAX) {
    for (let i = 0; i < count - 2; i++) {
      const ax = flat[i * 2] ?? 0;
      const ay = flat[i * 2 + 1] ?? 0;
      const bx = flat[i * 2 + 2] ?? 0;
      const by = flat[i * 2 + 3] ?? 0;
      const loX = ax < bx ? ax : bx;
      const hiX = ax < bx ? bx : ax;
      const loY = ay < by ? ay : by;
      const hiY = ay < by ? by : ay;
      // Edge 0 and edge n-1 share vertex 0.
      for (let j = i + 2, last = i === 0 ? count - 1 : count; j < last; j++) {
        const j2 = j + 1 === count ? 0 : j + 1;
        const cx = flat[j * 2] ?? 0;
        const cy = flat[j * 2 + 1] ?? 0;
        const dx = flat[j2 * 2] ?? 0;
        const dy = flat[j2 * 2 + 1] ?? 0;
        if (
          (cx < loX && dx < loX) ||
          (cx > hiX && dx > hiX) ||
          (cy < loY && dy < loY) ||
          (cy > hiY && dy > hiY)
        )
          continue;
        if (segmentsCross(ax, ay, bx, by, cx, cy, dx, dy)) return true;
      }
    }
    return false;
  }
  const lo = new Float64Array(count);
  const hi = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const a = flat[i * 2] ?? 0;
    const b = flat[(i + 1 === count ? 0 : i + 1) * 2] ?? 0;
    lo[i] = a < b ? a : b;
    hi[i] = a < b ? b : a;
  }
  const order = new Uint32Array(count);
  for (let i = 0; i < count; i++) order[i] = i;
  order.sort((a, b) => (lo[a] ?? 0) - (lo[b] ?? 0));
  const active = new Int32Array(count);
  let activeCount = 0;
  for (let position = 0; position < count; position++) {
    const i = order[position] ?? 0;
    const left = lo[i] ?? 0;
    for (let k = activeCount - 1; k >= 0; k--)
      if ((hi[active[k] ?? 0] ?? 0) < left) active[k] = active[--activeCount] ?? 0;
    const i2 = i + 1 === count ? 0 : i + 1;
    for (let k = 0; k < activeCount; k++) {
      const j = active[k] ?? 0;
      const j2 = j + 1 === count ? 0 : j + 1;
      if (j === i2 || i === j2) continue; // adjacent edges share a vertex
      if (
        segmentsCross(
          flat[i * 2] ?? 0,
          flat[i * 2 + 1] ?? 0,
          flat[i2 * 2] ?? 0,
          flat[i2 * 2 + 1] ?? 0,
          flat[j * 2] ?? 0,
          flat[j * 2 + 1] ?? 0,
          flat[j2 * 2] ?? 0,
          flat[j2 * 2 + 1] ?? 0,
        )
      )
        return true;
    }
    active[activeCount++] = i;
  }
  return false;
}

/** Whether `resolvePolygon` would change anything (holes or crossing edges). */
export function polygonNeedsResolve(rings: Rings): boolean {
  return rings.length > 1 || (rings[0] !== undefined && ringSelfIntersects(rings[0]));
}

function toPc(ring: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < ring.length; i += 2) out.push([ring[i] ?? 0, ring[i + 1] ?? 0]);
  const first = out[0];
  if (first) out.push(first);
  return out;
}

function fromPc(ring: [number, number][]): number[] {
  const out: number[] = [];
  // polygon-clipping closes rings by repeating the first point; drop it.
  for (const [x, y] of ring.slice(0, -1)) out.push(x, y);
  return out;
}

/**
 * Splits a polygon into simple polygons (no crossing edges, holes inside their outer ring),
 * following the Annotix fill rule. Each result is `[outer, ...holes]`.
 * Returns the input as a single polygon when nothing needs resolving.
 */
export function resolvePolygon(rings: Rings): number[][][] {
  const outer = rings[0];
  if (!outer || outer.length < 6) return [];
  if (!polygonNeedsResolve(rings)) return [[outer.slice()]];
  try {
    const subject: PcPolygon = [toPc(outer)];
    const holes: PcPolygon[] = rings.slice(1).map((hole) => [toPc(hole)]);
    const result = holes.length
      ? polygonClipping.difference(subject, ...holes)
      : polygonClipping.union(subject);
    return result.map((poly) => poly.map(fromPc));
  } catch {
    // Degenerate input the clipper can't handle: fall back to the raw rings.
    return [rings.map((ring) => ring.slice())];
  }
}

/** Resolved simple pieces of a polygon in polygon-clipping form (Annotix fill rule). */
function toPcMulti(rings: Rings): PcPolygon[] {
  return resolvePolygon(rings).map((poly) => poly.map(toPc));
}

/**
 * Boolean ops on polygons (each `[outer, ...holes]`, flat rings), for merge/subtract tools.
 * Results are lists of simple polygons, ready to store as `PolygonShape`s. Self-crossing
 * inputs are first resolved with the same fill rule the renderer uses.
 */
export function polygonUnion(...polys: Rings[]): number[][][] {
  const [first, ...rest] = polys.flatMap(toPcMulti);
  if (!first) return [];
  return polygonClipping.union(first, ...rest).map((polygon) => polygon.map(fromPc));
}

export function polygonDifference(subject: Rings, ...clips: Rings[]): number[][][] {
  const subj = toPcMulti(subject);
  if (!subj.length) return [];
  const cl = clips.flatMap(toPcMulti);
  return polygonClipping.difference(subj, ...cl).map((polygon) => polygon.map(fromPc));
}

export function polygonIntersection(a: Rings, b: Rings): number[][][] {
  const pa = toPcMulti(a);
  const pb = toPcMulti(b);
  if (!pa.length || !pb.length) return [];
  return polygonClipping.intersection(pa, pb).map((polygon) => polygon.map(fromPc));
}

function ringArea(ring: readonly number[]): number {
  let a = 0;
  const count = ring.length / 2;
  for (let i = 0, j = count - 1; i < count; j = i++) {
    a += (ring[j * 2] ?? 0) * (ring[i * 2 + 1] ?? 0) - (ring[i * 2] ?? 0) * (ring[j * 2 + 1] ?? 0);
  }
  return Math.abs(a / 2);
}

/** Filled area in image px², following the Annotix fill rule. */
export function polygonArea(rings: Rings): number {
  let total = 0;
  for (const poly of resolvePolygon(rings)) {
    poly.forEach((ring, i) => {
      total += i === 0 ? ringArea(ring) : -ringArea(ring);
    });
  }
  return total;
}

/**
 * Horizontal spans [x0, x1, x0, x1, ...] (sorted, float) where row `py` is inside
 * the polygon under the Annotix fill rule. Used for rasterizing into masks.
 */
export function polygonRowSpans(rings: Rings, py: number): number[] {
  const outer = rings[0];
  if (!outer) return [];
  let spans = nonzeroSpans(outer, py);
  for (let i = 1; i < rings.length && spans.length; i++) {
    const hole = rings[i];
    if (hole) spans = subtractSpans(spans, nonzeroSpans(hole, py));
  }
  return spans;
}

function nonzeroSpans(ring: readonly number[], py: number): number[] {
  const xs: { x: number; direction: number }[] = [];
  const count = ring.length / 2;
  for (let i = 0, j = count - 1; i < count; j = i++) {
    const ay = ring[j * 2 + 1] ?? 0;
    const by = ring[i * 2 + 1] ?? 0;
    if (ay > py !== by > py) {
      const ax = ring[j * 2] ?? 0;
      const bx = ring[i * 2] ?? 0;
      xs.push({ x: ax + ((py - ay) * (bx - ax)) / (by - ay), direction: by > ay ? 1 : -1 });
    }
  }
  xs.sort((a, b) => a.x - b.x);
  const out: number[] = [];
  let winding = 0;
  let start = 0;
  for (const crossing of xs) {
    const was = winding;
    winding += crossing.direction;
    if (was === 0 && winding !== 0) start = crossing.x;
    else if (was !== 0 && winding === 0) out.push(start, crossing.x);
  }
  return out;
}

function subtractSpans(a: number[], b: number[]): number[] {
  if (!b.length) return a;
  const out: number[] = [];
  let j = 0;
  for (let i = 0; i < a.length; i += 2) {
    let from = a[i] ?? 0;
    const to = a[i + 1] ?? 0;
    while (j < b.length && (b[j + 1] ?? 0) <= from) j += 2;
    let k = j;
    while (k < b.length && (b[k] ?? 0) < to) {
      const bs = b[k] ?? 0;
      const be = b[k + 1] ?? 0;
      if (bs > from) out.push(from, bs);
      from = Math.max(from, be);
      k += 2;
    }
    if (from < to) out.push(from, to);
  }
  return out;
}
