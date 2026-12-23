import {
  type ImageFilter,
  imageFilterMatrix,
  isIdentityFilter,
  type Rect,
  type Size,
  transformFromSamples,
  type ViewportAdapter,
  type ViewTransform,
} from '@annotix/core';
import OpenSeadragon from 'openseadragon';

export interface OsdViewportOptions {
  /** Which world item the annotations belong to. Default 0. */
  itemIndex?: number;
}

export interface OsdViewport extends ViewportAdapter {
  readonly viewer: OpenSeadragon.Viewer;
}

function waitForItem(
  viewer: OpenSeadragon.Viewer,
  index: number,
): Promise<OpenSeadragon.TiledImage> {
  const existing = viewer.world.getItemAt(index);
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve, reject) => {
    const onAdd = () => {
      const item = viewer.world.getItemAt(index);
      if (!item) return;
      viewer.world.removeHandler('add-item', onAdd);
      viewer.removeHandler('open-failed', onFail);
      resolve(item);
    };
    const onFail = (e: unknown) => {
      viewer.world.removeHandler('add-item', onAdd);
      reject(
        new Error(
          `annotix: OpenSeadragon failed to open (${(e as { message?: string }).message ?? 'unknown'})`,
        ),
      );
    };
    viewer.world.addHandler('add-item', onAdd);
    viewer.addOnceHandler('open-failed', onFail);
  });
}

/**
 * Adapts an OpenSeadragon viewer. The overlay is redrawn inside OSD's own `update-viewport`
 * event, so it never lags a frame behind the image while panning or zooming.
 * Rotated and flipped viewers are supported.
 */
