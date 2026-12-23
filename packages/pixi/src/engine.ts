import {
  type Annotation,
  Emitter,
  expandRect,
  type ImageFilter,
  imageToScreen,
  type MaskData,
  type MaskShape,
  type Point,
  type Rect,
  type Size,
  screenToImage,
  unionRect,
  type ViewportAdapter,
  type ViewTransform,
  visibleImageBounds,
} from '@annotix/core';
import { Application, type ApplicationOptions, Container } from 'pixi.js';
import { AnnotationLayer, type LayerStats } from './annotation-layer';
import {
  type AnyDecoratorSpec,
  DecoratorLayer,
  type HtmlDecoratorSpec,
  type PixiDecoratorSpec,
} from './decorator-layer';
import { GuideLayer, type GuideOptions } from './guides';
import { MaskLayer, type MaskStyle } from './mask-layer';
import { builtinShapes, type ShapeRenderer } from './shapes';
import { type AnnotationState, defaultStyle, type StyleFunction } from './style';

export interface AnnotixOptions {
  viewport: ViewportAdapter;
  style?: StyleFunction;
  /** Extra or overriding shape renderers. */
  shapes?: Record<string, ShapeRenderer<never>>;
  /** Image px per chunk edge. Default 2048. */
  chunkSize?: number;
  /** Approximate vertices rebuilt per frame. Default 60 000. */
  rebuildBudget?: number;
  /** Mask texels uploaded per frame. Default 4 194 304 (16 full tiles). */
  maskTexelBudget?: number;
  /** ms an updated annotation stays outside its chunk. Default 400. */
  activeMs?: number;
  /** Default hit-test tolerance in screen px. Default 4. */
  hitTolerance?: number;
  /** Passed to PixiJS `Application.init`. */
  pixi?: Partial<ApplicationOptions>;
}

export interface AnnotixPointerEvent {
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel' | 'dblclick' | 'wheel';
  original: PointerEvent | MouseEvent | WheelEvent;
  /** Image px. */
  image: Point;
  /** CSS px relative to the viewport element. */
  screen: Point;
  /** `'mouse'`, `'pen'` or `'touch'`. */
  pointerType: string;
  /**
   * 0–1. Pens report real pressure; a pressed mouse button reads 0.5 and touch is usually 0.5
   * (or real force where the hardware has it). 0 when nothing is pressed.
   */
  pressure: number;
  /**
   * Every position the pointer passed since the last `pointermove`, in image px. Pens and
   * high-rate mice report several per frame; use them for smooth strokes. Otherwise `[image]`.
   */
  samples(): Point[];
  /** Stop the viewer from panning/zooming for this event (e.g. while your tool draws). */
  preventNavigation(): void;
  /** Don't pass this event to lower-priority listeners (e.g. an editor handle took the click). */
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
  viewchange: { transform: ViewTransform; size: Size };
  /** After each rendered frame. */
  render: AnnotixStats;
  /**
   * Annotation data changed through the engine API (once per call, not per annotation).
   * `reset` = `setAnnotations`/`clear`. Use it to keep lists, panels or your store in sync.
   */
  change: AnnotixChange;
  /** An annotation's state flags changed (selected, hovered, hidden, ...). */
  statechange: { ids: string[]; flags: string[] };
  /** Pixels of a mask added with `addMask` changed (once per paint call or batch). */
  maskchange: { id: string };
}

export interface AnnotixChange {
  type: 'add' | 'update' | 'remove' | 'reset';
  /** Affected ids (empty for `reset`). */
  ids: string[];
}

export interface AnnotixStats extends LayerStats {
  /** Whole frame (layers + Pixi render submit), ms. */
  frameMs: number;
  /** Annotation layer culling/rebuilds, ms. */
  annotationsMs: number;
  /** Mask texture updates, ms. */
  masksMs: number;
  /** Decorator selection/placement, ms. */
  decoratorsMs: number;
  /** Pixi render submit, ms. */
  renderMs: number;
  scale: number;
  maskTiles: number;
  /** Decompressed mask memory (bytes). */
  maskRawBytes: number;
  /** Compressed mask memory (bytes). */
  maskCompressedBytes: number;
  decorations: number;
}

