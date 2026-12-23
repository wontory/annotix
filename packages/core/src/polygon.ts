import polygonClipping, { type Polygon as PcPolygon } from 'polygon-clipping';

/**
 * Polygon fill rule used everywhere in annotix (rendering, hit testing, masks, area):
 * the first ring is the outer boundary filled with the **nonzero** rule (so a pentagram
 * drawn with crossing edges is a filled star, like SVG/Canvas), and every other ring is a
 * hole subtracted from it.
 */
export type Rings = readonly (readonly number[])[];

/** Winding number of a flat ring around a point. */
export function windingNumber(ring: readonly number[], px: number, py: number): number {
  let w = 0;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xj = ring[j * 2] as number;
    const yj = ring[j * 2 + 1] as number;
    const xi = ring[i * 2] as number;
    const yi = ring[i * 2 + 1] as number;
    if (yj <= py) {
      if (yi > py && (xi - xj) * (py - yj) - (px - xj) * (yi - yj) > 0) w++;
    } else if (yi <= py && (xi - xj) * (py - yj) - (px - xj) * (yi - yj) < 0) w--;
  }
  return w;
}

export function pointInPolygon(rings: Rings, px: number, py: number): boolean {
  const outer = rings[0];
  if (!outer || windingNumber(outer, px, py) === 0) return false;
  for (let i = 1; i < rings.length; i++) {
    if (windingNumber(rings[i] as number[], px, py) !== 0) return false;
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
  const n = ring.length >> 1;
  if (n < 4) return false;
  const r = ring as number[];
  if (n <= DIRECT_MAX) {
    for (let i = 0; i < n - 2; i++) {
      const ax = r[i * 2] as number;
      const ay = r[i * 2 + 1] as number;
      const bx = r[i * 2 + 2] as number;
      const by = r[i * 2 + 3] as number;
      const loX = ax < bx ? ax : bx;
      const hiX = ax < bx ? bx : ax;
      const loY = ay < by ? ay : by;
      const hiY = ay < by ? by : ay;
      // Edge 0 and edge n-1 share vertex 0.
      for (let j = i + 2, last = i === 0 ? n - 1 : n; j < last; j++) {
        const j2 = j + 1 === n ? 0 : j + 1;
        const cx = r[j * 2] as number;
        const cy = r[j * 2 + 1] as number;
        const dx = r[j2 * 2] as number;
        const dy = r[j2 * 2 + 1] as number;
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
  const lo = new Float64Array(n);
  const hi = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = r[i * 2] as number;
    const b = r[(i + 1 === n ? 0 : i + 1) * 2] as number;
    lo[i] = a < b ? a : b;
    hi[i] = a < b ? b : a;
  }
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => (lo[a] as number) - (lo[b] as number));
  const active = new Int32Array(n);
  let m = 0;
  for (let o = 0; o < n; o++) {
    const i = order[o] as number;
    const l = lo[i] as number;
    for (let k = m - 1; k >= 0; k--)
      if ((hi[active[k] as number] as number) < l) active[k] = active[--m] as number;
    const i2 = i + 1 === n ? 0 : i + 1;
    for (let k = 0; k < m; k++) {
      const j = active[k] as number;
      const j2 = j + 1 === n ? 0 : j + 1;
      if (j === i2 || i === j2) continue; // adjacent edges share a vertex
      if (
        segmentsCross(
          r[i * 2] as number,
          r[i * 2 + 1] as number,
          r[i2 * 2] as number,
          r[i2 * 2 + 1] as number,
          r[j * 2] as number,
          r[j * 2 + 1] as number,
          r[j2 * 2] as number,
          r[j2 * 2 + 1] as number,
        )
      )
        return true;
    }
    active[m++] = i;
  }
  return false;
}

/** Whether `resolvePolygon` would change anything (holes or crossing edges). */
export const polygonNeedsResolve = (rings: Rings): boolean =>
  rings.length > 1 || (rings[0] !== undefined && ringSelfIntersects(rings[0]));

const toPc = (ring: readonly number[]): [number, number][] => {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < ring.length; i += 2) out.push([ring[i] as number, ring[i + 1] as number]);
  if (out.length) out.push(out[0] as [number, number]);
  return out;
};

const fromPc = (ring: [number, number][]): number[] => {
  const out: number[] = [];
  // polygon-clipping closes rings by repeating the first point; drop it.
  for (let i = 0; i < ring.length - 1; i++)
    out.push((ring[i] as [number, number])[0], (ring[i] as [number, number])[1]);
  return out;
};

/**
 * Splits a polygon into simple polygons (no crossing edges, holes inside their outer ring),
 * following the annotix fill rule. Each result is `[outer, ...holes]`.
 * Returns the input as a single polygon when nothing needs resolving.
 */
export function resolvePolygon(rings: Rings): number[][][] {
  const outer = rings[0];
  if (!outer || outer.length < 6) return [];
  if (!polygonNeedsResolve(rings)) return [[outer.slice()]];
  try {
    const subject: PcPolygon = [toPc(outer)];
    const holes: PcPolygon[] = rings.slice(1).map((h) => [toPc(h)]);
    const result = holes.length
      ? polygonClipping.difference(subject, ...holes)
      : polygonClipping.union(subject);
    return result.map((poly) => poly.map(fromPc));
  } catch {
    // Degenerate input the clipper can't handle: fall back to the raw rings.
    return [rings.map((r) => r.slice())];
  }
}

/** Resolved simple pieces of a polygon in polygon-clipping form (annotix fill rule). */
function toPcMulti(rings: Rings): PcPolygon[] {
  return resolvePolygon(rings).map((poly) => poly.map(toPc));
}

/**
 * Boolean ops on polygons (each `[outer, ...holes]`, flat rings), for merge/subtract tools.
 * Results are lists of simple polygons, ready to store as `PolygonShape`s. Self-crossing
 * inputs are first resolved with the same fill rule the renderer uses.
 */
export function polygonUnion(...polys: Rings[]): number[][][] {
  const parts = polys.flatMap(toPcMulti);
  if (!parts.length) return [];
  const [first, ...rest] = parts as [PcPolygon, ...PcPolygon[]];
  return polygonClipping.union(first, ...rest).map((p) => p.map(fromPc));
}

export function polygonDifference(subject: Rings, ...clips: Rings[]): number[][][] {
  const subj = toPcMulti(subject);
  if (!subj.length) return [];
  const cl = clips.flatMap(toPcMulti);
  return polygonClipping.difference(subj, ...cl).map((p) => p.map(fromPc));
}

export function polygonIntersection(a: Rings, b: Rings): number[][][] {
  const pa = toPcMulti(a);
  const pb = toPcMulti(b);
  if (!pa.length || !pb.length) return [];
  return polygonClipping.intersection(pa, pb).map((p) => p.map(fromPc));
}

function ringArea(ring: readonly number[]): number {
  let a = 0;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    a +=
      (ring[j * 2] as number) * (ring[i * 2 + 1] as number) -
      (ring[i * 2] as number) * (ring[j * 2 + 1] as number);
  }
  return Math.abs(a / 2);
}

