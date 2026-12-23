import { isShapeType } from '@annotix/core';
import type { Annotation, Point } from '@annotix/core';
import type { Annotix } from '@annotix/pixi';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent } from 'react';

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
  /** Longest side in CSS px (default 200). */
  size?: number;
  /** Debounce for redrawing labels after edits, ms (default 300). */
  redrawDelay?: number;
  /** Color of the viewport outline (default `#ff4d4f`). */
  viewColor?: string;
  /** Accessible name (default `Minimap`). */
  label?: string;
  className?: string;
  style?: CSSProperties;
}

/**
 * An overview of the whole image: thumbnail, a dot per label and the visible area. Drag or click
 * to pan. Works on any viewport (OpenSeadragon, the plain PixiJS image, your own), because it
 * only uses the engine: image size, `screenToImage`, `panTo`.
 *
 * Labels are written straight into pixels (no paths), so 300k labels redraw in a few ms, and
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
}: AnnotixMinimapProps) {
  const base = useRef<HTMLCanvasElement>(null);
  const view = useRef<HTMLCanvasElement>(null);
  const img = engine?.viewport.imageSize;
  const scale = img ? size / Math.max(img.width, img.height) : 0;
  const w = img ? Math.max(1, Math.round(img.width * scale)) : size;
  const h = img ? Math.max(1, Math.round(img.height * scale)) : size;

  // A URL loads once; an element is used as is.
  const [loaded, setLoaded] = useState<{ url: string; el: HTMLImageElement }>();
  useEffect(() => {
    if (typeof thumbnail !== 'string') return;
    let alive = true;
    const element = new Image();
    element.crossOrigin = 'anonymous';
    element.addEventListener('load', () => alive && setLoaded({ url: thumbnail, el: element }), {
      once: true,
    });
    element.src = thumbnail;
    return () => {
      alive = false;
    };
  }, [thumbnail]);
  const source: CanvasImageSource | undefined =
    typeof thumbnail === 'string' ? (loaded?.url === thumbnail ? loaded.el : undefined) : thumbnail;

  // Thumbnail + labels.
  useEffect(() => {
    const canvas = base.current;
    if (!engine || !canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const draw = () => {
      const W = canvas.width;
      const H = canvas.height;
      ctx.clearRect(0, 0, W, H);
      if (source) ctx.drawImage(source, 0, 0, W, H);
      const pick = labelColor;
      if (!pick) return;
      const k = scale * dpr;
      const out = ctx.getImageData(0, 0, W, H);
      const px = new Uint32Array(out.data.buffer);
      const marked = new Uint32Array(W * H);
      let gen = 0;
      engine.forEach((annotation, bounds) => {
        const rgb = pick(annotation);
        if (rgb === undefined) return;
        const r = (rgb >> 16) & 0xff;
        const g = (rgb >> 8) & 0xff;
        const bl = rgb & 0xff;
        // ABGR in memory (little endian), blended 2:1 over what is there.
        const blend = (i: number) => {
          const v = px[i] ?? 0;
          px[i] =
            ((0xff << 24) |
              (((((v >> 16) & 0xff) + 2 * bl) / 3) << 16) |
              (((((v >> 8) & 0xff) + 2 * g) / 3) << 8) |
              (((v & 0xff) + 2 * r) / 3)) >>>
            0;
        };
        const shape = isShapeType(annotation.shape, 'mask') ? annotation.shape : undefined;
        const mask = shape && engine.getMask(shape.maskId);
        if (shape && mask) {
          // The painted pixels, from each tile's cached thumbnail (no decoding).
          const [ox, oy] = shape.offset ?? [0, 0];
          const tileSize = mask.tileSize;
          const n = mask.thumbSize;
          gen++;
          mask.forEachTileKey((tx, ty) => {
            const t = mask.tileThumb(tx, ty);
            if (!t) return;
            const px0 = (tx * tileSize + ox) * k;
            const py0 = (ty * tileSize + oy) * k;
            const step = (tileSize / n) * k;
            for (let j = 0; j < n; j++) {
              const y0 = Math.floor(py0 + j * step);
              const y1 = Math.min(H, Math.max(y0 + 1, Math.floor(py0 + (j + 1) * step)));
              for (let i = 0; i < n; i++) {
                if (!t[j * n + i]) continue;
                const x0 = Math.floor(px0 + i * step);
                const x1 = Math.min(W, Math.max(x0 + 1, Math.floor(px0 + (i + 1) * step)));
                for (let y = Math.max(0, y0); y < y1; y++)
                  for (let x = Math.max(0, x0); x < x1; x++) {
                    // Several texels can land on one pixel: blend it once.
                    const at = y * W + x;
                    if (marked[at] !== gen) {
                      marked[at] = gen;
                      blend(at);
                    }
                  }
              }
            }
          });
          return;
        }
        const x0 = Math.max(0, Math.floor(bounds.x * k));
        const y0 = Math.max(0, Math.floor(bounds.y * k));
        const x1 = Math.min(W - 1, Math.max(x0, Math.ceil((bounds.x + bounds.width) * k) - 1));
        const y1 = Math.min(H - 1, Math.max(y0, Math.ceil((bounds.y + bounds.height) * k) - 1));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) blend(y * W + x);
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
  }, [engine, source, labelColor, w, h, scale, redrawDelay]);

  // The visible area, as a polygon so rotated views are exact.
  useEffect(() => {
    const canvas = view.current;
    if (!engine || !canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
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
  }, [engine, w, h, scale, viewColor]);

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
        width: w,
        height: h,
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
