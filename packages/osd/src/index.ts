import {
  AnnotixError,
  imageFilterMatrix,
  isIdentityFilter,
  transformFromSamples,
} from '@annotix/core';
import type { ImageFilter, Rect, Size, ViewportAdapter, ViewTransform } from '@annotix/core';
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
    const onFail = (event: OpenSeadragon.OpenFailedEvent) => {
      viewer.world.removeHandler('add-item', onAdd);
      reject(new AnnotixError('LOAD', `OpenSeadragon failed to open: ${event.message}.`));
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
  const mount = viewer.canvas;
  const point = OpenSeadragon.Point;

  // Sample where three image points land; this captures zoom, rotation and flip exactly.
  const ref = 1_000_000;
  // OSD's coordinate helpers ignore flips, while its drawer mirrors the canvas (viewport flip)
  // or the image (item flip). Apply both here so the overlay matches what is drawn.
  const toScreen = (x: number, y: number): [number, number] => {
    const ix = item.getFlip?.() ? imageSize.width - x : x;
    const position = item.imageToViewerElementCoordinates(new point(ix, y));
    return [viewer.viewport.getFlip() ? mount.clientWidth - position.x : position.x, position.y];
  };
  const getTransform = (): ViewTransform =>
    transformFromSamples(toScreen(0, 0), toScreen(ref, 0), toScreen(0, ref), ref);

  const listeners = new Set<() => void>();
  const fire = () => {
    for (const l of listeners) l();
  };
  viewer.addHandler('update-viewport', fire);
  viewer.addHandler('resize', fire);

  const svgRef: { el?: SVGSVGElement } = {};
  return {
    viewer,
    mountElement: mount,
    eventElement: viewer.element,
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
    fitBounds(rect: Rect, immediately = false) {
      viewer.viewport.fitBounds(
        item.imageToViewportRectangle(rect.x, rect.y, rect.width, rect.height),
        immediately,
      );
    },
    panTo([x, y], immediately = false) {
      viewer.viewport.panTo(item.imageToViewportCoordinates(x, y), immediately);
    },
    zoomBy(factor, [ax, ay], immediately = false) {
      // OSD's pixel helpers ignore a viewport flip; mirror x like toScreen does.
      const x = viewer.viewport.getFlip() ? mount.clientWidth - ax : ax;
      const anchor = viewer.viewport.pointFromPixel(new point(x, ay), true);
      viewer.viewport.zoomBy(factor, anchor, immediately);
      viewer.viewport.applyConstraints(immediately);
    },
    panBy(dx, dy, immediately = false) {
      const delta = new point(viewer.viewport.getFlip() ? -dx : dx, dy);
      // Dragging the image right moves the view center left.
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
      const canvas = viewer.drawer.canvas;
      if (!(canvas instanceof HTMLCanvasElement)) return undefined;
      const filter = canvas.style.filter;
      return { source: canvas, filter: filter && filter !== 'none' ? filter : undefined };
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
 * Filters OpenSeadragon's own drawing surface with an SVG color matrix (GPU-composited by the
 * browser). The annotix overlay canvas is a sibling, so labels keep their true colors.
 */
function applyImageFilter(
  viewer: OpenSeadragon.Viewer,
  filter: ImageFilter | undefined,
  ref: { el?: SVGSVGElement },
): void {
  // The HTML drawer has a div here, not a canvas; both take a CSS filter.
  const target = viewer.drawer?.canvas ?? viewer.drawer?.container;
  if (!target) return;
  if (!filter || isIdentityFilter(filter)) {
    target.style.filter = '';
    return;
  }
  const f = filter;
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
  draw(ctx: CanvasRenderingContext2D, transform: ViewTransform, size: Size): void;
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
  const nav = viewer.navigator;
  if (!nav)
    throw new AnnotixError('UNSUPPORTED', 'The viewer has no navigator; set showNavigator.');
  const host = nav.canvas;
  const canvas = document.createElement('canvas');
  Object.assign(canvas.style, {
    position: 'absolute',
    inset: '0',
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
  });
  host.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new AnnotixError('UNSUPPORTED', 'No 2D canvas context is available.');
  const point = OpenSeadragon.Point;
  let last = '';

  const transform = (): ViewTransform | undefined => {
    const item = nav.world.getItemAt(options.itemIndex ?? 0);
    if (!item) return undefined;
    const size = item.getContentSize();
    const toNav = (x: number, y: number): [number, number] => {
      const ix = item.getFlip?.() ? size.x - x : x;
      const position = item.imageToViewerElementCoordinates(new point(ix, y));
      return [nav.viewport.getFlip() ? host.clientWidth - position.x : position.x, position.y];
    };
    const ref = 1_000_000;
    return transformFromSamples(toNav(0, 0), toNav(ref, 0), toNav(0, ref), ref);
  };

  const paint = (force: boolean) => {
    const view = transform();
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (!view || !w || !h) return;
    const key = `${view.x},${view.y},${view.scale},${view.rotation},${view.flipped},${w},${h}`;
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
    options.draw(ctx, view, { width: w, height: h });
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