/** Filled area in image px², following the annotix fill rule. */
export function polygonArea(rings: Rings): number {
  let total = 0;
  for (const poly of resolvePolygon(rings)) {
    total += ringArea(poly[0] as number[]);
    for (let i = 1; i < poly.length; i++) total -= ringArea(poly[i] as number[]);
  }
  return total;
}

/**
 * Horizontal spans [x0, x1, x0, x1, ...] (sorted, float) where row `py` is inside
 * the polygon under the annotix fill rule. Used for rasterising into masks.
 */
export function polygonRowSpans(rings: Rings, py: number): number[] {
  const outer = rings[0];
  if (!outer) return [];
  let spans = nonzeroSpans(outer, py);
  for (let i = 1; i < rings.length && spans.length; i++) {
    spans = subtractSpans(spans, nonzeroSpans(rings[i] as number[], py));
  }
  return spans;
}

function nonzeroSpans(ring: readonly number[], py: number): number[] {
  const xs: { x: number; d: number }[] = [];
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ay = ring[j * 2 + 1] as number;
    const by = ring[i * 2 + 1] as number;
    if (ay > py !== by > py) {
      const ax = ring[j * 2] as number;
      const bx = ring[i * 2] as number;
      xs.push({ x: ax + ((py - ay) * (bx - ax)) / (by - ay), d: by > ay ? 1 : -1 });
    }
  }
  xs.sort((a, b) => a.x - b.x);
  const out: number[] = [];
  let w = 0;
  let start = 0;
  for (const c of xs) {
    const was = w;
    w += c.d;
    if (was === 0 && w !== 0) start = c.x;
    else if (was !== 0 && w === 0) out.push(start, c.x);
  }
  return out;
}

function subtractSpans(a: number[], b: number[]): number[] {
  if (!b.length) return a;
  const out: number[] = [];
  let j = 0;
  for (let i = 0; i < a.length; i += 2) {
    let s = a[i] as number;
    const e = a[i + 1] as number;
    while (j < b.length && (b[j + 1] as number) <= s) j += 2;
    let k = j;
    while (k < b.length && (b[k] as number) < e) {
      const bs = b[k] as number;
      const be = b[k + 1] as number;
      if (bs > s) out.push(s, bs);
      s = Math.max(s, be);
      k += 2;
    }
    if (s < e) out.push(s, e);
  }
  return out;
}
