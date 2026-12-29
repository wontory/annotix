import type OpenSeadragon from 'openseadragon';

import { SLIDE } from '../model/sources';

export interface SlideTileSource extends OpenSeadragon.TileSourceOptions {
  getLevelScale: (level: number) => number;
  getTileWidth: (level: number) => number;
  getTileHeight: (level: number) => number;
  getTileUrl: (level: number, x: number, y: number) => string;
}

const frameUrl = (instance: string, frame: number) =>
  `${SLIDE.dicomweb}/studies/${SLIDE.study}/series/${SLIDE.series}/instances/${instance}/frames/${frame}/rendered`;

/** The slide's thumbnail as a JPEG (one frame). */
export function slideThumbnailUrl(): string {
  return frameUrl(SLIDE.thumbnail, 1);
}

/** The thumbnail frame is this wide and holds the whole slide. */
const THUMB_WIDTH = 1024;

/**
 * An OpenSeadragon tile source over the DICOM pyramid, one OSD level per DICOM level (level 0 is
 * the thumbnail). OSD crops each tile image to the tile size in pixels, so the tile size must
 * equal the frame size: frames cannot stand in for power-of-two levels that DICOM lacks. The
 * same crop drops the padding of the right and bottom frames.
 */
export function slideTileSource(): SlideTileSource {
  const levels = SLIDE.levels.toReversed(); // coarsest first
  const dicomLevel = (level: number) => levels[level - 1] ?? SLIDE.levels[0];
  const tileSize = (level: number) => (level === 0 ? THUMB_WIDTH : SLIDE.frame);
  return {
    width: SLIDE.width,
    height: SLIDE.height,
    tileSize: SLIDE.frame,
    tileOverlap: 0,
    minLevel: 0,
    maxLevel: levels.length,
    getLevelScale: (level: number) =>
      level === 0 ? THUMB_WIDTH / SLIDE.width : 1 / dicomLevel(level)[0],
    getTileWidth: tileSize,
    getTileHeight: tileSize,
    getTileUrl(level: number, x: number, y: number) {
      if (level === 0) return slideThumbnailUrl();
      const [downsample, uid] = dicomLevel(level);
      // TILED_FULL: frames row by row, 1-based.
      const columns = Math.ceil(Math.floor(SLIDE.width / downsample) / SLIDE.frame);
      return frameUrl(uid, y * columns + x + 1);
    },
  };
}
