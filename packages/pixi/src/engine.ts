import {
  AnnotixError,
  Emitter,
  expandRect,
  imageToScreen,
  isShapeType,
  screenToImage,
  unionRect,
  visibleImageBounds,
} from '@annotix/core';
import type {
  Annotation,
  ImageFilter,
  MaskData,
  MaskShape,
  Point,
  Rect,
  Size,
  ViewportAdapter,
  ViewTransform,
} from '@annotix/core';
import { Application, Container } from 'pixi.js';
import type { ApplicationOptions } from 'pixi.js';

import { AnnotationLayer } from './annotation-layer';
import type { LayerStats } from './annotation-layer';
import { DecoratorLayer } from './decorator-layer';
import type { AnyDecoratorSpec, HtmlDecoratorSpec, PixiDecoratorSpec } from './decorator-layer';
import { GuideLayer } from './guides';
import type { GuideOptions } from './guides';
import { MaskLayer } from './mask-layer';
import type { MaskStyle } from './mask-layer';
import { builtinShapes } from './shapes';
import type { ShapeRenderer } from './shapes';
import { defaultStyle } from './style';
import type { AnnotationState, StyleFunction } from './style';

export interface AnnotixOptions {
  viewport: ViewportAdapter;
  style?: StyleFunction;
  /** Extra or overriding shape renderers. */
  shapes?: Readonly<Record<string, ShapeRenderer>>;
  /** Image px per chunk edge. Default 2048. */
  chunkSize?: number;
  /** Approximate vertices rebuilt per frame. Default 60,000. */
  rebuildBudget?: number;
  /** Mask texels uploaded per frame. Default 4,194,304 (16 full tiles). */
  maskTexelBudget?: number;
  /** ms an updated annotation stays outside its chunk. Default 400. */
  activeMs?: number;
  /** Default hit-test tolerance in screen px. Default 4. */
  hitTolerance?: number;
  /** Passed to PixiJS `Application.init`. */
  pixi?: Partial<ApplicationOptions>;
}

export interface AnnotixPointerEvent {
  readonly type:
    | 'pointerdown'
    | 'pointermove'
    | 'pointerup'
    | 'pointercancel'
    | 'dblclick'
    | 'wheel';
  readonly original: PointerEvent | MouseEvent | WheelEvent;
  /** Image px. */
  readonly image: Point;
  /** CSS px relative to the viewport element. */
  readonly screen: Point;
  /** `'mouse'`, `'pen'` or `'touch'`. */
  readonly pointerType: string;
  /**
   * 0–1. Pens report real pressure; a pressed mouse button reads 0.5 and touch is usually 0.5
   * (or real force where the hardware has it). 0 when nothing is pressed.
   */
  readonly pressure: number;
  /**
   * Every position the pointer passed since the last `pointermove`, in image px. Pens and
   * high-rate mice report several per frame; use them for smooth strokes. Otherwise `[image]`.
   */
  samples(): readonly Point[];
  /** Stops the viewer from panning/zooming for this event (e.g. while your tool draws). */
  preventNavigation(): void;
  /** Do not pass this event to lower-priority listeners (e.g. an editor handle took the click). */
  stopPropagation(): void;
}

export interface AnnotixEvents {
  pointerdown: AnnotixPointerEvent;
  pointermove: AnnotixPointerEvent;
  pointerup: AnnotixPointerEvent;
  pointercancel: AnnotixPointerEvent;
  dblclick: AnnotixPointerEvent;
  wheel: AnnotixPointerEvent;
  /** Transform or size changed. */
  viewchange: { readonly transform: ViewTransform; readonly size: Size };
  /** After each rendered frame. */
  render: AnnotixStats;
  /**
   * Annotation data changed through the engine API (once per call, not per annotation).
   * `reset` = `setAnnotations`/`clear`. Use it to keep lists, panels or your store in sync.
   */
  change: AnnotixChange;
  /** An annotation's state flags changed (selected, hovered, hidden, ...). */
  statechange: { readonly ids: readonly string[]; readonly flags: readonly string[] };
  /** Pixels of a mask added with `addMask` changed (once per paint call or batch). */
  maskchange: { readonly id: string };
}

export interface AnnotixChange {
  readonly type: 'add' | 'update' | 'remove' | 'reset';
  /** Affected ids (empty for `reset`). */
  readonly ids: readonly string[];
}

export interface AnnotixStats extends LayerStats {
  /** Whole frame (layers + PixiJS render submit), ms. */
  readonly frameMs: number;
  /** Annotation layer culling/rebuilds, ms. */
  readonly annotationsMs: number;
  /** Mask texture updates, ms. */
  readonly masksMs: number;
  /** Decorator selection/placement, ms. */
  readonly decoratorsMs: number;
  /** PixiJS render submit, ms. */
  readonly renderMs: number;
  readonly scale: number;
  readonly maskTiles: number;
  /** Decompressed mask memory (bytes). */
  readonly maskRawBytes: number;
  /** Compressed mask memory (bytes). */
  readonly maskCompressedBytes: number;
  readonly decorations: number;
}

export interface HitTestOptions {
  /** Screen px. */
  tolerance?: number;
  /** Return every hit instead of only the top one. */
  all?: boolean;
  filter?: (annotation: Annotation) => boolean;
}

export interface MaskHandle {
  readonly id: string;
  readonly data: MaskData;
  setStyle(style: Partial<MaskStyle>): void;
  remove(): void;
}

/** `Array.isArray` that also narrows readonly arrays. */
function isList<T>(value: T | readonly T[]): value is readonly T[] {
  return Array.isArray(value);
}

