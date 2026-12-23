import type { ViewportAdapter } from '@annotix/core';
import { createOsdViewport } from '@annotix/osd';
import { createImageViewport } from '@annotix/pixi';
import OpenSeadragon from 'openseadragon';

import { SLIDE, SOURCES } from '../model/sources';
import type { Source } from '../model/sources';
import { osdTileSource, syntheticPhoto, syntheticSlide, syntheticThumbnail } from './synthetic';

/**
 * The viewport for a source: a plain PixiJS image for the photo, OpenSeadragon for the rest.
 * `onViewer` hands out the OpenSeadragon viewer (rotation, flip).
 */
export async function createSourceViewport(
  source: Source,
  element: HTMLDivElement,
  onViewer: (viewer: OpenSeadragon.Viewer) => void,
): Promise<ViewportAdapter> {
  const { size } = SOURCES[source];
  if (source === 'photo') {
    return createImageViewport({ element, source: syntheticPhoto(size.width, size.height) });
  }
  const viewer = OpenSeadragon({
    element,
    tileSources:
      source === 'landscape'
        ? '/landscape/babel.dzi'
        : source === 'slide'
          ? {
              Image: {
                xmlns: 'http://schemas.microsoft.com/deepzoom/2008',
                Url: SLIDE.url,
                Format: 'jpeg',
                Overlap: '1',
                TileSize: '510',
                Size: { Width: String(SLIDE.width), Height: String(SLIDE.height) },
              },
            }
          : osdTileSource(syntheticSlide(size.width, size.height)),
    crossOriginPolicy: 'Anonymous',
    showNavigationControl: false,
    // The app draws its own minimap (the same one for every viewport).
    showNavigator: false,
    maxZoomPixelRatio: 16,
    visibilityRatio: 0.2,
    animationTime: 0.5,
    gestureSettingsMouse: { clickToZoom: false, dblClickToZoom: false },
  });
  onViewer(viewer);
  const viewport = await createOsdViewport(viewer);
  const destroy = viewport.destroy;
  return {
    ...viewport,
    destroy: () => {
      destroy();
      viewer.destroy();
    },
  };
}

/**
 * A small picture of the whole image for the minimap: the coarsest Deep Zoom level that is a
 * single tile, or the drawn canvas itself.
 */
export function sourceThumbnail(source: Source): string | HTMLCanvasElement {
  const { size } = SOURCES[source];
  switch (source) {
    case 'photo':
      return syntheticPhoto(size.width, size.height);
    case 'gigapixel':
      return syntheticThumbnail(syntheticSlide(size.width, size.height));
    case 'landscape':
      return `/landscape/babel_files/${dziLevel(size, 510)}/0_0.jpeg`;
    case 'slide':
      return `${SLIDE.url}${dziLevel(size, 510)}/0_0.jpeg`;
  }
}

/** Deep Zoom level whose whole image fits in one tile. */
function dziLevel(size: { width: number; height: number }, tile: number): number {
  const max = Math.max(size.width, size.height);
  return Math.ceil(Math.log2(max)) - Math.ceil(Math.log2(max / tile));
}
