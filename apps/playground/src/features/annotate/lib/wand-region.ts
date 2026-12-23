import { bitmapToPolygons } from '@annotix/core';
import { floodFill } from './flood-fill';

/** A capture of the view: RGBA device pixels, `k` device px per CSS px. */
export interface WandSnap {
  data: Uint8ClampedArray;
  w: number;
  h: number;
  k: number;
}

/** The flood-filled region at a CSS px point, as polygons in CSS px of the view. */
export function wandRegion(s: WandSnap, sx: number, sy: number, tol: number): number[][][] {
  const x = Math.floor(sx * s.k);
  const y = Math.floor(sy * s.k);
  if (x < 0 || y < 0 || x >= s.w || y >= s.h) return [];
  const bits = floodFill(s.data, s.w, s.h, x, y, tol);
  // Simplify by ~1 device px and drop specks; map device px back to CSS px.
  return bitmapToPolygons(bits, s.w, s.h, { scale: 1 / s.k, simplify: 1 / s.k, minArea: 4 });
}
