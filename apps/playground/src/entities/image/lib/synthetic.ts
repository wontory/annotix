import type OpenSeadragon from 'openseadragon';

import { context2d, createRandom } from '@/shared/lib';

/**
 * A procedurally drawn gigapixel "slide" so the demo needs no image server.
 * Tiles are painted on demand in OSD's own loader.
 */
export interface SyntheticSlide {
  width: number;
  height: number;
  tileSize: number;
  maxLevel: number;
}

/** The part of OpenSeadragon's image job that a painted tile needs. */
interface TileJob {
  src: string;
  finish(data: unknown, request: null, type: string): void;
}

export interface SyntheticTileSource extends OpenSeadragon.TileSourceOptions {
  getTileUrl: (level: number, x: number, y: number) => string;
  downloadTileStart: (job: TileJob) => void;
  downloadTileAbort: () => void;
}

export function syntheticSlide(width: number, height: number, tileSize = 256): SyntheticSlide {
  return { width, height, tileSize, maxLevel: Math.ceil(Math.log2(Math.max(width, height))) };
}

/** Smooth pseudo-random field in [0, 1] at image coords. */
function field(x: number, y: number, imgPerSample = 0): number {
  // Fade the finest wave out before it aliases into moiré at low pyramid levels.
  const fine = Math.max(0, 1 - imgPerSample / 1500);
  return (
    0.5 +
    0.25 * Math.sin(x * 0.00021 + Math.sin(y * 0.00013) * 3) +
    0.15 * Math.sin(y * 0.00031 + x * 0.00007) +
    0.1 * fine * Math.sin((x + y) * 0.0011)
  );
}

/** Hash-based value noise; fades out once a cell is smaller than a screen pixel. */
function grain(x: number, y: number, imgPerPx: number): number {
  const cell = 24;
  if (imgPerPx > cell) return 0.5;
  const gx = Math.floor(x / cell);
  const gy = Math.floor(y / cell);
  let hash = (gx * 374_761_393 + gy * 668_265_263) | 0;
  hash = Math.imul(hash ^ (hash >>> 13), 1_274_126_177);
  return ((hash ^ (hash >>> 16)) >>> 0) / 4_294_967_295;
}

export function osdTileSource(slide: SyntheticSlide): SyntheticTileSource {
  return {
    width: slide.width,
    height: slide.height,
    tileSize: slide.tileSize,
    tileOverlap: 0,
    minLevel: 0,
    maxLevel: slide.maxLevel,
    getTileUrl: (level, x, y) => `synthetic:${level}/${x}/${y}`,
    downloadTileStart(job) {
      const [level = 0, x = 0, y = 0] = job.src.slice('synthetic:'.length).split('/').map(Number);
      job.finish(drawTile(slide, level, x, y), null, 'context2d');
    },
    downloadTileAbort() {},
  };
}

let shared: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | undefined;
function smallCanvas(width: number, height: number) {
  if (!shared) {
    const canvas = document.createElement('canvas');
    shared = { canvas, ctx: context2d(canvas) };
  }
  if (shared.canvas.width < width) shared.canvas.width = width;
  if (shared.canvas.height < height) shared.canvas.height = height;
  return shared;
}

