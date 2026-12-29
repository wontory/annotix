import type { MaskData } from '../mask/mask';
import type { BBoxShape } from '../types';

/** Convex hull of a flat point list (monotone chain), clockwise in y-down, flat. */
export function convexHull(points: readonly number[]): number[] {
  const count = points.length / 2;
  if (count < 3) return points.slice();
  const index = Array.from({ length: count }, (_, i) => i);
  const xOf = (i: number) => points[i * 2] ?? 0;
  const yOf = (i: number) => points[i * 2 + 1] ?? 0;
  index.sort((a, b) => xOf(a) - xOf(b) || yOf(a) - yOf(b));
  const cross = (origin: number, a: number, b: number) =>
    (xOf(a) - xOf(origin)) * (yOf(b) - yOf(origin)) -
    (yOf(a) - yOf(origin)) * (xOf(b) - xOf(origin));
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
  for (const i of [...lower, ...upper]) out.push(xOf(i), yOf(i));
  return out;
}

/**
 * Smallest-area rotated rectangle around the points (rotating calipers over the hull),
 * as a `BBoxShape` with `rotation` in (-π/4, π/4]. Like OpenCV's minAreaRect.
 */
export function minAreaRect(points: readonly number[]): BBoxShape | undefined {
  const hull = convexHull(points);
  const count = hull.length / 2;
  if (count === 0) return undefined;
  if (count < 3) {
    const xs = hull.filter((_, i) => i % 2 === 0);
    const ys = hull.filter((_, i) => i % 2 === 1);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { type: 'bbox', x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
  }
  let best:
    | {
        area: number;
        angle: number;
        minU: number;
        maxU: number;
        minV: number;
        maxV: number;
      }
    | undefined;
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    const ex = (hull[j * 2] ?? 0) - (hull[i * 2] ?? 0);
    const ey = (hull[j * 2 + 1] ?? 0) - (hull[i * 2 + 1] ?? 0);
    if (ex === 0 && ey === 0) continue;
    const a = Math.atan2(ey, ex);
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    let minU = Number.POSITIVE_INFINITY;
    let maxU = Number.NEGATIVE_INFINITY;
    let minV = Number.POSITIVE_INFINITY;
    let maxV = Number.NEGATIVE_INFINITY;
    for (let k = 0; k < count; k++) {
      const px = hull[k * 2] ?? 0;
      const py = hull[k * 2 + 1] ?? 0;
      const along = px * cos + py * sin;
      const across = -px * sin + py * cos;
      if (along < minU) minU = along;
      if (along > maxU) maxU = along;
      if (across < minV) minV = across;
      if (across > maxV) maxV = across;
    }
    const area = (maxU - minU) * (maxV - minV);
    if (!best || area < best.area) best = { area, angle: a, minU, maxU, minV, maxV };
  }
  if (!best) return undefined;
  let { angle: a } = best;
  let width = best.maxU - best.minU;
  let height = best.maxV - best.minV;
  const centerAlong = (best.minU + best.maxU) / 2;
  const centerAcross = (best.minV + best.maxV) / 2;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const cx = centerAlong * cos - centerAcross * sin;
  const cy = centerAlong * sin + centerAcross * cos;
  // Normalize the angle to (-π/4, π/4], swapping sides when turning by 90°.
  while (a > Math.PI / 2) a -= Math.PI;
  while (a <= -Math.PI / 2) a += Math.PI;
  if (a > Math.PI / 4) {
    a -= Math.PI / 2;
    [width, height] = [height, width];
  } else if (a <= -Math.PI / 4) {
    a += Math.PI / 2;
    [width, height] = [height, width];
  }
  return { type: 'bbox', x: cx - width / 2, y: cy - height / 2, width, height, rotation: a };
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
  const lo = new Float64Array(rows).fill(Number.POSITIVE_INFINITY);
  const hi = new Float64Array(rows).fill(Number.NEGATIVE_INFINITY);
  const tx0 = Math.floor(bounds.x / tileSize);
  const tx1 = Math.floor((bounds.x + bounds.width - 1) / tileSize);
  const ty0 = Math.floor(bounds.y / tileSize);
  const ty1 = Math.floor((bounds.y + bounds.height - 1) / tileSize);
  for (let ty = ty0; ty <= ty1; ty++) {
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
        for (let lx = 0; lx < box.width; lx++) {
          if (data[row + lx]) {
            first = lx;
            break;
          }
        }
        if (first < 0) continue;
        let last = first;
        for (let lx = box.width - 1; lx > first; lx--) {
          if (data[row + lx]) {
            last = lx;
            break;
          }
        }
        lo[k] = Math.min(lo[k] ?? 0, box.x + first);
        hi[k] = Math.max(hi[k] ?? 0, box.x + last + 1);
      }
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
