import { AnnotixError, imageFilterMatrix, isIdentityFilter } from '@annotix/core';
import type {
  ImageFilter,
  Point,
  Rect,
  Size,
  ViewportAdapter,
  ViewportAttachContext,
  ViewTransform,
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
  zoomTo(scale: number, anchor?: Point): void;
  fit(): void;
}

async function decode(
  source: ImageViewportOptions['source'],
): Promise<ImageBitmap | HTMLImageElement | HTMLCanvasElement> {
  if (typeof source === 'string') {
    const res = await fetch(source);
    if (!res.ok) throw new AnnotixError('LOAD', `Failed to load ${source} (${res.status}).`);
    return createImageBitmap(await res.blob());
  }
  if (source instanceof Blob) return createImageBitmap(source);
  if (source instanceof HTMLImageElement && !source.complete) await source.decode();
  return source;
}

const isColorMatrix = (m: number[]): m is ColorMatrixFilter['matrix'] => m.length === 20;

/**
 * Viewport for ordinary images, drawn by PixiJS itself. Drag to pan, wheel to zoom.
 * For gigapixel images use @annotix/osd instead.
 */
export async function createImageViewport(options: ImageViewportOptions): Promise<ImageViewport> {
  const element = options.element;
  if (getComputedStyle(element).position === 'static') element.style.position = 'relative';
  element.style.touchAction = 'none';
  element.style.overflow = 'hidden';
  const img = await decode(options.source);
  const imageSize: Size = {
    width: 'naturalWidth' in img ? img.naturalWidth : img.width,
    height: 'naturalHeight' in img ? img.naturalHeight : img.height,
  };
  const listeners = new Set<() => void>();
  let transform: ViewTransform = { x: 0, y: 0, scale: 1, rotation: 0 };
  let navEnabled = true;
  let raf = 0;
  const notify = () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      for (const l of listeners) l();
    });
  };
  const size = (): Size => ({ width: element.clientWidth, height: element.clientHeight });
  const fitScale = () => {
    const s = size();
    return Math.min(s.width / imageSize.width, s.height / imageSize.height) || 1;
  };
  const clampScale = (s: number) =>
    Math.min(options.maxScale ?? 32, Math.max(fitScale() * (options.minZoom ?? 0.5), s));

  const fitBounds = (rect: Rect) => {
    const s = size();
    const scale = clampScale(Math.min(s.width / rect.width, s.height / rect.height));
    transform = {
      x: s.width / 2 - (rect.x + rect.width / 2) * scale,
      y: s.height / 2 - (rect.y + rect.height / 2) * scale,
      scale,
      rotation: 0,
    };
    notify();
  };
  const fit = () => fitBounds({ x: 0, y: 0, ...imageSize });

  const zoomTo = (scale: number, anchor?: Point) => {
    const s = size();
    const [ax, ay] = anchor ?? [s.width / 2, s.height / 2];
    const next = clampScale(scale);
    const k = next / transform.scale;
    transform = {
      ...transform,
      scale: next,
      x: ax - (ax - transform.x) * k,
      y: ay - (ay - transform.y) * k,
    };
    notify();
  };

  // ---- navigation ----
  let drag: { id: number; x: number; y: number } | null = null;
  const onDown = (event: PointerEvent) => {
    if (!navEnabled || event.button !== 0 || drag) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    element.setPointerCapture(event.pointerId);
    element.style.cursor = 'grabbing';
  };
  const onMove = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.id) return;
    transform = {
      ...transform,
      x: transform.x + event.clientX - drag.x,
      y: transform.y + event.clientY - drag.y,
    };
    drag.x = event.clientX;
    drag.y = event.clientY;
    notify();
  };
  const onUp = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.id) return;
    drag = null;
    element.style.cursor = '';
  };
  const onWheel = (event: WheelEvent) => {
    if (!navEnabled) return;
    event.preventDefault();
    const rect = element.getBoundingClientRect();
    const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
    zoomTo(transform.scale * Math.exp(-delta * (options.wheelSpeed ?? 0.0015)), [
      event.clientX - rect.left,
      event.clientY - rect.top,
    ]);
  };
  element.addEventListener('pointerdown', onDown);
  element.addEventListener('pointermove', onMove);
  element.addEventListener('pointerup', onUp);
  element.addEventListener('pointercancel', onUp);
  element.addEventListener('wheel', onWheel, { passive: false });
  const observer = new ResizeObserver(() => notify());
  observer.observe(element);

  let imageContainer: Container | null = null;
  let imageFilter: ImageFilter | undefined;
  let requestRender = () => {};
  const applyFilter = () => {
    if (!imageContainer) return;
    const matrix =
      imageFilter && !isIdentityFilter(imageFilter) ? imageFilterMatrix(imageFilter) : null;
    if (!matrix) imageContainer.filters = [];
    else {
      // Gamma isn't a linear op; the color matrix covers the rest (GPU, no pixel copies).
      const f = new ColorMatrixFilter();
      if (isColorMatrix(matrix)) f.matrix = matrix;
      imageContainer.filters = [f];
    }
    requestRender();
  };
  fit();

  return {
    mountElement: element,
    eventElement: element,
    imageSize,
    getTransform: () => transform,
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
      transform = {
        ...transform,
        x: s.width / 2 - x * transform.scale,
        y: s.height / 2 - y * transform.scale,
      };
      notify();
    },
    fit,
    zoomTo,
    zoomBy(factor, anchor) {
      zoomTo(transform.scale * factor, anchor);
    },
    panBy(dx, dy) {
      transform = { ...transform, x: transform.x + dx, y: transform.y + dy };
      notify();
    },
    setImageFilter(filter) {
      imageFilter = filter;
      applyFilter();
    },
    async attach(ctx: ViewportAttachContext) {
      requestRender = ctx.requestRender;
      const layer = ctx.imageLayer;
      if (!(layer instanceof Container))
        throw new AnnotixError('UNSUPPORTED', 'This viewport needs the @annotix/pixi renderer.');
      imageContainer = new Container({ label: 'annotix:image-tiles' });
      const tileSize = options.tileSize ?? 4096;
      for (let y = 0; y < imageSize.height; y += tileSize) {
        for (let x = 0; x < imageSize.width; x += tileSize) {
          const w = Math.min(tileSize, imageSize.width - x);
          const h = Math.min(tileSize, imageSize.height - y);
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
      observer.disconnect();
      element.removeEventListener('pointerdown', onDown);
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerup', onUp);
      element.removeEventListener('pointercancel', onUp);
      element.removeEventListener('wheel', onWheel);
      listeners.clear();
      imageContainer?.destroy({ children: true, texture: true });
    },
  };
}
