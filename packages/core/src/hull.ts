import type { MaskData } from './mask';
import type { BBoxShape } from './types';

/** Convex hull of a flat point list (monotone chain), counter-clockwise in y-down, flat. */
export function convexHull(points: readonly number[]): number[] {
  const n = points.length / 2;
  if (n < 3) return points.slice();
  const index = Array.from({ length: n }, (_, i) => i);
  const X = (i: number) => points[i * 2] ?? 0;
  const Y = (i: number) => points[i * 2 + 1] ?? 0;
  index.sort((a, b) => X(a) - X(b) || Y(a) - Y(b));
  const cross = (o: number, a: number, b: number) =>
    (X(a) - X(o)) * (Y(b) - Y(o)) - (Y(a) - Y(o)) * (X(b) - X(o));
  const lower: number[] = [];
  for (const i of index) {
    while (
      lower.length >= 2 &&
      cross(lower[lower.length - 2] ?? 0, lower[lower.length - 1] ?? 0, i) <= 0
    )
      lower.pop();
    lower.push(i);
  }
  const upper: number[] = [];
  for (let k = index.length - 1; k >= 0; k--) {
    const i = index[k] ?? 0;
    while (
      upper.length >= 2 &&
      cross(upper[upper.length - 2] ?? 0, upper[upper.length - 1] ?? 0, i) <= 0
    )
      upper.pop();
    upper.push(i);
  }
  lower.pop();
  upper.pop();
  const out: number[] = [];
  for (const i of [...lower, ...upper]) out.push(X(i), Y(i));
  return out;
}

/**
 * Smallest-area rotated rectangle around the points (rotating calipers over the hull),
 * as a `BBoxShape` with `rotation` in (-π/2, π/2]. Like OpenCV's minAreaRect.
 */
export function minAreaRect(points: readonly number[]): BBoxShape | undefined {
  const h = convexHull(points);
  const n = h.length / 2;
  if (n === 0) return undefined;
  if (n < 3) {
    const xs = h.filter((_, i) => i % 2 === 0);
    const ys = h.filter((_, i) => i % 2 === 1);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { type: 'bbox', x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
  }
  let best:
    | {
        area: number;
        a: number;
        minU: number;
        maxU: number;
        minV: number;
        maxV: number;
      }
    | undefined;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ex = (h[j * 2] ?? 0) - (h[i * 2] ?? 0);
    const ey = (h[j * 2 + 1] ?? 0) - (h[i * 2 + 1] ?? 0);
    if (ex === 0 && ey === 0) continue;
    const a = Math.atan2(ey, ex);
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (let k = 0; k < n; k++) {
      const px = h[k * 2] ?? 0;
      const py = h[k * 2 + 1] ?? 0;
      const u = px * cos + py * sin;
      const v = -px * sin + py * cos;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const area = (maxU - minU) * (maxV - minV);
    if (!best || area < best.area) best = { area, a, minU, maxU, minV, maxV };
  }
  if (!best) return undefined;
  let { a } = best;
  let w = best.maxU - best.minU;
  let hh = best.maxV - best.minV;
  const cu = (best.minU + best.maxU) / 2;
  const cv = (best.minV + best.maxV) / 2;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const cx = cu * cos - cv * sin;
  const cy = cu * sin + cv * cos;
  // Normalize the angle to (-π/2, π/2], swapping sides when turning by 90°.
  while (a > Math.PI / 2) a -= Math.PI;
  while (a <= -Math.PI / 2) a += Math.PI;
  if (a > Math.PI / 4) {
    a -= Math.PI / 2;
    [w, hh] = [hh, w];
  } else if (a <= -Math.PI / 4) {
    a += Math.PI / 2;
    [w, hh] = [hh, w];
  }
  return { type: 'bbox', x: cx - w / 2, y: cy - hh / 2, width: w, height: hh, rotation: a };
}

/**
 * Corner points of every row's leftmost and rightmost painted pixel: a small point set whose
 * hull equals the mask's hull. Feed it to `minAreaRect` / `convexHull`. Scans tile by tile.
 */
export function maskOutlinePoints(mask: MaskData): number[] {
  const bounds = mask.getBounds();
  if (!bounds) return [];
  const tileSize = mask.tileSize;
  const rows = bounds.height;
  const lo = new Float64Array(rows).fill(Infinity);
  const hi = new Float64Array(rows).fill(-Infinity);
  const tx0 = Math.floor(bounds.x / tileSize);
  const tx1 = Math.floor((bounds.x + bounds.width - 1) / tileSize);
  const ty0 = Math.floor(bounds.y / tileSize);
  const ty1 = Math.floor((bounds.y + bounds.height - 1) / tileSize);
  for (let ty = ty0; ty <= ty1; ty++)
    for (let tx = tx0; tx <= tx1; tx++) {
      if (!mask.hasTile(tx, ty)) continue;
      const fill = mask.tileFill(tx, ty);
      const box = mask.tileBounds(tx, ty);
      if (fill !== undefined) {
        if (fill === 0) continue;
        for (let y = box.y; y < box.y + box.height; y++) {
          const k = y - bounds.y;
          if (k < 0 || k >= rows) continue;
          lo[k] = Math.min(lo[k] ?? 0, box.x);
          hi[k] = Math.max(hi[k] ?? 0, box.x + box.width);
        }
        continue;
      }
      const data = mask.readTile(tx, ty);
      if (!data) continue;
      for (let ly = 0; ly < box.height; ly++) {
        const k = box.y + ly - bounds.y;
        if (k < 0 || k >= rows) continue;
        const row = ly * tileSize;
        let first = -1;
        for (let lx = 0; lx < box.width; lx++)
          if (data[row + lx]) {
            first = lx;
            break;
          }
        if (first < 0) continue;
        let last = first;
        for (let lx = box.width - 1; lx > first; lx--)
          if (data[row + lx]) {
            last = lx;
            break;
          }
        lo[k] = Math.min(lo[k] ?? 0, box.x + first);
        hi[k] = Math.max(hi[k] ?? 0, box.x + last + 1);
      }
    }
  const out: number[] = [];
  for (let k = 0; k < rows; k++) {
    if (!((hi[k] ?? 0) > (lo[k] ?? 0))) continue;
    const y = bounds.y + k;
    out.push(lo[k] ?? 0, y, hi[k] ?? 0, y, lo[k] ?? 0, y + 1, hi[k] ?? 0, y + 1);
  }
  return out;
}
