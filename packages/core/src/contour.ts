import { simplifyFlat } from './geometry';
import type { MaskData } from './mask';
import { pointInPolygon } from './polygon';
import type { Rect } from './types';

export interface MaskToPolygonsOptions {
  /** Only pixels equal to this value count as inside. Default: any value above `threshold`. */
  value?: number;
  /** Pixels with a value above this count as inside (ignored when `value` is set). Default 0. */
  threshold?: number;
  /**
   * Douglas–Peucker tolerance in image px applied to every ring. 0 keeps the exact pixel
   * staircase. Default 1 (turns pixel staircases into straight edges, stays within a pixel).
   */
  simplify?: number;
  /** Drop polygons and holes covering fewer pixels than this. Default 0. */
  minArea?: number;
  /** Only trace inside this image rect (clipped to the mask bounds). */
  region?: Rect;
}

/**
 * Outlines of a mask as polygons: `[outer, ...holes][]`, each ring a flat [x, y, ...] list in
 * image px along pixel edges (outer clockwise in y-down, holes counter-clockwise).
 * Foreground is 8-connected, like OpenCV's findContours: diagonal pixels belong to one polygon.
 *
 * Cost: one byte per pixel of the traced area (the mask bounds, or `region`), plus a pass over it.
 */
export function maskToPolygons(mask: MaskData, options: MaskToPolygonsOptions = {}): number[][][] {
  let bounds = mask.getBounds();
  if (!bounds) return [];
  if (options.region) {
    const rect = options.region;
    const x0 = Math.max(bounds.x, Math.floor(rect.x));
    const y0 = Math.max(bounds.y, Math.floor(rect.y));
    const x1 = Math.min(bounds.x + bounds.width, Math.ceil(rect.x + rect.width));
    const y1 = Math.min(bounds.y + bounds.height, Math.ceil(rect.y + rect.height));
    if (x1 <= x0 || y1 <= y0) return [];
    bounds = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  }
  const W = bounds.width;
  const H = bounds.height;
  // bit 0: inside, bit 1: top edge already traced.
  const g = new Uint8Array(W * H);
  const { value, threshold = 0 } = options;
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++)
    lut[v] = (value !== undefined ? v === value : v > threshold) ? 1 : 0;

  const tileSize = mask.tileSize;
  for (
    let ty = Math.floor(bounds.y / tileSize);
    ty <= Math.floor((bounds.y + H - 1) / tileSize);
    ty++
  )
    for (
      let tx = Math.floor(bounds.x / tileSize);
      tx <= Math.floor((bounds.x + W - 1) / tileSize);
      tx++
    ) {
      if (!mask.hasTile(tx, ty)) continue;
      const box = mask.tileBounds(tx, ty);
      const x0 = Math.max(box.x, bounds.x);
      const x1 = Math.min(box.x + box.width, bounds.x + W);
      const y0 = Math.max(box.y, bounds.y);
      const y1 = Math.min(box.y + box.height, bounds.y + H);
      const fill = mask.tileFill(tx, ty);
      if (fill !== undefined) {
        if (!lut[fill]) continue;
        for (let y = y0; y < y1; y++)
          g.fill(1, (y - bounds.y) * W + x0 - bounds.x, (y - bounds.y) * W + x1 - bounds.x);
        continue;
      }
      const data = mask.readTile(tx, ty);
      if (!data) continue;
      for (let y = y0; y < y1; y++) {
        const src = (y - box.y) * tileSize - box.x;
        const dst = (y - bounds.y) * W - bounds.x;
        for (let x = x0; x < x1; x++) g[dst + x] = lut[data[src + x] ?? 0] ?? 0;
      }
    }

  return tracePolygons(g, W, H, bounds.x, bounds.y, options);
}

export interface BitmapToPolygonsOptions {
  /** Pixels above this count as inside. Default 0. */
  threshold?: number;
  /** Douglas–Peucker tolerance in output units (after `scale`). Default 1. */
  simplify?: number;
  /** Drop polygons and holes smaller than this, in output units². Default 0. */
  minArea?: number;
  /** Where pixel (0, 0)'s top-left corner lands. Default [0, 0]. */
  origin?: readonly [number, number];
  /** Output units per bitmap pixel, e.g. image px per mask px for a low-res model output. Default 1. */
  scale?: number;
}

/**
 * Outlines of any one-byte-per-pixel bitmap (a model's mask output, a flood fill, a canvas
 * alpha channel...) as polygons `[outer, ...holes][]`, same rules as `maskToPolygons`.
 * Use `origin`/`scale` to land a crop or a low-resolution mask in image px directly.
 */