/** Listens in the capture phase; returns the unsubscribe function. */
function listen<K extends AnnotixPointerEvent['type']>(
  target: HTMLElement | Window,
  type: K,
  handler: (event: HTMLElementEventMap[K]) => void,
  passive?: boolean,
): () => void {
  const on: EventListenerObject = { handleEvent: handler };
  target.addEventListener(type, on, { capture: true, passive });
  return () => target.removeEventListener(type, on, { capture: true });
}

/** The engine: owns the layers, the frame loop and pointer input. Create one with `createAnnotix`. */
export class Annotix {
  readonly app: Application;
  readonly viewport: ViewportAdapter;
  /**
   * `world` is in image px and holds `image`, `masks`, `annotations` and `overlay` (yours, for drafts/handles).
   * `screen` is in CSS px and sits on top (yours, for cursors/labels).
   */
  readonly layers: {
    world: Container;
    image: Container;
    masks: Container;
    annotations: Container;
    overlay: Container;
    screen: Container;
  };
  private readonly emitter = new Emitter<AnnotixEvents>();
  private readonly annotations: AnnotationLayer;
  private readonly maskLayer: MaskLayer;
  private readonly decorations: DecoratorLayer;
  private readonly guides = new GuideLayer();
  private readonly shapes: Map<string, ShapeRenderer>;
  private transform: ViewTransform = { x: 0, y: 0, scale: 1, rotation: 0 };
  private size: Size = { width: 0, height: 0 };
  private raf = 0;
  private destroyed = false;
  private readonly cleanups: (() => void)[] = [];
  /** Touch points down on the view (screen px), for two-finger pinch. */
  private readonly touches = new Map<number, Point>();
  private pinch: { active: boolean; ref: { center: Point; distance: number } | null } | null = null;
  private readonly hitTolerance: number;
  private lastStats: AnnotixStats | undefined;
  /** maskId → ids of mask annotations pointing at it. */
  private readonly maskRefs = new Map<string, Set<string>>();
  /** Masks that have backed a mask annotation at some point: hidden while none references them. */
  private readonly linkedMasks = new Set<string>();
  private readonly maskSubs = new Map<string, () => void>();

  /** Use `createAnnotix()`; the app must be initialized asynchronously. */
  constructor(
    app: Application,
    private readonly options: AnnotixOptions,
  ) {
    this.app = app;
    this.viewport = options.viewport;
    this.hitTolerance = options.hitTolerance ?? 4;
    this.shapes = new Map(
      Object.entries({
        ...builtinShapes,
        mask: this.createMaskRenderer(),
        ...options.shapes,
      }),
    );
    this.annotations = new AnnotationLayer(this.shapes, options.style ?? defaultStyle, {
      chunkSize: options.chunkSize ?? 2048,
      rebuildBudget: options.rebuildBudget ?? 60_000,
      activeMs: options.activeMs ?? 400,
      prepare: (graphics) => {
        // Tessellate, and pack the vertex buffers of parts too big to batch, while hidden.
        const contextSystem = app.renderer.graphicsContext;
        if (!contextSystem.updateGpuContext(graphics.context).isBatchable)
          contextSystem.getContextRenderData(graphics.context);
      },
    });
    this.maskLayer = new MaskLayer(() => this.requestRender(), {
      texelBudget: options.maskTexelBudget ?? 4 * 1024 * 1024,
    });
    const world = new Container({ label: 'annotix:world' });
    const image = new Container({ label: 'annotix:image' });
    const overlay = new Container({ label: 'annotix:overlay' });
    const screen = new Container({ label: 'annotix:screen' });
    this.decorations = new DecoratorLayer(this.annotations);
    world.addChild(
      image,
      this.guides.world,
      this.maskLayer.container,
      this.annotations.container,
      this.decorations.imageContainer,
      overlay,
    );
    app.stage.addChild(world, this.decorations.screenContainer, this.guides.screen, screen);
    this.layers = {
      world,
      image,
      masks: this.maskLayer.container,
      annotations: this.annotations.container,
      overlay,
      screen,
    };
  }

