import {
  type ImageFilter,
  imageFilterMatrix,
  isIdentityFilter,
  type Rect,
  type Size,
  type ViewportAdapter,
  type ViewportAttachContext,
  type ViewTransform,
} from '@annotix/core';
import { ColorMatrixFilter, Container, Sprite, Texture } from 'pixi.js';

export interface ImageViewportOptions {
  /** A positioned element to render into. Its size is the view size. */
  element: HTMLElement;
  /** URL, Blob, or an already decoded image. */
  source: string | Blob | ImageBitmap | HTMLImageElement | HTMLCanvasElement;
  /** Min zoom relative to "fit". Default 0.5. */
  minZoom?: number;
  /** Max screen px per image px. Default 32. */
  maxScale?: number;
  /** Wheel zoom speed. Default 0.0015. */
  wheelSpeed?: number;
  /**
   * The image is split into textures of this edge so images larger than the GPU's
   * max texture size still load. Default 4096.
   */
  tileSize?: number;
}

export interface ImageViewport extends ViewportAdapter {
  zoomTo(scale: number, anchor?: [number, number]): void;
  fit(): void;
}

async function decode(
  source: ImageViewportOptions['source'],
): Promise<ImageBitmap | HTMLImageElement | HTMLCanvasElement> {
  if (typeof source === 'string') {
    const res = await fetch(source);
    if (!res.ok) throw new Error(`annotix: failed to load image ${source} (${res.status})`);
    return createImageBitmap(await res.blob());
  }
  if (source instanceof Blob) return createImageBitmap(source);
  if (source instanceof HTMLImageElement && !source.complete) await source.decode();
  return source;
}

/**
 * Viewport for ordinary images, drawn by PixiJS itself. Drag to pan, wheel to zoom.
 * For gigapixel images use @annotix/osd instead.
 */
export async function createImageViewport(opts: ImageViewportOptions): Promise<ImageViewport> {
  const el = opts.element;
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  el.style.touchAction = 'none';
  el.style.overflow = 'hidden';
  const img = await decode(opts.source);
  const imageSize: Size = {
    width: 'naturalWidth' in img ? img.naturalWidth : img.width,
    height: 'naturalHeight' in img ? img.naturalHeight : img.height,
  };
  const listeners = new Set<() => void>();
  let t: ViewTransform = { x: 0, y: 0, scale: 1, rotation: 0 };
  let navEnabled = true;
  let raf = 0;
  const notify = () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      for (const l of listeners) l();
    });
  };
  const size = (): Size => ({ width: el.clientWidth, height: el.clientHeight });
  const fitScale = () => {
    const s = size();
    return Math.min(s.width / imageSize.width, s.height / imageSize.height) || 1;
  };
  const clampScale = (s: number) =>
    Math.min(opts.maxScale ?? 32, Math.max(fitScale() * (opts.minZoom ?? 0.5), s));

  const fitBounds = (r: Rect) => {
    const s = size();
    const scale = clampScale(Math.min(s.width / r.width, s.height / r.height));
    t = {
      x: s.width / 2 - (r.x + r.width / 2) * scale,
      y: s.height / 2 - (r.y + r.height / 2) * scale,
      scale,
      rotation: 0,
    };
    notify();
  };
  const fit = () => fitBounds({ x: 0, y: 0, ...imageSize });

  const zoomTo = (scale: number, anchor?: [number, number]) => {
    const s = size();
    const [ax, ay] = anchor ?? [s.width / 2, s.height / 2];
    const next = clampScale(scale);
    const k = next / t.scale;
    t = { ...t, scale: next, x: ax - (ax - t.x) * k, y: ay - (ay - t.y) * k };
    notify();
  };

  // ---- navigation ----
  let drag: { id: number; x: number; y: number } | null = null;
  const onDown = (e: PointerEvent) => {
    if (!navEnabled || e.button !== 0 || drag) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    el.setPointerCapture(e.pointerId);
    el.style.cursor = 'grabbing';
  };
  const onMove = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    t = { ...t, x: t.x + e.clientX - drag.x, y: t.y + e.clientY - drag.y };
    drag.x = e.clientX;
    drag.y = e.clientY;
    notify();
  };
  const onUp = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null;
    el.style.cursor = '';
  };
  const onWheel = (e: WheelEvent) => {
    if (!navEnabled) return;
    e.preventDefault();
    const r = el.getBoundingClientRect();
    const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    zoomTo(t.scale * Math.exp(-delta * (opts.wheelSpeed ?? 0.0015)), [
      e.clientX - r.left,
      e.clientY - r.top,
    ]);
  };
  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onUp);
  el.addEventListener('wheel', onWheel, { passive: false });
  const ro = new ResizeObserver(() => notify());
  ro.observe(el);

  let imageContainer: Container | null = null;
  let imageFilter: ImageFilter | null = null;
  let requestRender = () => {};
  const applyFilter = () => {
    if (!imageContainer) return;
    if (isIdentityFilter(imageFilter)) imageContainer.filters = [];
    else {
      // Gamma isn't a linear op; the colour matrix covers the rest (GPU, no pixel copies).
      const f = new ColorMatrixFilter();
      f.matrix = imageFilterMatrix(imageFilter as ImageFilter) as typeof f.matrix;
      imageContainer.filters = [f];
    }
    requestRender();
  };
  fit();

  return {
    mountElement: el,
    eventElement: el,
    imageSize,
    getTransform: () => t,
    getSize: size,
    setNavigationEnabled(on) {
      navEnabled = on;
      if (!on) drag = null;
    },
    onChange(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    fitBounds,
    panTo([x, y]) {
      const s = size();
      t = { ...t, x: s.width / 2 - x * t.scale, y: s.height / 2 - y * t.scale };
      notify();
    },
    fit,
    zoomTo,
    zoomBy(factor, anchor) {
      zoomTo(t.scale * factor, [anchor[0], anchor[1]]);
    },
    panBy(dx, dy) {
      t = { ...t, x: t.x + dx, y: t.y + dy };
      notify();
    },
    setImageFilter(filter) {
      imageFilter = filter;
      applyFilter();
    },
    async attach(ctx: ViewportAttachContext) {
      requestRender = ctx.requestRender;
      const layer = ctx.imageLayer as Container;
      imageContainer = new Container({ label: 'annotix:image-tiles' });
      const ts = opts.tileSize ?? 4096;
      for (let y = 0; y < imageSize.height; y += ts) {
        for (let x = 0; x < imageSize.width; x += ts) {
          const w = Math.min(ts, imageSize.width - x);
          const h = Math.min(ts, imageSize.height - y);
          const piece = await createImageBitmap(img, x, y, w, h);
          const sprite = new Sprite(Texture.from(piece));
          sprite.position.set(x, y);
          imageContainer.addChild(sprite);
        }
      }
      layer.addChild(imageContainer);
      applyFilter();
      ctx.requestRender();
    },
    destroy() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      el.removeEventListener('wheel', onWheel);
      listeners.clear();
      imageContainer?.destroy({ children: true, texture: true });
    },
  };
}
