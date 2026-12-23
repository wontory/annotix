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
export function wandRegion(
  snap: WandSnap,
  sx: number,
  sy: number,
  tolerance: number,
): number[][][] {
  const x = Math.floor(sx * snap.k);
  const y = Math.floor(sy * snap.k);
  if (x < 0 || y < 0 || x >= snap.w || y >= snap.h) return [];
  const bits = floodFill(snap.data, snap.w, snap.h, x, y, tolerance);
  // Simplify by ~1 device px and drop specks; map device px back to CSS px.
  return bitmapToPolygons(bits, snap.w, snap.h, {
    scale: 1 / snap.k,
    simplify: 1 / snap.k,
    minArea: 4,
  });
}
