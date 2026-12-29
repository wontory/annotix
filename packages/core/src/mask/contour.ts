import { simplifyFlat } from '../shape/geometry';
import { pointInPolygon } from '../shape/polygon';
import type { Rect } from '../types';
import type { MaskData } from './mask';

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
  const width = bounds.width;
  const height = bounds.height;
  // bit 0: inside, bit 1: top edge already traced.
  const grid = new Uint8Array(width * height);
  const { value, threshold = 0 } = options;
  const lut = new Uint8Array(256);
  for (let level = 0; level < 256; level++)
    lut[level] = (value !== undefined ? level === value : level > threshold) ? 1 : 0;

  const tileSize = mask.tileSize;
  for (
    let ty = Math.floor(bounds.y / tileSize);
    ty <= Math.floor((bounds.y + height - 1) / tileSize);
    ty++
  )
    for (
      let tx = Math.floor(bounds.x / tileSize);
      tx <= Math.floor((bounds.x + width - 1) / tileSize);
      tx++
    ) {
      if (!mask.hasTile(tx, ty)) continue;
      const box = mask.tileBounds(tx, ty);
      const x0 = Math.max(box.x, bounds.x);
      const x1 = Math.min(box.x + box.width, bounds.x + width);
      const y0 = Math.max(box.y, bounds.y);
      const y1 = Math.min(box.y + box.height, bounds.y + height);
      const fill = mask.tileFill(tx, ty);
      if (fill !== undefined) {
        if (!lut[fill]) continue;
        for (let y = y0; y < y1; y++)
          grid.fill(
            1,
            (y - bounds.y) * width + x0 - bounds.x,
            (y - bounds.y) * width + x1 - bounds.x,
          );
        continue;
      }
      const data = mask.readTile(tx, ty);
      if (!data) continue;
      for (let y = y0; y < y1; y++) {
        const source = (y - box.y) * tileSize - box.x;
        const target = (y - bounds.y) * width - bounds.x;
        for (let x = x0; x < x1; x++) grid[target + x] = lut[data[source + x] ?? 0] ?? 0;
      }
    }

  return tracePolygons(grid, width, height, bounds.x, bounds.y, options);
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
  const threshold = options.threshold ?? 0;
  const grid = new Uint8Array(width * height);
  for (let i = 0; i < grid.length; i++) if ((bits[i] ?? 0) > threshold) grid[i] = 1;
  const k = options.scale ?? 1;
  const [ox, oy] = options.origin ?? [0, 0];
  const polys = tracePolygons(grid, width, height, 0, 0, { simplify: 0, minArea: 0 });
  const tolerance = options.simplify ?? 1;
  const minArea = options.minArea ?? 0;
  const out: number[][][] = [];
  for (const rings of polys) {
    const mapped = rings
      .map((ring) => ring.map((value, i) => (i % 2 === 0 ? ox + value * k : oy + value * k)))
      .filter((ring, i) => i === 0 || Math.abs(ringArea(ring)) >= minArea);
    const outer = mapped[0];
    if (!outer || Math.abs(ringArea(outer)) < minArea) continue;
    out.push(tolerance > 0 ? mapped.map((ring) => simplifyFlat(ring, tolerance, true)) : mapped);
  }
  return out;
}

function ringArea(ring: readonly number[]) {
  let sum = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2)
    sum += (ring[j] ?? 0) * (ring[i + 1] ?? 0) - (ring[i] ?? 0) * (ring[j + 1] ?? 0);
  return sum / 2;
}

/** Traces a grid whose bit 0 marks inside pixels (bit 1 is used as scratch). */
function tracePolygons(
  grid: Uint8Array,
  width: number,
  height: number,
  bx: number,
  by: number,
  options: { simplify?: number; minArea?: number },
): number[][][] {
  const b = { x: bx, y: by };
  const inside = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height && ((grid[y * width + x] ?? 0) & 1) === 1;

  // Trace every loop of pixel edges with the inside on the right. Each loop has at least one
  // top edge (pixel inside, pixel above outside); those start traces and mark them done.
  const loops: { ring: number[]; probe: [number, number] }[] = [];
  const DX = [1, 0, -1, 0];
  const DY = [0, 1, 0, -1];
  for (let py = 0; py < height; py++)
    for (let px = 0; px < width; px++) {
      const i = py * width + px;
      if (((grid[i] ?? 0) & 3) !== 1 || inside(px, py - 1)) continue;
      const ring: number[] = [];
      let x = px;
      let y = py;
      let direction = 0; // 0 right, 1 down, 2 left, 3 up
      let previous = -1;
      do {
        if (direction === 0) grid[y * width + x] = (grid[y * width + x] ?? 0) | 2;
        if (direction !== previous) ring.push(x + b.x, y + b.y);
        previous = direction;
        x += DX[direction] ?? 0;
        y += DY[direction] ?? 0;
        // Pixels around vertex (x, y): a top-left, bb top-right, c bottom-left, d bottom-right.
        const a = inside(x - 1, y - 1);
        const bb = inside(x, y - 1);
        const bottomLeft = inside(x - 1, y);
        const bottomRight = inside(x, y);
        if (a && bottomRight && !bb && !bottomLeft) direction = direction === 1 ? 0 : 2; // saddle: turn left to keep diagonals together
        else if (bb && bottomLeft && !a && !bottomRight) direction = direction === 0 ? 3 : 1;
        else if (bottomRight && !bb) direction = 0;
        else if (bottomLeft && !bottomRight) direction = 1;
        else if (a && !bottomLeft) direction = 2;
        else direction = 3;
      } while (x !== px || y !== py || direction !== 0);
      // The start vertex is a corner unless the loop entered it heading right already.
      if (previous === 0) ring.splice(0, 2);
      loops.push({ ring, probe: [px + b.x + 0.5, py + b.y + 0.5] });
    }

  const minArea = options.minArea ?? 0;
  const tolerance = options.simplify ?? 1;
  type Outer = { ring: number[]; area: number; box: Rect; holes: number[][] };
  const outers: Outer[] = [];
  const holes: { ring: number[]; probe: [number, number] }[] = [];
  for (const { ring, probe } of loops) {
    const area = ringArea(ring);
    if (Math.abs(area) < minArea || Math.abs(area) === 0) continue;
    if (area > 0) {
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
        area: area,
        box: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
        holes: [],
      });
    } else {
      // A hole's trace starts on the top edge of a foreground pixel; that pixel's center lies
      // inside the outer ring that owns the hole.
      holes.push({ ring, probe });
    }
  }
  outers.sort((first, second) => first.area - second.area);
  for (const hole of holes) {
    const [hx, hy] = hole.probe;
    const owner = outers.find(
      (outer) =>
        hx >= outer.box.x &&
        hx <= outer.box.x + outer.box.width &&
        hy >= outer.box.y &&
        hy <= outer.box.y + outer.box.height &&
        pointInPolygon([outer.ring], hx, hy),
    );
    owner?.holes.push(hole.ring);
  }
  const simp = (ring: number[]) => (tolerance > 0 ? simplifyFlat(ring, tolerance, true) : ring);
  return outers
    .sort((first, second) => second.area - first.area)
    .map((outer) => [simp(outer.ring), ...outer.holes.map(simp)]);
}
