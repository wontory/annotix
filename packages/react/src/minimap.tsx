import { isShapeType } from '@annotix/core';
import type { Annotation, Point } from '@annotix/core';
import type { Annotix } from '@annotix/pixi';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent, ReactNode } from 'react';

export interface AnnotixMinimapProps {
  engine: Annotix | undefined;
  /** What to draw under the labels: an image element, a canvas, or a URL. Optional. */
  thumbnail?: CanvasImageSource | string;
  /**
   * Color of a label's dot as `0xRRGGBB`, or `undefined` to leave it out (hidden classes).
   * Omit to draw no labels. Called for every label on each redraw, so keep it cheap, and
   * memoize it: a new function redraws (that is how hiding a class shows up).
   */
  labelColor?: (annotation: Annotation) => number | undefined;
  /** Longest side in CSS px. Default 200. */
  size?: number;
  /** Debounce for redrawing labels after edits, ms. Default 300. */
  redrawDelay?: number;
  /** Color of the viewport outline. Default `#ff4d4f`. */
  viewColor?: string;
  /** Accessible name. Default `Minimap`. */
  label?: string;
  className?: string;
  style?: CSSProperties;
}

/**
 * An overview of the whole image: thumbnail, a dot per label and the visible area. Drag or click
 * to pan. Works on any viewport (OpenSeadragon, the plain PixiJS image, your own), because it
 * only uses the engine: image size, `screenToImage`, `panTo`.
 *
 * Labels are written straight into pixels (no paths), so 300K labels redraw in a few ms, and
 * only after edits settle; panning just moves the outline on a second canvas.
 */
