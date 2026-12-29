import { bitmapToPolygons } from '@annotix/core';

import { floodFill } from './flood-fill';

/** A capture of the view: RGBA device pixels, `scale` device px per CSS px. */
export interface WandSnap {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  scale: number;
}

/** The flood-filled region at a CSS px point, as polygons in CSS px of the view. */
export function wandRegion(
  snap: WandSnap,
  sx: number,
  sy: number,
  tolerance: number,
): number[][][] {
  const x = Math.floor(sx * snap.scale);
  const y = Math.floor(sy * snap.scale);
  if (x < 0 || y < 0 || x >= snap.width || y >= snap.height) return [];
  const bits = floodFill(snap.data, snap.width, snap.height, x, y, tolerance);
  // Simplify by ~1 device px and drop specks; map device px back to CSS px.
  return bitmapToPolygons(bits, snap.width, snap.height, {
    scale: 1 / snap.scale,
    simplify: 1 / snap.scale,
    minArea: 4,
  });
}