function drawTile(
  slide: SyntheticSlide,
  level: number,
  tx: number,
  ty: number,
): CanvasRenderingContext2D {
  const tileSize = slide.tileSize;
  const levelScale = 2 ** (level - slide.maxLevel); // level px per image px
  const imgPerPx = 1 / levelScale;
  const levelW = Math.ceil(slide.width * levelScale);
  const levelH = Math.ceil(slide.height * levelScale);
  const tileWidth = Math.max(1, Math.min(tileSize, levelW - tx * tileSize));
  const tileHeight = Math.max(1, Math.min(tileSize, levelH - ty * tileSize));
  const canvas = document.createElement('canvas');
  canvas.width = tileWidth;
  canvas.height = tileHeight;
  const ctx = context2d(canvas);
  const ox = tx * tileSize * imgPerPx;
  const oy = ty * tileSize * imgPerPx;

  // Background: pink/purple "tissue" field sampled on a coarse grid, written as raw
  // pixels into a tiny canvas and scaled up in one drawImage (cheap on the main thread).
  const step = 2;
  const cw = Math.ceil(tileWidth / step);
  const ch = Math.ceil(tileHeight / step);
  const small = smallCanvas(cw, ch);
  const imageData = small.ctx.createImageData(cw, ch);
  const pixels = imageData.data;
  for (let j = 0, i = 0; j < ch; j++) {
    for (let k = 0; k < cw; k++, i += 4) {
      const ix = ox + (k + 0.5) * step * imgPerPx;
      const iy = oy + (j + 0.5) * step * imgPerPx;
      // Smooth field plus fine "cell" grain anchored to image coords, so it stays put across levels.
      const density = field(ix, iy, step * imgPerPx) + (grain(ix, iy, imgPerPx) - 0.5) * 0.18;
      pixels[i] = 235 - density * 60;
      pixels[i + 1] = 210 - density * 110;
      pixels[i + 2] = 230 - density * 40;
      pixels[i + 3] = 255;
    }
  }
  small.ctx.putImageData(imageData, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small.canvas, 0, 0, cw, ch, 0, 0, cw * step, ch * step);

  // Grid every 1000 / 10 000 image px with labels, to verify the overlay stays aligned.
  for (const [spacing, color, width] of [
    [1000, 'rgba(60,30,80,0.25)', 1],
    [10_000, 'rgba(60,30,80,0.6)', 2],
  ] as const) {
    const screenSpacing = spacing * levelScale;
    if (screenSpacing < 24) continue;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    for (
      let gx = Math.ceil(ox / spacing) * spacing;
      gx < ox + tileWidth * imgPerPx;
      gx += spacing
    ) {
      const px = Math.round((gx - ox) * levelScale) + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, tileHeight);
    }
    for (
      let gy = Math.ceil(oy / spacing) * spacing;
      gy < oy + tileHeight * imgPerPx;
      gy += spacing
    ) {
      const py = Math.round((gy - oy) * levelScale) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(tileWidth, py);
    }
    ctx.stroke();
    if (screenSpacing >= 120) {
      ctx.fillStyle = 'rgba(40,20,60,0.7)';
      ctx.font = '11px ui-monospace, monospace';
      for (
        let gx = Math.ceil(ox / spacing) * spacing;
        gx < ox + tileWidth * imgPerPx;
        gx += spacing
      ) {
        for (
          let gy = Math.ceil(oy / spacing) * spacing;
          gy < oy + tileHeight * imgPerPx;
          gy += spacing
        ) {
          ctx.fillText(`${gx},${gy}`, (gx - ox) * levelScale + 4, (gy - oy) * levelScale + 13);
        }
      }
    }
  }
  return ctx;
}

const photos = new Map<string, HTMLCanvasElement>();

/** An ordinary image for the plain viewport. Drawn once per size (the minimap reuses it). */
export function syntheticPhoto(width: number, height: number): HTMLCanvasElement {
  const key = `${width}x${height}`;
  const hit = photos.get(key);
  if (hit) return hit;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = context2d(canvas);
  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, '#1d3b53');
  gradient.addColorStop(1, '#5b7f6a');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  const random = createRandom(7);
  for (let i = 0; i < 300; i++) {
    ctx.fillStyle = `hsla(${random() * 360}, 40%, ${30 + random() * 40}%, 0.5)`;
    ctx.beginPath();
    ctx.arc(random() * width, random() * height, 20 + random() * 200, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.15)';
  for (let x = 0; x < width; x += 500) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, height);
    ctx.stroke();
  }
  for (let y = 0; y < height; y += 500) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(width, y + 0.5);
    ctx.stroke();
  }
  photos.set(key, canvas);
  return canvas;
}

/** The whole synthetic slide as one small canvas: its pyramid level that fits in a tile. */
export function syntheticThumbnail(slide: SyntheticSlide): HTMLCanvasElement {
  const level = Math.max(
    0,
    slide.maxLevel - Math.ceil(Math.log2(Math.max(slide.width, slide.height) / slide.tileSize)),
  );
  return drawTile(slide, level, 0, 0).canvas;
}