  /** @internal */
  async start(): Promise<void> {
    const viewport = this.viewport;
    const canvas = this.app.canvas;
    Object.assign(canvas.style, {
      position: 'absolute',
      inset: '0',
      width: '100%',
      height: '100%',
      pointerEvents: 'none',
    });
    viewport.mountElement.appendChild(canvas);
    viewport.mountElement.appendChild(this.decorations.htmlRoot);
    this.cleanups.push(() => canvas.remove());
    this.cleanups.push(() => this.decorations.destroy());
    // A drag on the viewer pans or edits. Text selected anywhere on the page would otherwise turn
    // it into a native drag-and-drop, and the browser cancels the pointer mid-gesture. Fields and
    // elements marked draggable inside HTML decorations keep their native behavior.
    const native = (event: Event) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest('input, textarea, [contenteditable], [draggable=true]')
      )
        return;
      event.preventDefault();
    };
    for (const type of ['dragstart', 'selectstart'] as const)
      viewport.mountElement.addEventListener(type, native);
    this.cleanups.push(() => {
      for (const type of ['dragstart', 'selectstart'] as const)
        viewport.mountElement.removeEventListener(type, native);
    });
    await viewport.attach?.({
      imageLayer: this.layers.image,
      requestRender: () => this.requestRender(),
    });
    this.cleanups.push(viewport.onChange(() => this.renderNow()));
    const observer = new ResizeObserver(() => this.renderNow());
    observer.observe(viewport.mountElement);
    this.cleanups.push(() => observer.disconnect());
    this.bindInput();
    this.watchPixelRatio();
    this.renderNow();
  }

  /** Re-render sharply when the window moves to a monitor with a different pixel ratio. */
  private watchPixelRatio(): void {
    if (this.options.pixi?.resolution !== undefined || typeof matchMedia === 'undefined') return;
    let mediaQuery: MediaQueryList | null = null;
    const listen = () => {
      mediaQuery = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
      mediaQuery.addEventListener('change', onChange, { once: true });
    };
    const onChange = () => {
      if (this.destroyed) return;
      this.app.renderer.resize(this.size.width, this.size.height, devicePixelRatio);
      this.annotations.invalidateAll();
      this.requestRender();
      listen();
    };
    listen();
    this.cleanups.push(() => mediaQuery?.removeEventListener('change', onChange));
  }

  // ---------- events ----------

  /**
   * Subscribes to an event. Listeners with a higher `priority` run first and can call
   * `event.stopPropagation()` on pointer events (editors use this to claim handle drags).
   */
  on<K extends keyof AnnotixEvents>(
    event: K,
    handler: (event: AnnotixEvents[K]) => void,
    options: { priority?: number } = {},
  ): () => void {
    return this.emitter.on(event, handler, options.priority ?? 0);
  }

  off<K extends keyof AnnotixEvents>(event: K, handler: (event: AnnotixEvents[K]) => void): void {
    this.emitter.off(event, handler);
  }

  // ---------- annotations ----------

  /** Replaces all annotations. Fast path for loading: bulk-builds the spatial index. */
  setAnnotations(list: Iterable<Annotation>): void {
    this.annotations.setAll(list);
    this.maskRefs.clear();
    for (const annotation of this.annotations.all()) {
      if (annotation.shape.type === 'mask') this.link(annotation, true, false);
    }
    this.syncAllMasks();
    this.decorations.invalidateAll();
    this.requestRender();
    this.emitChange('reset', []);
  }

  add(annotations: Annotation | readonly Annotation[]): void {
    for (const annotation of isList(annotations) ? annotations : [annotations]) {
      this.link(this.annotations.get(annotation.id), false);
      this.annotations.add(annotation);
      this.link(annotation, true);
      this.decorations.invalidate(annotation.id);
    }
    this.requestRender();
    this.emitChange(
      'add',
      isList(annotations) ? annotations.map((annotation) => annotation.id) : [annotations.id],
    );
  }

  /** Replaces annotations by id. Cheap to call every pointermove while dragging. */
  update(annotations: Annotation | readonly Annotation[]): void {
    for (const annotation of isList(annotations) ? annotations : [annotations]) {
      const previous = this.annotations.get(annotation.id);
      if (previous?.shape.type === 'mask' || annotation.shape.type === 'mask') {
        this.link(previous, false);
        this.annotations.update(annotation);
        this.link(annotation, true);
      } else {
        this.annotations.update(annotation);
      }
      this.decorations.invalidate(annotation.id);
    }
    this.requestRender();
    this.emitChange(
      'update',
      isList(annotations) ? annotations.map((annotation) => annotation.id) : [annotations.id],
    );
  }

  remove(id: string | readonly string[]): void {
    for (const annotationId of isList(id) ? id : [id]) {
      const previous = this.annotations.get(annotationId);
      this.annotations.remove(annotationId);
      this.link(previous, false);
      this.decorations.invalidate(annotationId);
    }
    this.requestRender();
    this.emitChange('remove', isList(id) ? id : [id]);
  }

  clear(): void {
    this.annotations.clear();
    this.maskRefs.clear();
    this.syncAllMasks();
    this.decorations.invalidateAll();
    this.requestRender();
    this.emitChange('reset', []);
  }

  /**
   * Puts annotations above (or below) everything else by giving them a new `zIndex`.
   * Returns the changes so you can record them for undo.
   */
  bringToFront(ids: readonly string[]): { before: Annotation; after: Annotation }[] {
    return this.restack(ids, 1);
  }

  sendToBack(ids: readonly string[]): { before: Annotation; after: Annotation }[] {
    return this.restack(ids, -1);
  }

  private restack(
    ids: readonly string[],
    direction: 1 | -1,
  ): { before: Annotation; after: Annotation }[] {
    const set = new Set(ids);
    let edge = 0;
    for (const annotation of this.annotations.all()) {
      if (set.has(annotation.id)) continue;
      const zIndex = annotation.zIndex ?? 0;
      edge = direction > 0 ? Math.max(edge, zIndex) : Math.min(edge, zIndex);
    }
    const out: { before: Annotation; after: Annotation }[] = [];
    for (const id of ids) {
      const before = this.annotations.get(id);
      if (!before) continue;
      const after = { ...before, zIndex: edge + direction };
      out.push({ before, after });
    }
    if (out.length > 0) this.update(out.map((change) => change.after));
    // Mask pixels have their own stack (below vector shapes); move them along.
    for (const { after } of out) {
      if (!isShapeType(after.shape, 'mask')) continue;
      const maskId = after.shape.maskId;
      if (direction > 0) this.maskLayer.raise(maskId);
      else this.maskLayer.lower(maskId);
    }
    this.requestRender();
    return out;
  }

  get(id: string): Annotation | undefined {
    return this.annotations.get(id);
  }

  /** A copy of every annotation. For scans over many, `forEach` avoids the copy. */
  getAll(): Annotation[] {
    return [...this.annotations.all()];
  }

  /**
   * Visits every annotation with its image-space bounds, in insertion order, without copying.
   * The cheapest way to count, filter or export 100K+ labels. Do not add or remove inside `visit`.
   */
  forEach(visit: (annotation: Annotation, bounds: Rect) => void): void {
    this.annotations.forEach(visit);
  }

  get count(): number {
    return this.annotations.size;
  }

  getBounds(id: string): Rect | undefined {
    return this.annotations.bounds(id);
  }

  // ---------- style & state ----------

  setStyle(style: StyleFunction): void {
    this.annotations.setStyle(style);
    this.syncAllMasks();
    this.decorations.invalidateAll();
    this.requestRender();
  }

  /** Re-run the style function for everything (e.g. after your class colors changed). */
  restyle(): void {
    this.annotations.invalidateAll();
    this.syncAllMasks();
    this.decorations.invalidateAll();
    this.requestRender();
  }

  getState(id: string): AnnotationState {
    return this.annotations.getState(id);
  }

  /** Drawn at all: not `hidden` and its style is `visible`. Hidden ones are skipped by hitTest. */
  isVisible(id: string): boolean {
    return this.annotations.isVisible(id);
  }

  setState(id: string | readonly string[], patch: AnnotationState): void {
    const ids = isList(id) ? id : [id];
    for (const annotationId of ids) {
      this.annotations.setState(annotationId, patch);
      this.syncMaskOf(annotationId);
      this.decorations.invalidate(annotationId);
    }
    this.requestRender();
    if (this.emitter.has('statechange'))
      this.emitter.emit('statechange', { ids, flags: Object.keys(patch) });
  }

  /** Sets `flag` on exactly these ids and clears it everywhere else. */
  setExclusiveState(flag: string, ids: readonly string[]): void {
    const keep = new Set(ids);
    const changed: string[] = [];
    for (const id of this.annotations.withState(flag)) {
      if (keep.has(id)) continue;
      this.annotations.setState(id, { [flag]: false });
      this.syncMaskOf(id);
      this.decorations.invalidate(id);
      changed.push(id);
    }
    for (const id of ids) {
      if (this.annotations.getState(id)[flag] || !this.annotations.get(id)) continue;
      this.annotations.setState(id, { [flag]: true });
      this.syncMaskOf(id);
      this.decorations.invalidate(id);
      changed.push(id);
    }
    if (changed.length === 0) return;
    this.requestRender();
    if (this.emitter.has('statechange'))
      this.emitter.emit('statechange', { ids: changed, flags: [flag] });
  }

  getIdsWithState(flag: string): string[] {
    return this.annotations.withState(flag);
  }

  registerShape<S>(type: string, renderer: ShapeRenderer<S>): void {
    this.shapes.set(type, renderer);
    this.annotations.invalidateAll();
    this.requestRender();
  }

  // ---------- queries ----------

  /** Annotations under an image-space point, smallest first. */
  hitTest(point: Point, options: HitTestOptions = {}): Annotation[] {
    const tolerance = (options.tolerance ?? this.hitTolerance) / this.transform.scale;
    const [x, y] = point;
    const out: { annotation: Annotation; area: number }[] = [];
    for (const id of this.annotations.index.search({
      x: x - tolerance,
      y: y - tolerance,
      width: tolerance * 2,
      height: tolerance * 2,
    })) {
      const annotation = this.annotations.get(id);
      if (!annotation || !this.annotations.isVisible(id)) continue;
      if (options.filter && !options.filter(annotation)) continue;
      if (
        !this.annotations.renderer(annotation.shape.type).hitTest(annotation.shape, x, y, tolerance)
      )
        continue;
      const bounds = this.annotations.bounds(id);
      if (!bounds) continue;
      out.push({ annotation, area: bounds.width * bounds.height });
    }
    // On top first (zIndex), then the smallest: it is the one you cannot click any other way.
    out.sort(
      (first, second) =>
        (second.annotation.zIndex ?? 0) - (first.annotation.zIndex ?? 0) ||
        first.area - second.area,
    );
    const list = out.map((hit) => hit.annotation);
    return options.all ? list : list.slice(0, 1);
  }

  /** Annotations whose bounds intersect an image-space rect. */
  query(rect: Rect): Annotation[] {
    const out: Annotation[] = [];
    this.annotations.forEachIn(rect, (annotation) => {
      out.push(annotation);
    });
    return out;
  }

  /**
   * Like `query`, without building an array, and with each annotation's bounds: for lists
   * and stats over hundreds of thousands of labels. Order unspecified.
   */
  forEachIn(
    rect: Rect,
    visit: (annotation: Annotation, bounds: Rect) => void,
    options: { visibleOnly?: boolean } = {},
  ): void {
    this.annotations.forEachIn(rect, visit, options.visibleOnly);
  }

  // ---------- decorations ----------

  /**
   * Attaches your own PixiJS objects or DOM elements to annotations (labels, badges, scores,
   * icons, buttons...). Annotix only creates them for visible annotations, caps how many
   * exist, budgets creation per frame and recycles them.
   */
  addDecorator<V extends Container>(id: string, spec: PixiDecoratorSpec<V>): void;
  addDecorator<V extends HTMLElement>(id: string, spec: HtmlDecoratorSpec<V>): void;
  addDecorator(id: string, spec: AnyDecoratorSpec): void {
    this.decorations.add(id, spec);
    this.requestRender();
  }

  removeDecorator(id: string): void {
    this.decorations.remove(id);
    this.requestRender();
  }

  /** Force decorators to refresh (e.g. after data they read outside the annotation changed). */
  refreshDecorators(annotationId?: string): void {
    if (annotationId) this.decorations.invalidate(annotationId);
    else this.decorations.invalidateAll();
    this.requestRender();
  }

  /** The live decoration view of an annotation, if it is currently shown. */
  getDecoration(decoratorId: string, annotationId: string): Container | HTMLElement | undefined {
    return this.decorations.getView(decoratorId, annotationId);
  }

  // ---------- masks ----------

  /** Renders a mask you own. Paint into `mask` and the view updates the changed tiles only. */
  addMask(id: string, mask: MaskData, style: MaskStyle): MaskHandle {
    this.maskSubs.get(id)?.();
    this.maskLayer.add(id, mask, style);
    // Mask annotations follow their pixels: bounds, hit area and decorators update as you paint.
    this.maskSubs.set(
      id,
      mask.onChange(() => {
        this.refreshMaskAnnotations(id);
        if (this.emitter.has('maskchange')) this.emitter.emit('maskchange', { id });
      }),
    );
    this.refreshMaskAnnotations(id);
    this.syncMask(id);
    return {
      id,
      data: mask,
      setStyle: (style) => this.maskLayer.setStyle(id, style),
      remove: () => this.removeMask(id),
    };
  }

  removeMask(id: string): void {
    this.maskSubs.get(id)?.();
    this.maskSubs.delete(id);
    this.linkedMasks.delete(id);
    this.maskLayer.remove(id);
    this.refreshMaskAnnotations(id);
  }

  getMask(id: string): MaskData | undefined {
    return this.maskLayer.get(id);
  }

  setMaskStyle(id: string, style: Partial<MaskStyle>): void {
    this.maskLayer.setStyle(id, style);
  }

  private createMaskRenderer(): ShapeRenderer<MaskShape> {
    const empty: Rect = { x: 0, y: 0, width: 0, height: 0 };
    const boundsOf = (shape: MaskShape): Rect | undefined => {
      const bounds = this.maskLayer.get(shape.maskId)?.getBounds();
      if (!bounds || !shape.offset) return bounds;
      return { ...bounds, x: bounds.x + shape.offset[0], y: bounds.y + shape.offset[1] };
    };
    return {
      bounds: (shape) => boundsOf(shape) ?? empty,
      hitTest: (shape, x, y) =>
        (this.maskLayer
          .get(shape.maskId)
          ?.getValue(x - (shape.offset?.[0] ?? 0), y - (shape.offset?.[1] ?? 0)) ?? 0) > 0,
      draw: (graphics, shape, style, ctx) => {
        // The pixels come from the mask layer; here only the selection/hover frame.
        if (!ctx.state.selected && !ctx.state.hovered) return;
        const bounds = boundsOf(shape);
        if (!bounds) return;
        graphics.rect(bounds.x, bounds.y, bounds.width, bounds.height).stroke({
          color: style.stroke ?? 0xffffff,
          width: style.strokeWidth * ctx.pixel,
          alpha: style.strokeAlpha,
        });
      },
      cost: () => 4,
      // Draws nothing unless selected or hovered: never a dot.
      dot: false,
    };
  }

  private emitChange(type: AnnotixChange['type'], ids: readonly string[]): void {
    if (this.emitter.has('change')) this.emitter.emit('change', { type, ids });
  }

  private link(annotation: Annotation | undefined, on: boolean, sync = true): void {
    if (!annotation || !isShapeType(annotation.shape, 'mask')) return;
    const maskId = annotation.shape.maskId;
    let refs = this.maskRefs.get(maskId);
    if (on) {
      if (!refs) {
        refs = new Set();
        this.maskRefs.set(maskId, refs);
      }
      refs.add(annotation.id);
      this.linkedMasks.add(maskId);
    } else {
      refs?.delete(annotation.id);
    }
    if (sync) this.syncMask(maskId);
  }

  private syncMaskOf(annotationId: string): void {
    const annotation = this.annotations.get(annotationId);
    if (annotation && isShapeType(annotation.shape, 'mask')) this.syncMask(annotation.shape.maskId);
  }

  /** Mask pixels follow their annotation: hidden when it is removed/hidden, stronger when selected/hovered. */
  private syncMask(maskId: string): void {
    let shown = false;
    let emphasis = false;
    for (const id of this.maskRefs.get(maskId) ?? []) {
      const state = this.annotations.getState(id);
      if (this.annotations.isVisible(id)) shown = true;
      if (state.selected || state.hovered) emphasis = true;
    }
    this.maskLayer.setFlags(maskId, {
      suppressed: this.linkedMasks.has(maskId) && !shown,
      emphasis,
      offset: this.maskOffset(maskId),
    });
  }

  /** Where the pixels of a mask are drawn: shifted by the `offset` of its mask annotation. */
  private maskOffset(maskId: string): readonly [number, number] {
    for (const id of this.maskRefs.get(maskId) ?? []) {
      const shape = this.annotations.get(id)?.shape;
      if (shape && isShapeType(shape, 'mask') && shape.offset) return shape.offset;
    }
    return [0, 0];
  }

  private syncAllMasks(): void {
    for (const id of this.maskLayer.ids()) this.syncMask(id);
  }

  private refreshMaskAnnotations(maskId: string): void {
    const refs = this.maskRefs.get(maskId);
    if (!refs || refs.size === 0) return;
    for (const id of refs) {
      const annotation = this.annotations.get(id);
      if (!annotation) continue;
      this.annotations.update(annotation);
      this.decorations.invalidate(id);
    }
    this.requestRender();
  }

  /** Mask ids with a non-zero value at an image point, top-most first. */
  hitTestMasks(point: Point): { id: string; value: number }[] {
    const out: { id: string; value: number }[] = [];
    for (const id of this.maskLayer.ids().reverse()) {
      const [ox, oy] = this.maskOffset(id);
      const value = this.maskLayer.get(id)?.getValue(point[0] - ox, point[1] - oy) ?? 0;
      if (value > 0) out.push({ id, value });
    }
    return out;
  }

  // ---------- guides ----------

  /** Pixel grid, regular grid and crosshair cursor. Pass `{}` to turn everything off. */
  setGuides(options: GuideOptions): void {
    this.guides.set(options);
    if (!options.crosshair) this.guides.setPointer(undefined);
    this.requestRender();
  }

  getGuides(): GuideOptions {
    return this.guides.get();
  }

  // ---------- image display ----------

  private imageFilter: ImageFilter | undefined;

  /**
   * Brightness, contrast, saturation, gamma, invert and channel toggles for the image only.
   * Labels keep their colors. Needs a viewport that implements `setImageFilter`
   * (both built-in viewports do; gamma is OpenSeadragon-only).
   */
  setImageFilter(filter: ImageFilter | undefined): void {
    this.imageFilter = filter && { ...filter };
    this.viewport.setImageFilter?.(this.imageFilter);
  }

  getImageFilter(): ImageFilter | undefined {
    return this.imageFilter && { ...this.imageFilter };
  }

  // ---------- navigation ----------

  /** Moves the view so `rect` (image px) fills it. Needs a viewport that implements `fitBounds`. */
  fitBounds(rect: Rect, options: { padding?: number; immediately?: boolean } = {}): void {
    const pad = options.padding ?? 0;
    this.viewport.fitBounds?.(
      {
        x: rect.x - pad,
        y: rect.y - pad,
        width: rect.width + pad * 2,
        height: rect.height + pad * 2,
      },
      options.immediately,
    );
  }

  /**
   * Center the view on an image point without changing the zoom. Uses the viewport's `panTo`,
   * else falls back to `fitBounds` with a view-sized rect (unrotated views only).
   */
  panTo(center: Point, options: { immediately?: boolean } = {}): void {
    if (this.viewport.panTo) {
      this.viewport.panTo(center, options.immediately);
      return;
    }
    const width = this.size.width / this.transform.scale;
    const height = this.size.height / this.transform.scale;
    this.fitBounds(
      { x: center[0] - width / 2, y: center[1] - height / 2, width, height },
      { immediately: options.immediately },
    );
  }

  /**
   * Pans (never zooms) just enough to bring the annotations' bounds on screen, if they are not.
   * Handy for keyboard navigation between labels. `margin` is in screen px. Default 40.
   */
  reveal(
    ids: string | readonly string[],
    options: { margin?: number; immediately?: boolean } = {},
  ): void {
    let rect: Rect | undefined;
    for (const id of isList(ids) ? ids : [ids]) {
      const bounds = this.annotations.bounds(id);
      if (bounds) rect = rect ? unionRect(rect, bounds) : { ...bounds };
    }
    if (!rect) return;
    // Check in screen space so rotated and flipped views are handled exactly.
    const margin = Math.min(options.margin ?? 40, this.size.width / 4, this.size.height / 4);
    const corners: Point[] = [
      [rect.x, rect.y],
      [rect.x + rect.width, rect.y],
      [rect.x, rect.y + rect.height],
      [rect.x + rect.width, rect.y + rect.height],
    ];
    let x0 = Number.POSITIVE_INFINITY;
    let y0 = Number.POSITIVE_INFINITY;
    let x1 = Number.NEGATIVE_INFINITY;
    let y1 = Number.NEGATIVE_INFINITY;
    for (const point of corners) {
      const [sx, sy] = imageToScreen(this.transform, point[0], point[1]);
      x0 = Math.min(x0, sx);
      y0 = Math.min(y0, sy);
      x1 = Math.max(x1, sx);
      y1 = Math.max(y1, sy);
    }
    // Move only as far as needed (center on an axis only when it does not fit), so stepping
    // through neighbors keeps the previous ones on screen.
    const shift = (lo: number, hi: number, length: number) =>
      hi - lo > length - 2 * margin
        ? (lo + hi) / 2 - length / 2
        : lo < margin
          ? lo - margin
          : hi > length - margin
            ? hi - (length - margin)
            : 0;
    const dx = shift(x0, x1, this.size.width);
    const dy = shift(y0, y1, this.size.height);
    if (!dx && !dy) return;
    this.panTo(this.screenToImage([this.size.width / 2 + dx, this.size.height / 2 + dy]), options);
  }

  /** Brings annotations into view. `padding` is a fraction of their size. Default 0.25. */
  focus(
    ids: string | readonly string[],
    options: { padding?: number; immediately?: boolean } = {},
  ): void {
    let rect: Rect | undefined;
    for (const id of isList(ids) ? ids : [ids]) {
      const bounds = this.annotations.bounds(id);
      if (bounds) rect = rect ? unionRect(rect, bounds) : { ...bounds };
    }
    if (!rect) return;
    const pad = Math.max(rect.width, rect.height, 1) * (options.padding ?? 0.25);
    this.fitBounds(rect, { padding: pad, immediately: options.immediately });
  }

  // ---------- coordinates ----------

  getTransform(): ViewTransform {
    return { ...this.transform };
  }

  imageToScreen(point: Point): Point {
    return imageToScreen(this.transform, point[0], point[1]);
  }

  screenToImage(point: Point): Point {
    return screenToImage(this.transform, point[0], point[1]);
  }

  /** Image-space rect currently on screen. */
  getVisibleBounds(): Rect {
    return visibleImageBounds(this.transform, this.size);
  }

  /** Image px per screen px. Multiply screen sizes by this to get image sizes. */
  get pixelSize(): number {
    return 1 / this.transform.scale;
  }

  getStats(): AnnotixStats | undefined {
    return this.lastStats;
  }

  // ---------- rendering ----------

  requestRender(): void {
    if (this.raf || this.destroyed) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.renderNow();
    });
  }

  /**
   * The current view as a canvas (device pixels): the image as displayed (with its image filter)
   * and everything Annotix draws: labels, masks, PixiJS decorators, guides, overlay.
   * HTML decorators are DOM elements and are not included.
   * Turn parts off with `{ image: false }` (transparent background) or `{ annotations: false }`.
   */
  snapshot(options: { image?: boolean; annotations?: boolean } = {}): HTMLCanvasElement {
    const withImage = options.image !== false;
    const withLabels = options.annotations !== false;
    const source = this.app.canvas;
    const out = document.createElement('canvas');
    out.width = source.width;
    out.height = source.height;
    const ctx = out.getContext('2d');
    if (!ctx) throw new AnnotixError('UNSUPPORTED', 'No 2D canvas context is available.');
    const captured = withImage ? this.viewport.captureImage?.() : undefined;
    if (captured) {
      if (captured.filter) ctx.filter = captured.filter;
      ctx.drawImage(captured.source, 0, 0, out.width, out.height);
      ctx.filter = 'none';
    }
    // Hide what was not asked for, render and copy right away (the WebGL buffer is only
    // guaranteed until this task ends).
    const imageLayer = this.layers.image;
    const hidden: Container[] = [];
    const hide = (container: Container) => {
      if (container.visible) {
        container.visible = false;
        hidden.push(container);
      }
    };
    if (!withImage) hide(imageLayer);
    if (!withLabels) {
      for (const container of this.layers.world.children) {
        if (container !== imageLayer) hide(container);
      }
      for (const container of this.app.stage.children) {
        if (container !== this.layers.world) hide(container);
      }
    }
    if (withLabels || (withImage && !captured)) {
      this.renderNow();
      ctx.drawImage(source, 0, 0);
    }
    for (const container of hidden) container.visible = true;
    if (hidden.length > 0) this.requestRender();
    return out;
  }

  /** Renders synchronously. Viewports call this in the same frame the image is drawn. */
  renderNow(): void {
    if (this.destroyed) return;
    const t0 = performance.now();
    const viewport = this.viewport;
    const size = viewport.getSize();
    if (size.width !== this.size.width || size.height !== this.size.height) {
      this.app.renderer.resize(size.width, size.height);
    }
    const previous = this.transform;
    const transform = viewport.getTransform();
    const changed =
      transform.x !== previous.x ||
      transform.y !== previous.y ||
      transform.scale !== previous.scale ||
      transform.rotation !== previous.rotation ||
      (transform.flipped ?? false) !== (previous.flipped ?? false) ||
      size.width !== this.size.width ||
      size.height !== this.size.height;
    this.transform = transform;
    this.size = size;
    const container = this.layers.world;
    container.position.set(transform.x, transform.y);
    container.scale.set(transform.scale, transform.flipped ? -transform.scale : transform.scale);
    container.rotation = transform.rotation;

    const bounds = expandRect(visibleImageBounds(transform, size), 32 / transform.scale);
    const view = { scale: transform.scale, bounds };
    this.guides.frame(transform, size, bounds);
    const t1 = performance.now();
    const moreA = this.annotations.frame(view);
    const t2 = performance.now();
    const moreM = this.maskLayer.frame(view);
    const t3 = performance.now();
    const moreD = this.decorations.frame(transform, bounds, size);
    const t4 = performance.now();
    if (changed)
      this.emitter.emit('viewchange', { transform: { ...transform }, size: { ...size } });
    const t5 = performance.now();
    this.app.render();
    const t6 = performance.now();
    this.lastStats = {
      ...this.annotations.stats,
      frameMs: t6 - t0,
      annotationsMs: t2 - t1,
      masksMs: t3 - t2,
      decoratorsMs: t4 - t3,
      renderMs: t6 - t5,
      scale: transform.scale,
      maskTiles: this.maskLayer.stats.tiles,
      maskRawBytes: this.maskLayer.stats.rawBytes,
      maskCompressedBytes: this.maskLayer.stats.compressedBytes,
      decorations: this.decorations.count,
    };
    this.emitter.emit('render', this.lastStats);
    if (moreA || moreM || moreD) this.requestRender();
  }

  // ---------- input ----------

  private bindInput(): void {
    const viewport = this.viewport;
    const element = viewport.eventElement;
    // Crosshair follows the pointer even when nobody listens to pointer events.
    const track = (event: PointerEvent) => {
      if (!this.guides.get().crosshair) return;
      const rect = viewport.mountElement.getBoundingClientRect();
      this.guides.setPointer(
        event.type === 'pointerleave'
          ? undefined
          : [event.clientX - rect.left, event.clientY - rect.top],
      );
      this.requestRender();
    };
    viewport.mountElement.addEventListener('pointermove', track);
    viewport.mountElement.addEventListener('pointerleave', track);
    this.cleanups.push(() => {
      viewport.mountElement.removeEventListener('pointermove', track);
      viewport.mountElement.removeEventListener('pointerleave', track);
    });
    // Two fingers always navigate, even when a tool took the first one: the tool gets a
    // pointercancel and the engine drives the viewport until every finger is lifted.
    const canPinch = viewport.zoomBy !== undefined && viewport.panBy !== undefined;
    const onTouch = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') return;
      const rect = viewport.mountElement.getBoundingClientRect();
      const point: Point = [event.clientX - rect.left, event.clientY - rect.top];
      if (event.type === 'pointerdown') {
        if (!(event.target instanceof Node && viewport.mountElement.contains(event.target))) return;
        this.touches.set(event.pointerId, point);
        if (this.touches.size === 2) {
          if (!this.pinch) {
            this.pinch = { active: true, ref: null };
            viewport.setNavigationEnabled(false);
            // The first finger may be drawing: cancel it where it is.
            for (const [id, position] of this.touches) {
              if (id !== event.pointerId) this.dispatch('pointercancel', event, position);
            }
          } else {
            this.pinch.ref = null;
          }
        }
      } else if (!this.touches.has(event.pointerId)) {
        return;
      } else if (event.type === 'pointermove') {
        this.touches.set(event.pointerId, point);
      } else {
        this.touches.delete(event.pointerId);
      }
      const pinch = this.pinch;
      if (!pinch) return;
      event.stopImmediatePropagation();
      const [first, second] = this.touches.values();
      if (first && second) {
        const center: Point = [(first[0] + second[0]) / 2, (first[1] + second[1]) / 2];
        const distance = Math.max(1, Math.hypot(first[0] - second[0], first[1] - second[1]));
        if (pinch.ref && event.type === 'pointermove') {
          viewport.panBy?.(center[0] - pinch.ref.center[0], center[1] - pinch.ref.center[1], true);
          viewport.zoomBy?.(distance / pinch.ref.distance, center, true);
        }
        pinch.ref = { center, distance };
      } else {
        pinch.ref = null;
      }
      if (this.touches.size === 0) {
        this.pinch = null;
        viewport.setNavigationEnabled(true);
      }
    };
    if (canPinch) {
      const touchTypes = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const;
      for (const type of touchTypes) {
        // Registered before the tool handlers on the same targets, so it can stop them.
        const target = type === 'pointerdown' ? element : window;
        this.cleanups.push(listen(target, type, onTouch));
      }
    }
    const types = [
      'pointerdown',
      'pointermove',
      'pointerup',
      'pointercancel',
      'dblclick',
      'wheel',
    ] as const;
    for (const type of types) {
      const handler = (event: PointerEvent | MouseEvent | WheelEvent) => {
        if (!this.emitter.has(type)) return;
        // Ignore viewer chrome (zoom buttons, navigator), but keep moves/ups of a drag that left the canvas.
        const inside = event.target instanceof Node && viewport.mountElement.contains(event.target);
        if (!inside && (type === 'pointerdown' || type === 'dblclick' || type === 'wheel')) return;
        // Interactive HTML decorations (buttons, inputs) handle their own events.
        const root = this.decorations.htmlRoot;
        if (
          event.target instanceof Node &&
          event.target !== root &&
          root.contains(event.target) &&
          (type === 'pointerdown' || type === 'dblclick' || type === 'wheel')
        )
          return;
        const rect = viewport.mountElement.getBoundingClientRect();
        if (this.dispatch(type, event, [event.clientX - rect.left, event.clientY - rect.top])) {
          event.stopImmediatePropagation();
          event.stopPropagation();
          if (type === 'wheel') event.preventDefault();
        }
      };
      const target = type === 'pointermove' || type === 'pointerup' ? window : element;
      this.cleanups.push(listen(target, type, handler, type !== 'wheel'));
    }
  }

  /** Emits a pointer event to listeners; true when one of them prevented navigation. */
  private dispatch(
    type: AnnotixPointerEvent['type'],
    event: PointerEvent | MouseEvent | WheelEvent,
    screen: Point,
  ): boolean {
    const pointer = 'pointerType' in event ? event : undefined;
    let prevented = false;
    let stopped = false;
    const transform = this.transform;
    const image = screenToImage(transform, screen[0], screen[1]);
    const dx = screen[0] - event.clientX;
    const dy = screen[1] - event.clientY;
    this.emitter.emit(
      type,
      {
        type,
        original: event,
        screen,
        image,
        pointerType: pointer?.pointerType || 'mouse',
        pressure: pointer?.pressure ?? (event.buttons ? 0.5 : 0),
        samples: () => {
          const list =
            type === 'pointermove' && typeof pointer?.getCoalescedEvents === 'function'
              ? pointer.getCoalescedEvents()
              : [];
          if (list.length < 2) return [image];
          return list.map((sample) =>
            screenToImage(transform, sample.clientX + dx, sample.clientY + dy),
          );
        },
        preventNavigation: () => {
          prevented = true;
        },
        stopPropagation: () => {
          stopped = true;
        },
      },
      () => stopped,
    );
    return prevented;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    for (const cleanup of this.cleanups.reverse()) cleanup();
    this.emitter.clear();
    this.annotations.clear();
    for (const off of this.maskSubs.values()) off();
    this.maskSubs.clear();
    this.maskLayer.clear();
    this.viewport.destroy();
    this.app.destroy(true, { children: true, texture: true });
  }
}

/**
 * Creates the renderer on top of a viewport. Call `destroy()` when done. The engine owns the
 * viewport: `destroy()` destroys it too, and so does a failed start.
 */
export async function createAnnotix(options: AnnotixOptions): Promise<Annotix> {
  const app = new Application();
  const size = options.viewport.getSize();
  try {
    await app.init({
      width: Math.max(1, size.width),
      height: Math.max(1, size.height),
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: globalThis.devicePixelRatio ?? 1,
      autoStart: false,
      sharedTicker: false,
      preference: 'webgl',
      ...options.pixi,
    });
  } catch (error) {
    // `Application.destroy` needs a renderer, so only the viewport is left to free.
    options.viewport.destroy();
    throw error;
  }
  app.ticker?.stop();
  const engine = new Annotix(app, options);
  try {
    await engine.start();
  } catch (error) {
    engine.destroy();
    throw error;
  }
  return engine;
}