export interface HitTestOptions {
  /** Screen px. */
  tolerance?: number;
  /** Return every hit instead of only the top one. */
  all?: boolean;
  filter?: (a: Annotation) => boolean;
}

export interface MaskHandle {
  readonly id: string;
  readonly data: MaskData;
  setStyle(style: Partial<MaskStyle>): void;
  remove(): void;
}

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
  private emitter = new Emitter<AnnotixEvents>();
  private annotations: AnnotationLayer;
  private maskLayer: MaskLayer;
  private decorations: DecoratorLayer;
  private guides = new GuideLayer();
  private shapes: Map<string, ShapeRenderer<never>>;
  private transform: ViewTransform = { x: 0, y: 0, scale: 1, rotation: 0 };
  private size: Size = { width: 0, height: 0 };
  private raf = 0;
  private destroyed = false;
  private cleanups: (() => void)[] = [];
  /** Touch points down on the view (screen px), for two-finger pinch. */
  private touches = new Map<number, Point>();
  private pinch: { active: boolean; ref: { c: Point; d: number } | null } | null = null;
  private hitTolerance: number;
  private lastStats: AnnotixStats | null = null;
  /** maskId → ids of mask annotations pointing at it. */
  private maskRefs = new Map<string, Set<string>>();
  /** Masks that have backed a mask annotation at some point: hidden while none references them. */
  private linkedMasks = new Set<string>();
  private maskSubs = new Map<string, () => void>();

  /** Use `createAnnotix()`; the app must be initialised asynchronously. */
  constructor(
    app: Application,
    private options: AnnotixOptions,
  ) {
    this.app = app;
    this.viewport = options.viewport;
    this.hitTolerance = options.hitTolerance ?? 4;
    this.shapes = new Map(
      Object.entries({
        ...builtinShapes,
        mask: this.createMaskRenderer() as ShapeRenderer<never>,
        ...options.shapes,
      }),
    );
    this.annotations = new AnnotationLayer(this.shapes, options.style ?? defaultStyle, {
      chunkSize: options.chunkSize ?? 2048,
      rebuildBudget: options.rebuildBudget ?? 60_000,
      activeMs: options.activeMs ?? 400,
      prepare: (g) => {
        // Tessellate, and pack the vertex buffers of parts too big to batch, while hidden.
        const sys = app.renderer.graphicsContext;
        if (!sys.updateGpuContext(g.context).isBatchable) sys.getContextRenderData(g.context);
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
    const vp = this.viewport;
    const canvas = this.app.canvas;
    Object.assign(canvas.style, {
      position: 'absolute',
      inset: '0',
      width: '100%',
      height: '100%',
      pointerEvents: 'none',
    });
    vp.mountElement.appendChild(canvas);
    vp.mountElement.appendChild(this.decorations.htmlRoot);
    this.cleanups.push(() => canvas.remove());
    this.cleanups.push(() => this.decorations.destroy());
    // A drag on the viewer pans or edits. Text selected anywhere on the page would otherwise turn
    // it into a native drag-and-drop, and the browser cancels the pointer mid-gesture. Fields and
    // elements marked draggable inside HTML decorations keep their native behaviour.
    const native = (e: Event) => {
      const t = e.target;
      if (t instanceof Element && t.closest('input, textarea, [contenteditable], [draggable=true]'))
        return;
      e.preventDefault();
    };
    for (const type of ['dragstart', 'selectstart'] as const)
      vp.mountElement.addEventListener(type, native);
    this.cleanups.push(() => {
      for (const type of ['dragstart', 'selectstart'] as const)
        vp.mountElement.removeEventListener(type, native);
    });
    await vp.attach?.({ imageLayer: this.layers.image, requestRender: () => this.requestRender() });
    this.cleanups.push(vp.onChange(() => this.renderNow()));
    const ro = new ResizeObserver(() => this.renderNow());
    ro.observe(vp.mountElement);
    this.cleanups.push(() => ro.disconnect());
    this.bindInput();
    this.watchPixelRatio();
    this.renderNow();
  }

  /** Re-render sharply when the window moves to a monitor with a different pixel ratio. */
  private watchPixelRatio(): void {
    if (this.options.pixi?.resolution !== undefined || typeof matchMedia === 'undefined') return;
    let mq: MediaQueryList | null = null;
    const listen = () => {
      mq = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
      mq.addEventListener('change', onChange, { once: true });
    };
    const onChange = () => {
      if (this.destroyed) return;
      this.app.renderer.resize(this.size.width, this.size.height, devicePixelRatio);
      this.annotations.invalidateAll();
      this.requestRender();
      listen();
    };
    listen();
    this.cleanups.push(() => mq?.removeEventListener('change', onChange));
  }

  // ---------- events ----------

  /**
   * Subscribe to an event. Listeners with a higher `priority` run first and can call
   * `e.stopPropagation()` on pointer events (editors use this to claim handle drags).
   */
  on<K extends keyof AnnotixEvents>(
    event: K,
    fn: (e: AnnotixEvents[K]) => void,
    options: { priority?: number } = {},
  ): () => void {
    return this.emitter.on(event, fn, options.priority ?? 0);
  }

  off<K extends keyof AnnotixEvents>(event: K, fn: (e: AnnotixEvents[K]) => void): void {
    this.emitter.off(event, fn);
  }

  // ---------- annotations ----------

  /** Replaces all annotations. Fast path for loading: bulk-builds the spatial index. */
  setAnnotations(list: Iterable<Annotation>): void {
    this.annotations.setAll(list);
    this.maskRefs.clear();
    for (const a of this.annotations.all()) if (a.shape.type === 'mask') this.link(a, true, false);
    this.syncAllMasks();
    this.decorations.invalidateAll();
    this.requestRender();
    this.emitChange('reset', []);
  }

  add(a: Annotation | Annotation[]): void {
    for (const x of Array.isArray(a) ? a : [a]) {
      this.link(this.annotations.get(x.id), false);
      this.annotations.add(x);
      this.link(x, true);
      this.decorations.invalidate(x.id);
    }
    this.requestRender();
    this.emitChange('add', Array.isArray(a) ? a.map((x) => x.id) : [a.id]);
  }

  /** Replace annotations by id. Cheap to call every pointermove while dragging. */
  update(a: Annotation | Annotation[]): void {
    for (const x of Array.isArray(a) ? a : [a]) {
      const prev = this.annotations.get(x.id);
      if (prev?.shape.type === 'mask' || x.shape.type === 'mask') {
        this.link(prev, false);
        this.annotations.update(x);
        this.link(x, true);
      } else this.annotations.update(x);
      this.decorations.invalidate(x.id);
    }
    this.requestRender();
    this.emitChange('update', Array.isArray(a) ? a.map((x) => x.id) : [a.id]);
  }

  remove(id: string | string[]): void {
    for (const x of Array.isArray(id) ? id : [id]) {
      const prev = this.annotations.get(x);
      this.annotations.remove(x);
      this.link(prev, false);
      this.decorations.invalidate(x);
    }
    this.requestRender();
    this.emitChange('remove', Array.isArray(id) ? id : [id]);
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
   * Put annotations above (or below) everything else by giving them a new `zIndex`.
   * Returns the changes so you can record them for undo.
   */
  bringToFront(ids: string[]): { before: Annotation; after: Annotation }[] {
    return this.restack(ids, 1);
  }

  sendToBack(ids: string[]): { before: Annotation; after: Annotation }[] {
    return this.restack(ids, -1);
  }

  private restack(ids: string[], dir: 1 | -1): { before: Annotation; after: Annotation }[] {
    const set = new Set(ids);
    let edge = 0;
    for (const a of this.annotations.all()) {
      if (set.has(a.id)) continue;
      const z = a.zIndex ?? 0;
      edge = dir > 0 ? Math.max(edge, z) : Math.min(edge, z);
    }
    const out: { before: Annotation; after: Annotation }[] = [];
    for (const id of ids) {
      const before = this.annotations.get(id);
      if (!before) continue;
      const after = { ...before, zIndex: edge + dir };
      out.push({ before, after });
    }
    if (out.length) this.update(out.map((c) => c.after));
    // Mask pixels have their own stack (below vector shapes); move them along.
    for (const { after } of out) {
      if (after.shape.type !== 'mask') continue;
      const mid = (after.shape as MaskShape).maskId;
      if (dir > 0) this.maskLayer.raise(mid);
      else this.maskLayer.lower(mid);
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
   * Visit every annotation with its image-space bounds, in insertion order, without copying.
   * The cheapest way to count, filter or export 100k+ labels. Don't add or remove inside `fn`.
   */
  forEach(fn: (a: Annotation, bounds: Rect) => void): void {
    this.annotations.forEach(fn);
  }

  get count(): number {
    return this.annotations.size;
  }

  getBounds(id: string): Rect | undefined {
    return this.annotations.bounds(id);
  }

  // ---------- style & state ----------

  setStyle(fn: StyleFunction): void {
    this.annotations.setStyle(fn);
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

  setState(id: string | string[], patch: AnnotationState): void {
    const ids = Array.isArray(id) ? id : [id];
    for (const x of ids) {
      this.annotations.setState(x, patch);
      this.syncMaskOf(x);
      this.decorations.invalidate(x);
    }
    this.requestRender();
    if (this.emitter.has('statechange'))
      this.emitter.emit('statechange', { ids, flags: Object.keys(patch) });
  }

  /** Sets `flag` on exactly these ids and clears it everywhere else. */
  setExclusiveState(flag: string, ids: string[]): void {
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
    if (!changed.length) return;
    this.requestRender();
    if (this.emitter.has('statechange'))
      this.emitter.emit('statechange', { ids: changed, flags: [flag] });
  }

  getIdsWithState(flag: string): string[] {
    return this.annotations.withState(flag);
  }

  registerShape<S>(type: string, renderer: ShapeRenderer<S>): void {
    this.shapes.set(type, renderer as ShapeRenderer<never>);
    this.annotations.invalidateAll();
    this.requestRender();
  }

  // ---------- queries ----------

  /** Annotations under an image-space point, smallest first. */
  hitTest(point: Point, opts: HitTestOptions = {}): Annotation[] {
    const tol = (opts.tolerance ?? this.hitTolerance) / this.transform.scale;
    const [x, y] = point;
    const out: { a: Annotation; area: number }[] = [];
    for (const id of this.annotations.index.search({
      x: x - tol,
      y: y - tol,
      width: tol * 2,
      height: tol * 2,
    })) {
      const a = this.annotations.get(id);
      if (!a || !this.annotations.isVisible(id)) continue;
      if (opts.filter && !opts.filter(a)) continue;
      if (!this.annotations.renderer(a.shape.type).hitTest(a.shape as never, x, y, tol)) continue;
      const b = this.annotations.bounds(id) as Rect;
      out.push({ a, area: b.width * b.height });
    }
    // On top first (zIndex), then the smallest: it is the one you can't click any other way.
    out.sort((p, q) => (q.a.zIndex ?? 0) - (p.a.zIndex ?? 0) || p.area - q.area);
    const list = out.map((h) => h.a);
    return opts.all ? list : list.slice(0, 1);
  }

  /** Annotations whose bounds intersect an image-space rect. */
  query(rect: Rect): Annotation[] {
    const out: Annotation[] = [];
    this.annotations.forEachIn(rect, (a) => {
      out.push(a);
    });
    return out;
  }

  /**
   * Like `query`, without building an array, and with each annotation's bounds: for lists
   * and stats over hundreds of thousands of labels. Order unspecified.
   */
  forEachIn(
    rect: Rect,
    fn: (a: Annotation, bounds: Rect) => void,
    options: { visibleOnly?: boolean } = {},
  ): void {
    this.annotations.forEachIn(rect, fn, options.visibleOnly);
  }

  // ---------- decorations ----------

  /**
   * Attach your own PixiJS objects or DOM elements to annotations (labels, badges, scores,
   * icons, buttons...). annotix only creates them for visible annotations, caps how many
   * exist, budgets creation per frame and recycles them.
   */
  addDecorator<V extends Container>(id: string, spec: PixiDecoratorSpec<V>): void;
  addDecorator<V extends HTMLElement>(id: string, spec: HtmlDecoratorSpec<V>): void;
  // oxlint-disable-next-line typescript/no-explicit-any -- implementation signature for the typed overloads above
  addDecorator(id: string, spec: PixiDecoratorSpec<any> | HtmlDecoratorSpec<any>): void {
    this.decorations.add(id, spec as unknown as AnyDecoratorSpec);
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

  /** Render a mask you own. Paint into `mask` and the view updates the changed tiles only. */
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
      setStyle: (s) => this.maskLayer.setStyle(id, s),
      remove: () => this.maskLayer.remove(id),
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
    const boundsOf = (s: MaskShape): Rect | null => {
      const b = this.maskLayer.get(s.maskId)?.getBounds();
      if (!b || !s.offset) return b ?? null;
      return { ...b, x: b.x + s.offset[0], y: b.y + s.offset[1] };
    };
    return {
      bounds: (s) => boundsOf(s) ?? empty,
      hitTest: (s, x, y) =>
        (this.maskLayer
          .get(s.maskId)
          ?.getValue(x - (s.offset?.[0] ?? 0), y - (s.offset?.[1] ?? 0)) ?? 0) > 0,
      draw: (g, s, style, ctx) => {
        // The pixels come from the mask layer; here only the selection/hover frame.
        if (!ctx.state.selected && !ctx.state.hovered) return;
        const b = boundsOf(s);
        if (!b) return;
        g.rect(b.x, b.y, b.width, b.height).stroke({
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

  private emitChange(type: AnnotixChange['type'], ids: string[]): void {
    if (this.emitter.has('change')) this.emitter.emit('change', { type, ids });
  }

  private link(a: Annotation | undefined, on: boolean, sync = true): void {
    if (!a || a.shape.type !== 'mask') return;
    const mid = (a.shape as MaskShape).maskId;
    let refs = this.maskRefs.get(mid);
    if (on) {
      if (!refs) {
        refs = new Set();
        this.maskRefs.set(mid, refs);
      }
      refs.add(a.id);
      this.linkedMasks.add(mid);
    } else refs?.delete(a.id);
    if (sync) this.syncMask(mid);
  }

  private syncMaskOf(annotationId: string): void {
    const a = this.annotations.get(annotationId);
    if (a?.shape.type === 'mask') this.syncMask((a.shape as MaskShape).maskId);
  }

  /** Mask pixels follow their annotation: hidden when it is removed/hidden, stronger when selected/hovered. */
  private syncMask(maskId: string): void {
    let shown = false;
    let emphasis = false;
    let offset: readonly [number, number] | undefined;
    for (const id of this.maskRefs.get(maskId) ?? []) {
      const st = this.annotations.getState(id);
      if (this.annotations.isVisible(id)) shown = true;
      if (st.selected || st.hovered) emphasis = true;
      offset ??= (this.annotations.get(id)?.shape as MaskShape | undefined)?.offset;
    }
    this.maskLayer.setFlags(maskId, {
      suppressed: this.linkedMasks.has(maskId) && !shown,
      emphasis,
      offset: offset ?? [0, 0],
    });
  }

  private syncAllMasks(): void {
    for (const id of this.maskLayer.ids()) this.syncMask(id);
  }

  private refreshMaskAnnotations(maskId: string): void {
    const refs = this.maskRefs.get(maskId);
    if (!refs?.size) return;
    for (const id of refs) {
      const a = this.annotations.get(id);
      if (!a) continue;
      this.annotations.update(a);
      this.decorations.invalidate(id);
    }
    this.requestRender();
  }

  /** Mask ids with a non-zero value at an image point, top-most first. */
  hitTestMasks(point: Point): { id: string; value: number }[] {
    const out: { id: string; value: number }[] = [];
    for (const id of this.maskLayer.ids().reverse()) {
      const v = this.maskLayer.get(id)?.getValue(point[0], point[1]) ?? 0;
      if (v > 0) out.push({ id, value: v });
    }
    return out;
  }

  // ---------- guides ----------

  /** Pixel grid, regular grid and crosshair cursor. Pass `{}` to turn everything off. */
  setGuides(options: GuideOptions): void {
    this.guides.set(options);
    if (!options.crosshair) this.guides.setPointer(null);
    this.requestRender();
  }

  getGuides(): GuideOptions {
    return this.guides.get();
  }

  // ---------- image display ----------

  private imageFilter: ImageFilter | null = null;

  /**
   * Brightness, contrast, saturation, gamma, invert and channel toggles for the image only.
   * Labels keep their colours. Needs a viewport that implements `setImageFilter`
   * (both built-in viewports do; gamma is OpenSeadragon-only).
   */
  setImageFilter(filter: ImageFilter | null): void {
    this.imageFilter = filter && { ...filter };
    this.viewport.setImageFilter?.(this.imageFilter);
  }

  getImageFilter(): ImageFilter | null {
    return this.imageFilter && { ...this.imageFilter };
  }

  // ---------- navigation ----------

  /** Move the view so `rect` (image px) fills it. Needs a viewport that implements `fitBounds`. */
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
    const w = this.size.width / this.transform.scale;
    const h = this.size.height / this.transform.scale;
    this.fitBounds(
      { x: center[0] - w / 2, y: center[1] - h / 2, width: w, height: h },
      { immediately: options.immediately },
    );
  }

  /**
   * Pan (never zoom) just enough to bring the annotations' bounds on screen, if they aren't.
   * Handy for keyboard navigation between labels. `margin` is in screen px (default 40).
   */
  reveal(ids: string | string[], options: { margin?: number; immediately?: boolean } = {}): void {
    let r: Rect | null = null;
    for (const id of Array.isArray(ids) ? ids : [ids]) {
      const b = this.annotations.bounds(id);
      if (b) r = r ? unionRect(r, b) : { ...b };
    }
    if (!r) return;
    // Check in screen space so rotated and flipped views are handled exactly.
    const m = Math.min(options.margin ?? 40, this.size.width / 4, this.size.height / 4);
    const corners: Point[] = [
      [r.x, r.y],
      [r.x + r.width, r.y],
      [r.x, r.y + r.height],
      [r.x + r.width, r.y + r.height],
    ];
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const c of corners) {
      const [sx, sy] = imageToScreen(this.transform, c[0], c[1]);
      x0 = Math.min(x0, sx);
      y0 = Math.min(y0, sy);
      x1 = Math.max(x1, sx);
      y1 = Math.max(y1, sy);
    }
    // Move only as far as needed (centre on an axis only when it does not fit), so stepping
    // through neighbours keeps the previous ones on screen.
    const shift = (lo: number, hi: number, len: number) =>
      hi - lo > len - 2 * m
        ? (lo + hi) / 2 - len / 2
        : lo < m
          ? lo - m
          : hi > len - m
            ? hi - (len - m)
            : 0;
    const dx = shift(x0, x1, this.size.width);
    const dy = shift(y0, y1, this.size.height);
    if (!dx && !dy) return;
    this.panTo(this.screenToImage([this.size.width / 2 + dx, this.size.height / 2 + dy]), options);
  }

  /** Bring annotations into view. `padding` is a fraction of their size (default 0.25). */
  focus(ids: string | string[], options: { padding?: number; immediately?: boolean } = {}): void {
    let r: Rect | null = null;
    for (const id of Array.isArray(ids) ? ids : [ids]) {
      const b = this.annotations.bounds(id);
      if (b) r = r ? unionRect(r, b) : { ...b };
    }
    if (!r) return;
    const pad = Math.max(r.width, r.height, 1) * (options.padding ?? 0.25);
    this.fitBounds(r, { padding: pad, immediately: options.immediately });
  }

  // ---------- coordinates ----------

  getTransform(): ViewTransform {
    return { ...this.transform };
  }

  imageToScreen(p: Point): Point {
    return imageToScreen(this.transform, p[0], p[1]);
  }

  screenToImage(p: Point): Point {
    return screenToImage(this.transform, p[0], p[1]);
  }

  /** Image-space rect currently on screen. */
  getVisibleBounds(): Rect {
    return visibleImageBounds(this.transform, this.size);
  }

  /** Image px per screen px. Multiply screen sizes by this to get image sizes. */
  get pixelSize(): number {
    return 1 / this.transform.scale;
  }

  getStats(): AnnotixStats | null {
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
   * and everything annotix draws: labels, masks, PixiJS decorators, guides, overlay.
   * HTML decorators are DOM elements and are not included.
   * Turn parts off with `{ image: false }` (transparent background) or `{ annotations: false }`.
   */
  snapshot(options: { image?: boolean; annotations?: boolean } = {}): HTMLCanvasElement {
    const withImage = options.image !== false;
    const withLabels = options.annotations !== false;
    const src = this.app.canvas as HTMLCanvasElement;
    const out = document.createElement('canvas');
    out.width = src.width;
    out.height = src.height;
    const ctx = out.getContext('2d') as CanvasRenderingContext2D;
    const captured = withImage ? this.viewport.captureImage?.() : null;
    if (captured) {
      if (captured.filter) ctx.filter = captured.filter;
      ctx.drawImage(captured.source, 0, 0, out.width, out.height);
      ctx.filter = 'none';
    }
    // Hide what was not asked for, render, and copy right away (the WebGL buffer is only
    // guaranteed until this task ends).
    const imageLayer = this.layers.image;
    const hidden: Container[] = [];
    const hide = (c: Container) => {
      if (c.visible) {
        c.visible = false;
        hidden.push(c);
      }
    };
    if (!withImage) hide(imageLayer);
    if (!withLabels) {
      for (const c of this.layers.world.children) if (c !== imageLayer) hide(c);
      for (const c of this.app.stage.children) if (c !== this.layers.world) hide(c);
    }
    if (withLabels || (withImage && !captured)) {
      this.renderNow();
      ctx.drawImage(src, 0, 0);
    }
    for (const c of hidden) c.visible = true;
    if (hidden.length) this.requestRender();
    return out;
  }

  /** Render synchronously. Viewports call this in the same frame the image is drawn. */
  renderNow(): void {
    if (this.destroyed) return;
    const t0 = performance.now();
    const vp = this.viewport;
    const size = vp.getSize();
    if (size.width !== this.size.width || size.height !== this.size.height) {
      this.app.renderer.resize(size.width, size.height);
    }
    const prev = this.transform;
    const t = vp.getTransform();
    const changed =
      t.x !== prev.x ||
      t.y !== prev.y ||
      t.scale !== prev.scale ||
      t.rotation !== prev.rotation ||
      !!t.flipped !== !!prev.flipped ||
      size.width !== this.size.width ||
      size.height !== this.size.height;
    this.transform = t;
    this.size = size;
    const w = this.layers.world;
    w.position.set(t.x, t.y);
    w.scale.set(t.scale, t.flipped ? -t.scale : t.scale);
    w.rotation = t.rotation;

    const bounds = expandRect(visibleImageBounds(t, size), 32 / t.scale);
    const view = { scale: t.scale, bounds };
    this.guides.frame(t, size, bounds);
    const t1 = performance.now();
    const moreA = this.annotations.frame(view);
    const t2 = performance.now();
    const moreM = this.maskLayer.frame(view);
    const t3 = performance.now();
    const moreD = this.decorations.frame(t, bounds, size);
    const t4 = performance.now();
    if (changed) this.emitter.emit('viewchange', { transform: { ...t }, size: { ...size } });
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
      scale: t.scale,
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
    const vp = this.viewport;
    const el = vp.eventElement;
    // Crosshair follows the pointer even when nobody listens to pointer events.
    const track = (ev: PointerEvent) => {
      if (!this.guides.get().crosshair) return;
      const r = vp.mountElement.getBoundingClientRect();
      this.guides.setPointer(
        ev.type === 'pointerleave' ? null : [ev.clientX - r.left, ev.clientY - r.top],
      );
      this.requestRender();
    };
    vp.mountElement.addEventListener('pointermove', track);
    vp.mountElement.addEventListener('pointerleave', track);
    this.cleanups.push(() => {
      vp.mountElement.removeEventListener('pointermove', track);
      vp.mountElement.removeEventListener('pointerleave', track);
    });
    // Two fingers always navigate, even when a tool took the first one: the tool gets a
    // pointercancel and the engine drives the viewport until every finger is lifted.
    const canPinch = !!vp.zoomBy && !!vp.panBy;
    const onTouch = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      const r = vp.mountElement.getBoundingClientRect();
      const p: Point = [e.clientX - r.left, e.clientY - r.top];
      if (e.type === 'pointerdown') {
        if (!(e.target instanceof Node && vp.mountElement.contains(e.target))) return;
        this.touches.set(e.pointerId, p);
        if (this.touches.size === 2) {
          if (!this.pinch) {
            this.pinch = { active: true, ref: null };
            vp.setNavigationEnabled(false);
            // The first finger may be drawing: cancel it where it is.
            for (const [id, q] of this.touches) {
              if (id !== e.pointerId) this.dispatch('pointercancel', e, q);
            }
          } else this.pinch.ref = null;
        }
      } else if (!this.touches.has(e.pointerId)) return;
      else if (e.type === 'pointermove') this.touches.set(e.pointerId, p);
      else this.touches.delete(e.pointerId);
      const pinch = this.pinch;
      if (!pinch) return;
      e.stopImmediatePropagation();
      if (this.touches.size >= 2) {
        const [a, b] = this.touches.values() as unknown as [Point, Point];
        const c: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const d = Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1]));
        if (pinch.ref && e.type === 'pointermove') {
          vp.panBy?.(c[0] - pinch.ref.c[0], c[1] - pinch.ref.c[1], true);
          vp.zoomBy?.(d / pinch.ref.d, c, true);
        }
        pinch.ref = { c, d };
      } else pinch.ref = null;
      if (this.touches.size === 0) {
        this.pinch = null;
        vp.setNavigationEnabled(true);
      }
    };
    if (canPinch) {
      const touchTypes = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const;
      for (const type of touchTypes) {
        // Registered before the tool handlers on the same targets, so it can stop them.
        const target: EventTarget = type === 'pointerdown' ? el : window;
        const h = onTouch as EventListener;
        target.addEventListener(type, h, { capture: true });
        this.cleanups.push(() => target.removeEventListener(type, h, { capture: true }));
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
      const handler = (ev: Event) => {
        if (!this.emitter.has(type)) return;
        const e = ev as PointerEvent;
        // Ignore viewer chrome (zoom buttons, navigator), but keep moves/ups of a drag that left the canvas.
        const inside = e.target instanceof Node && vp.mountElement.contains(e.target);
        if (!inside && (type === 'pointerdown' || type === 'dblclick' || type === 'wheel')) return;
        // Interactive HTML decorations (buttons, inputs) handle their own events.
        const root = this.decorations.htmlRoot;
        if (
          e.target instanceof Node &&
          e.target !== root &&
          root.contains(e.target) &&
          (type === 'pointerdown' || type === 'dblclick' || type === 'wheel')
        )
          return;
        const r = vp.mountElement.getBoundingClientRect();
        if (this.dispatch(type, e, [e.clientX - r.left, e.clientY - r.top])) {
          ev.stopImmediatePropagation();
          ev.stopPropagation();
          if (type === 'wheel') ev.preventDefault();
        }
      };
      const target: EventTarget = type === 'pointermove' || type === 'pointerup' ? window : el;
      target.addEventListener(type, handler, { capture: true, passive: type !== 'wheel' });
      this.cleanups.push(() => target.removeEventListener(type, handler, { capture: true }));
    }
  }

  /** Emits a pointer event to listeners; true when one of them prevented navigation. */
  private dispatch(type: AnnotixPointerEvent['type'], e: PointerEvent, screen: Point): boolean {
    let prevented = false;
    let stopped = false;
    const t = this.transform;
    const image = screenToImage(t, screen[0], screen[1]);
    const dx = screen[0] - e.clientX;
    const dy = screen[1] - e.clientY;
    this.emitter.emit(
      type,
      {
        type,
        original: e,
        screen,
        image,
        pointerType: e.pointerType || 'mouse',
        pressure: e.pressure ?? (e.buttons ? 0.5 : 0),
        samples: () => {
          const list =
            type === 'pointermove' && typeof e.getCoalescedEvents === 'function'
              ? e.getCoalescedEvents()
              : [];
          if (list.length < 2) return [image];
          return list.map((c) => screenToImage(t, c.clientX + dx, c.clientY + dy));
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
    for (const c of this.cleanups.reverse()) c();
    this.emitter.clear();
    this.annotations.clear();
    for (const off of this.maskSubs.values()) off();
    this.maskSubs.clear();
    this.maskLayer.clear();
    this.viewport.destroy();
    this.app.destroy(true, { children: true, texture: true });
  }
}

export async function createAnnotix(options: AnnotixOptions): Promise<Annotix> {
  const app = new Application();
  const size = options.viewport.getSize();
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
  app.ticker?.stop();
  const engine = new Annotix(app, options);
  await engine.start();
  return engine;
}