export async function createOsdViewport(
  viewer: OpenSeadragon.Viewer,
  options: OsdViewportOptions = {},
): Promise<OsdViewport> {
  const item = await waitForItem(viewer, options.itemIndex ?? 0);
  const content = item.getContentSize();
  const imageSize: Size = { width: content.x, height: content.y };
  const mount = viewer.canvas as HTMLElement;
  const P = OpenSeadragon.Point;

  // Sample where three image points land; this captures zoom, rotation and flip exactly.
  const ref = 1_000_000;
  // OSD's coordinate helpers ignore flips, while its drawer mirrors the canvas (viewport flip)
  // or the image (item flip). Apply both here so the overlay matches what is drawn.
  const toScreen = (x: number, y: number): [number, number] => {
    const ix = item.getFlip?.() ? imageSize.width - x : x;
    const p = item.imageToViewerElementCoordinates(new P(ix, y));
    return [viewer.viewport.getFlip() ? mount.clientWidth - p.x : p.x, p.y];
  };
  const getTransform = (): ViewTransform =>
    transformFromSamples(toScreen(0, 0), toScreen(ref, 0), toScreen(0, ref), ref);

  const listeners = new Set<() => void>();
  const fire = () => {
    for (const l of listeners) l();
  };
  viewer.addHandler('update-viewport', fire);
  viewer.addHandler('resize', fire);

  const svgRef: { el: SVGSVGElement | null } = { el: null };
  return {
    viewer,
    mountElement: mount,
    eventElement: viewer.element as HTMLElement,
    imageSize,
    getTransform,
    getSize: () => ({ width: mount.clientWidth, height: mount.clientHeight }),
    setNavigationEnabled(on) {
      viewer.setMouseNavEnabled(on);
    },
    onChange(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    fitBounds(r: Rect, immediately = false) {
      viewer.viewport.fitBounds(
        item.imageToViewportRectangle(r.x, r.y, r.width, r.height),
        immediately,
      );
    },
    panTo([x, y], immediately = false) {
      viewer.viewport.panTo(item.imageToViewportCoordinates(x, y), immediately);
    },
    zoomBy(factor, [ax, ay], immediately = false) {
      // OSD's pixel helpers ignore a viewport flip; mirror x like toScreen does.
      const x = viewer.viewport.getFlip() ? mount.clientWidth - ax : ax;
      const anchor = viewer.viewport.pointFromPixel(new P(x, ay), true);
      viewer.viewport.zoomBy(factor, anchor, immediately);
      viewer.viewport.applyConstraints(immediately);
    },
    panBy(dx, dy, immediately = false) {
      const delta = new P(viewer.viewport.getFlip() ? -dx : dx, dy);
      // Dragging the image right moves the view centre left.
      viewer.viewport.panBy(
        viewer.viewport.deltaPointsFromPixels(delta, true).times(-1),
        immediately,
      );
    },
    setImageFilter(filter) {
      applyImageFilter(viewer, filter, svgRef);
    },
    captureImage() {
      // OSD draws (also with its WebGL drawer) into a 2D output canvas we can copy.
      const c = (viewer.drawer as unknown as { canvas?: unknown }).canvas;
      if (!(c instanceof HTMLCanvasElement)) return null;
      const filter = c.style.filter;
      return { source: c, filter: filter && filter !== 'none' ? filter : undefined };
    },
    destroy() {
      svgRef.el?.remove();
      viewer.removeHandler('update-viewport', fire);
      viewer.removeHandler('resize', fire);
      listeners.clear();
    },
  };
}

let filterSeq = 0;

/**
 * Filters OpenSeadragon's own drawing surface with an SVG colour matrix (GPU-composited by the
 * browser). The annotix overlay canvas is a sibling, so labels keep their true colours.
 */
function applyImageFilter(
  viewer: OpenSeadragon.Viewer,
  filter: ImageFilter | null,
  ref: { el: SVGSVGElement | null },
): void {
  const drawer = viewer.drawer as unknown as { canvas?: HTMLElement; container?: HTMLElement };
  const target = drawer.canvas ?? drawer.container;
  if (!target) return;
  if (isIdentityFilter(filter)) {
    target.style.filter = '';
    return;
  }
  const f = filter as ImageFilter;
  const ns = 'http://www.w3.org/2000/svg';
  if (!ref.el) {
    ref.el = document.createElementNS(ns, 'svg');
    ref.el.setAttribute('width', '0');
    ref.el.setAttribute('height', '0');
    ref.el.style.position = 'absolute';
    ref.el.dataset.annotixFilter = String(++filterSeq);
    document.body.appendChild(ref.el);
  }
  const id = `annotix-image-filter-${ref.el.dataset.annotixFilter}`;
  const g = f.gamma ?? 1;
  const gamma =
    g === 1
      ? ''
      : `<feComponentTransfer>${['R', 'G', 'B'].map((c) => `<feFunc${c} type="gamma" amplitude="1" exponent="${1 / g}" offset="0"/>`).join('')}</feComponentTransfer>`;
  ref.el.innerHTML = `<filter id="${id}" color-interpolation-filters="sRGB">${gamma}<feColorMatrix type="matrix" values="${imageFilterMatrix(f).join(' ')}"/></filter>`;
  target.style.filter = `url(#${id})`;
}

export interface NavigatorLayerOptions {
  /**
   * Paint on the navigator (minimap). `t` maps image px to navigator CSS px; the context is
   * already scaled for the device pixel ratio and cleared. Keep it cheap: draw dots or
   * bounds, not full shapes, and call `redraw()` when your data changes (debounce edits).
   */
  draw(ctx: CanvasRenderingContext2D, t: ViewTransform, size: Size): void;
  /** Which world item of the navigator. Default 0. */
  itemIndex?: number;
}

export interface NavigatorLayer {
  redraw(): void;
  destroy(): void;
}

/**
 * A 2D canvas over OpenSeadragon's navigator, under its view rectangle, for showing where
 * annotations are on the whole image. Needs `showNavigator: true`. Follows the navigator's
 * size, rotation and flip; redraws only when those change or you call `redraw()`.
 */
export function addNavigatorLayer(
  viewer: OpenSeadragon.Viewer,
  options: NavigatorLayerOptions,
): NavigatorLayer {
  const nav = viewer.navigator as OpenSeadragon.Viewer | undefined;
  if (!nav) throw new Error('annotix: the viewer has no navigator (showNavigator: true)');
  const host = nav.canvas as HTMLElement;
  const canvas = document.createElement('canvas');
  Object.assign(canvas.style, {
    position: 'absolute',
    inset: '0',
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
  });
  host.appendChild(canvas);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  const P = OpenSeadragon.Point;
  let last = '';

  const transform = (): ViewTransform | null => {
    const item = nav.world.getItemAt(options.itemIndex ?? 0);
    if (!item) return null;
    const size = item.getContentSize();
    const toNav = (x: number, y: number): [number, number] => {
      const ix = item.getFlip?.() ? size.x - x : x;
      const p = item.imageToViewerElementCoordinates(new P(ix, y));
      return [nav.viewport.getFlip() ? host.clientWidth - p.x : p.x, p.y];
    };
    const ref = 1_000_000;
    return transformFromSamples(toNav(0, 0), toNav(ref, 0), toNav(0, ref), ref);
  };

  const paint = (force: boolean) => {
    const t = transform();
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (!t || !w || !h) return;
    const key = `${t.x},${t.y},${t.scale},${t.rotation},${t.flipped},${w},${h}`;
    if (!force && key === last) return;
    last = key;
    const dpr = globalThis.devicePixelRatio ?? 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    options.draw(ctx, t, { width: w, height: h });
  };
  const onUpdate = () => paint(false);
  nav.addHandler('update-viewport', onUpdate);
  nav.addHandler('resize', onUpdate);
  nav.world.addHandler('add-item', onUpdate);
  paint(true);
  return {
    redraw: () => paint(true),
    destroy() {
      nav.removeHandler('update-viewport', onUpdate);
      nav.removeHandler('resize', onUpdate);
      nav.world.removeHandler('add-item', onUpdate);
      canvas.remove();
    },
  };
}
