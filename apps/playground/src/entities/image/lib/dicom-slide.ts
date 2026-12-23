import { SLIDE } from '../model/sources';

const frameUrl = (instance: string, frame: number) =>
  `${SLIDE.dicomweb}/studies/${SLIDE.study}/series/${SLIDE.series}/instances/${instance}/frames/${frame}/rendered`;

/** The slide's thumbnail as a JPEG (one frame). */
export const slideThumbnailUrl = () => frameUrl(SLIDE.thumbnail, 1);

/** Below this zoom the whole slide is one thumbnail tile. */
const THUMB_DOWNSAMPLE = 128;

/**
 * An OpenSeadragon tile source over the DICOM pyramid. OSD wants a level per power of two;
 * DICOM has only some of them, so each OSD level reads the next finer DICOM level and shows
 * its 240 px frames smaller (and the thumbnail when zoomed far out).
 */
export function slideTileSource() {
  const maxLevel = Math.ceil(Math.log2(Math.max(SLIDE.width, SLIDE.height)));
  const downsample = (level: number) => 2 ** (maxLevel - level);
  const pick = (level: number) => {
    const ds = downsample(level);
    let best: (typeof SLIDE.levels)[number] = SLIDE.levels[0];
    for (const l of SLIDE.levels) if (l[0] <= ds) best = l;
    return best;
  };
  const tileWidth = (level: number) => {
    const ds = downsample(level);
    if (ds >= THUMB_DOWNSAMPLE) return Math.ceil(SLIDE.width / ds);
    return (SLIDE.frame * pick(level)[0]) / ds;
  };
  const tileHeight = (level: number) => {
    const ds = downsample(level);
    if (ds >= THUMB_DOWNSAMPLE) return Math.ceil(SLIDE.height / ds);
    return (SLIDE.frame * pick(level)[0]) / ds;
  };
  return {
    width: SLIDE.width,
    height: SLIDE.height,
    tileSize: SLIDE.frame,
    tileOverlap: 0,
    minLevel: 0,
    maxLevel,
    getTileWidth: tileWidth,
    getTileHeight: tileHeight,
    getTileUrl(level: number, x: number, y: number) {
      if (downsample(level) >= THUMB_DOWNSAMPLE) return slideThumbnailUrl();
      const [d, uid] = pick(level);
      // TILED_FULL: frames row by row, 1-based.
      const cols = Math.ceil(Math.floor(SLIDE.width / d) / SLIDE.frame);
      return frameUrl(uid, y * cols + x + 1);
    },
  };
}