export function AnnotixMinimap({
  engine,
  thumbnail,
  labelColor,
  size = 200,
  redrawDelay = 300,
  viewColor = '#ff4d4f',
  label = 'Minimap',
  className,
  style,
}: AnnotixMinimapProps): ReactNode {
  const base = useRef<HTMLCanvasElement>(null);
  const view = useRef<HTMLCanvasElement>(null);
  const img = engine?.viewport.imageSize;
  const scale = img ? size / Math.max(img.width, img.height) : 0;
  const width = img ? Math.max(1, Math.round(img.width * scale)) : size;
  const height = img ? Math.max(1, Math.round(img.height * scale)) : size;

  // A URL loads once; an element is used as is.
  const [loaded, setLoaded] = useState<{ url: string; element: HTMLImageElement }>();
  useEffect(() => {
    if (typeof thumbnail !== 'string') return;
    let alive = true;
    const element = new Image();
    element.crossOrigin = 'anonymous';
    element.addEventListener('load', () => alive && setLoaded({ url: thumbnail, element }), {
      once: true,
    });
    element.src = thumbnail;
    return () => {
      alive = false;
    };
  }, [thumbnail]);
  const source: CanvasImageSource | undefined =
    typeof thumbnail === 'string'
      ? loaded?.url === thumbnail
        ? loaded.element
        : undefined
      : thumbnail;

  // Thumbnail + labels.
  useEffect(() => {
    const canvas = base.current;
    if (!engine || !canvas) return;
    const dpr = Math.min(2, globalThis.devicePixelRatio ?? 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const draw = () => {
      const canvasWidth = canvas.width;
      const canvasHeight = canvas.height;
      ctx.clearRect(0, 0, canvasWidth, canvasHeight);
      if (source) ctx.drawImage(source, 0, 0, canvasWidth, canvasHeight);
      if (!labelColor) return;
      const k = scale * dpr;
      const out = ctx.getImageData(0, 0, canvasWidth, canvasHeight);
      const px = new Uint32Array(out.data.buffer);
      const marked = new Uint32Array(canvasWidth * canvasHeight);
      let generation = 0;
      engine.forEach((annotation, bounds) => {
        const rgb = labelColor(annotation);
        if (rgb === undefined) return;
        const red = (rgb >> 16) & 0xff;
        const green = (rgb >> 8) & 0xff;
        const blue = rgb & 0xff;
        // ABGR in memory (little endian), blended 2:1 over what is there.
        const blend = (i: number) => {
          const under = px[i] ?? 0;
          px[i] =
            ((0xff << 24) |
              (((((under >> 16) & 0xff) + 2 * blue) / 3) << 16) |
              (((((under >> 8) & 0xff) + 2 * green) / 3) << 8) |
              (((under & 0xff) + 2 * red) / 3)) >>>
            0;
        };
        const shape = isShapeType(annotation.shape, 'mask') ? annotation.shape : undefined;
        const mask = shape && engine.getMask(shape.maskId);
        if (shape && mask) {
          // The painted pixels, from each tile's cached thumbnail (no decoding).
          const [ox, oy] = shape.offset ?? [0, 0];
          const tileSize = mask.tileSize;
          const thumbSize = mask.thumbSize;
          generation++;
          mask.forEachTileKey((tx, ty) => {
            const thumb = mask.tileThumb(tx, ty);
            if (!thumb) return;
            const px0 = (tx * tileSize + ox) * k;
            const py0 = (ty * tileSize + oy) * k;
            const step = (tileSize / thumbSize) * k;
            for (let j = 0; j < thumbSize; j++) {
              const y0 = Math.floor(py0 + j * step);
              const y1 = Math.min(canvasHeight, Math.max(y0 + 1, Math.floor(py0 + (j + 1) * step)));
              for (let i = 0; i < thumbSize; i++) {
                if (!thumb[j * thumbSize + i]) continue;
                const x0 = Math.floor(px0 + i * step);
                const x1 = Math.min(
                  canvasWidth,
                  Math.max(x0 + 1, Math.floor(px0 + (i + 1) * step)),
                );
                for (let y = Math.max(0, y0); y < y1; y++) {
                  for (let x = Math.max(0, x0); x < x1; x++) {
                    // Several texels can land on one pixel: blend it once.
                    const at = y * canvasWidth + x;
                    if (marked[at] !== generation) {
                      marked[at] = generation;
                      blend(at);
                    }
                  }
                }
              }
            }
          });
          return;
        }
        const x0 = Math.max(0, Math.floor(bounds.x * k));
        const y0 = Math.max(0, Math.floor(bounds.y * k));
        const x1 = Math.min(
          canvasWidth - 1,
          Math.max(x0, Math.ceil((bounds.x + bounds.width) * k) - 1),
        );
        const y1 = Math.min(
          canvasHeight - 1,
          Math.max(y0, Math.ceil((bounds.y + bounds.height) * k) - 1),
        );
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) blend(y * canvasWidth + x);
      });
      ctx.putImageData(out, 0, 0);
    };
    draw();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(draw, redrawDelay);
    };
    const off = engine.on('change', later);
    const offMask = engine.on('maskchange', later);
    return () => {
      off();
      offMask();
      clearTimeout(timer);
    };
  }, [engine, source, labelColor, width, height, scale, redrawDelay]);

  // The visible area, as a polygon so rotated views are exact.
  useEffect(() => {
    const canvas = view.current;
    if (!engine || !canvas) return;
    const dpr = Math.min(2, globalThis.devicePixelRatio ?? 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    const draw = () => {
      raf = 0;
      const { width: sw, height: sh } = engine.viewport.getSize();
      const k = scale * dpr;
      const screen: Point[] = [
        [0, 0],
        [sw, 0],
        [sw, sh],
        [0, sh],
      ];
      const corners = screen.map((point) => engine.screenToImage(point));
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.beginPath();
      corners.forEach(([x, y], i) => (i ? ctx.lineTo(x * k, y * k) : ctx.moveTo(x * k, y * k)));
      ctx.closePath();
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fill();
      ctx.lineWidth = 1.5 * dpr;
      ctx.strokeStyle = viewColor;
      ctx.stroke();
    };
    draw();
    const off = engine.on('viewchange', () => {
      if (!raf) raf = requestAnimationFrame(draw);
    });
    return () => {
      off();
      cancelAnimationFrame(raf);
    };
  }, [engine, width, height, scale, viewColor]);

  const panAt = (event: PointerEvent<HTMLElement>, immediately: boolean) => {
    if (!engine || !scale) return;
    const rect = event.currentTarget.getBoundingClientRect();
    engine.panTo([(event.clientX - rect.left) / scale, (event.clientY - rect.top) / scale], {
      immediately,
    });
  };

  // Stacked in one grid cell, so the root needs no positioning of its own (place it as you like).
  const layer: CSSProperties = { gridArea: '1 / 1', width: '100%', height: '100%' };
  return (
    <figure
      className={className}
      aria-label={label}
      style={{
        display: 'grid',
        margin: 0,
        width,
        height,
        touchAction: 'none',
        ...style,
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        panAt(event, false);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) panAt(event, true);
      }}
    >
      <canvas ref={base} style={layer} />
      <canvas ref={view} style={layer} />
    </figure>
  );
}