export function bitmapToPolygons(
  bits: ArrayLike<number>,
  width: number,
  height: number,
  options: BitmapToPolygonsOptions = {},
): number[][][] {
  const t = options.threshold ?? 0;
  const g = new Uint8Array(width * height);
  for (let i = 0; i < g.length; i++) if ((bits[i] ?? 0) > t) g[i] = 1;
  const k = options.scale ?? 1;
  const [ox, oy] = options.origin ?? [0, 0];
  const polys = tracePolygons(g, width, height, 0, 0, { simplify: 0, minArea: 0 });
  const tolerance = options.simplify ?? 1;
  const minArea = options.minArea ?? 0;
  const out: number[][][] = [];
  for (const rings of polys) {
    const mapped = rings
      .map((r) => r.map((v, i) => (i % 2 === 0 ? ox + v * k : oy + v * k)))
      .filter((r, i) => i === 0 || Math.abs(ringArea(r)) >= minArea);
    const outer = mapped[0];
    if (!outer || Math.abs(ringArea(outer)) < minArea) continue;
    out.push(tolerance > 0 ? mapped.map((r) => simplifyFlat(r, tolerance, true)) : mapped);
  }
  return out;
}

const ringArea = (r: readonly number[]) => {
  let s = 0;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2)
    s += (r[j] ?? 0) * (r[i + 1] ?? 0) - (r[i] ?? 0) * (r[j + 1] ?? 0);
  return s / 2;
};

/** Traces a grid whose bit 0 marks inside pixels (bit 1 is used as scratch). */
function tracePolygons(
  grid: Uint8Array,
  W: number,
  H: number,
  bx: number,
  by: number,
  options: { simplify?: number; minArea?: number },
): number[][][] {
  const b = { x: bx, y: by };
  const inside = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < W && y < H && ((grid[y * W + x] ?? 0) & 1) === 1;

  // Trace every loop of pixel edges with the inside on the right. Each loop has at least one
  // top edge (pixel inside, pixel above outside); those start traces and mark them done.
  const loops: { ring: number[]; probe: [number, number] }[] = [];
  const DX = [1, 0, -1, 0];
  const DY = [0, 1, 0, -1];
  for (let py = 0; py < H; py++)
    for (let px = 0; px < W; px++) {
      const i = py * W + px;
      if (((grid[i] ?? 0) & 3) !== 1 || inside(px, py - 1)) continue;
      const ring: number[] = [];
      let x = px;
      let y = py;
      let dir = 0; // 0 right, 1 down, 2 left, 3 up
      let prev = -1;
      do {
        if (dir === 0) grid[y * W + x] = (grid[y * W + x] ?? 0) | 2;
        if (dir !== prev) ring.push(x + b.x, y + b.y);
        prev = dir;
        x += DX[dir] ?? 0;
        y += DY[dir] ?? 0;
        // Pixels around vertex (x, y): a top-left, bb top-right, c bottom-left, d bottom-right.
        const a = inside(x - 1, y - 1);
        const bb = inside(x, y - 1);
        const c = inside(x - 1, y);
        const d = inside(x, y);
        if (a && d && !bb && !c) dir = dir === 1 ? 0 : 2; // saddle: turn left to keep diagonals together
        else if (bb && c && !a && !d) dir = dir === 0 ? 3 : 1;
        else if (d && !bb) dir = 0;
        else if (c && !d) dir = 1;
        else if (a && !c) dir = 2;
        else dir = 3;
      } while (x !== px || y !== py || dir !== 0);
      // The start vertex is a corner unless the loop entered it heading right already.
      if (prev === 0) ring.splice(0, 2);
      loops.push({ ring, probe: [px + b.x + 0.5, py + b.y + 0.5] });
    }

  const minArea = options.minArea ?? 0;
  const tolerance = options.simplify ?? 1;
  type Outer = { ring: number[]; area: number; box: Rect; holes: number[][] };
  const outers: Outer[] = [];
  const holes: { ring: number[]; probe: [number, number] }[] = [];
  for (const { ring, probe } of loops) {
    const A = ringArea(ring);
    if (Math.abs(A) < minArea || Math.abs(A) === 0) continue;
    if (A > 0) {
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (let i = 0; i < ring.length; i += 2) {
        x0 = Math.min(x0, ring[i] ?? 0);
        x1 = Math.max(x1, ring[i] ?? 0);
        y0 = Math.min(y0, ring[i + 1] ?? 0);
        y1 = Math.max(y1, ring[i + 1] ?? 0);
      }
      outers.push({
        ring,
        area: A,
        box: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
        holes: [],
      });
    } else {
      // A hole's trace starts on the top edge of a foreground pixel; that pixel's center lies
      // inside the outer ring that owns the hole.
      holes.push({ ring, probe });
    }
  }
  outers.sort((p, q) => p.area - q.area);
  for (const h of holes) {
    const [hx, hy] = h.probe;
    const owner = outers.find(
      (o) =>
        hx >= o.box.x &&
        hx <= o.box.x + o.box.width &&
        hy >= o.box.y &&
        hy <= o.box.y + o.box.height &&
        pointInPolygon([o.ring], hx, hy),
    );
    owner?.holes.push(h.ring);
  }
  const simp = (r: number[]) => (tolerance > 0 ? simplifyFlat(r, tolerance, true) : r);
  return outers.sort((p, q) => q.area - p.area).map((o) => [simp(o.ring), ...o.holes.map(simp)]);
}
