import {
  type Annotation,
  imageToScreen,
  intersects,
  type Point,
  type Rect,
  type Size,
  type ViewTransform,
} from '@annotix/core';
import { Container } from 'pixi.js';
import type { AnnotationLayer } from './annotation-layer';
import type { AnnotationState } from './style';

export type DecoratorAnchor =
  | 'top-left'
  | 'top'
  | 'top-right'
  | 'left'
  | 'center'
  | 'right'
  | 'bottom-left'
  | 'bottom'
  | 'bottom-right';

export interface DecoratorContext {
  /** Image-space bounds of the annotation. */
  bounds: Rect;
  /** Size of the annotation on screen, CSS px. */
  screenWidth: number;
  screenHeight: number;
  /** Screen px per image px. */
  scale: number;
}

/**
 * Attach anything to annotations: PixiJS objects (`kind: 'pixi'`) or DOM elements (`kind: 'html'`).
 * You decide what it looks like; annotix decides when it exists:
 * only for visible annotations that pass `minScreenSize`/`filter`, at most `maxCount` at once,
 * created within a per-frame budget and recycled through a pool.
 */
export interface DecoratorSpec<V> {
  /**
   * `'screen'` (default): the view keeps its CSS px size and follows the anchor.
   * `'image'`: the view is authored in image px and scales/rotates with the image.
   * Content is never mirrored, even when the view is flipped.
   */
  space?: 'screen' | 'image';
  /** Where on the annotation's bounds to attach. Or compute an image-space point yourself. Default 'top-left'. */
  anchor?: DecoratorAnchor | ((a: Annotation, bounds: Rect) => Point);
  /** Extra screen-px offset from the anchor (screen space only). */
  offset?: readonly [number, number];
  /**
   * Screen space only: slide the view so it stays inside the viewport, `n` px from the edges
   * (`true` = 8). For cards and toolbars that must stay reachable near the screen border.
   * The view's size is measured after `create`/`update`, not every frame.
   */
  keepInView?: boolean | number;
  /**
   * Screen space only: hide views that would cover one already shown, so dense areas stay
   * readable. Selected, then hovered, then larger annotations win (or your `priority`,
   * higher first). `padding` adds screen px around each view. Hidden views stay alive and
   * reappear as soon as there is room.
   */
  avoidOverlap?:
    | boolean
    | {
        padding?: number;
        priority?: (a: Annotation, state: AnnotationState, ctx: DecoratorContext) => number;
      };
  /** Hide when the annotation's larger screen side is below this. Default 0. */
  minScreenSize?: number;
  /** Hard cap on views alive at once. Larger annotations win. Default 500 (pixi) / 100 (html). */
  maxCount?: number;
  /** Max views created per frame. Default 50 (pixi) / 20 (html). */
  createBudget?: number;
  /** Views kept for reuse. Reuse needs `update`. Default 200. */
  poolSize?: number;
  /**
   * Only annotations with this state flag (e.g. `'selected'`). Much cheaper than an
   * equivalent `filter`: candidates come from the state table instead of a spatial query.
   */
  withState?: string;
  /** Extra condition, e.g. only selected ones. Called during selection, keep it cheap. */
  filter?: (a: Annotation, state: AnnotationState, ctx: DecoratorContext) => boolean;
  /** Build the view. */
  create: (a: Annotation, state: AnnotationState, ctx: DecoratorContext) => V;
  /**
   * Refresh a view after its annotation or state changed, or to reuse a pooled view
   * for another annotation. Without it, views are recreated instead.
   */
  update?: (view: V, a: Annotation, state: AnnotationState, ctx: DecoratorContext) => void;
  /** Also call `update` whenever the zoom changes (e.g. the text shows the on-screen size). Default false. */
  updateOnZoom?: boolean;
  /** Called when a view is dropped for good. Default: `view.destroy()` / `element.remove()`. */
  destroy?: (view: V) => void;
}

export type PixiDecoratorSpec<V extends Container = Container> = DecoratorSpec<V> & {
  kind: 'pixi';
};
export type HtmlDecoratorSpec<V extends HTMLElement = HTMLElement> = DecoratorSpec<V> & {
  kind: 'html';
};
export type AnyDecoratorSpec = PixiDecoratorSpec | HtmlDecoratorSpec;

interface Live<V> {
  id: string;
  view: V;
  a: Annotation;
  state: AnnotationState;
  dirty: boolean;
  /** Measured box relative to the view's position (keepInView), null = measure again. */
  box: Rect | null;
  /** Final screen position (screen space). */
  sx: number;
  sy: number;
  /** Hidden by `avoidOverlap`. */
  covered: boolean;
}

/** Selection is recomputed at most this often while the view is moving. */
const RESELECT_MS = 100;

class Decorator<V extends Container | HTMLElement> {
  readonly live = new Map<string, Live<V>>();
  private pool: V[] = [];
  private wanted: string[] = [];
  private lastSelect = 0;
  private selectDirty = true;
  /** Ids whose eligibility may have changed; re-checked one by one instead of a full reselect. */
  private pendingIds = new Set<string>();
  private lastScale = Number.NaN;
  private lastRotation = Number.NaN;
  /** Overlaps may have changed (views added, removed, resized, zoom/rotation, keepInView). */
  private declutterDirty = true;
  private lastDeclutter = 0;

  constructor(
    readonly spec: DecoratorSpec<V> & { kind: 'pixi' | 'html' },
    private layer: AnnotationLayer,
    private pixiScreen: Container,
    private pixiImage: Container,
    private htmlRoot: HTMLElement,
  ) {}

  get isPixi(): boolean {
    return this.spec.kind === 'pixi';
  }

  invalidate(id: string): void {
    const l = this.live.get(id);
    if (l) l.dirty = true;
    this.pendingIds.add(id);
  }

  invalidateAll(): void {
    for (const l of this.live.values()) l.dirty = true;
    this.selectDirty = true;
  }

  /** Returns true if work is left for another frame. */
  frame(t: ViewTransform, visible: Rect, size: Size, viewChanged: boolean, now: number): boolean {
    const spec = this.spec;
    const zoomed = t.scale !== this.lastScale;
    if (zoomed || t.rotation !== this.lastRotation || spec.keepInView) this.declutterDirty = true;
    this.lastScale = t.scale;
    this.lastRotation = t.rotation;
    if (viewChanged) this.selectDirty = true;

    // 1. Decide which annotations should be decorated (throttled while moving).
    if (this.selectDirty && (now - this.lastSelect >= RESELECT_MS || !viewChanged)) {
      this.select(t, visible);
      this.lastSelect = now;
      this.selectDirty = false;
      this.pendingIds.clear();
    }
    if (this.pendingIds.size) this.recheck(t, visible);
    const wantedSet = new Set(this.wanted);

    // 2. Drop views that are no longer wanted.
    for (const [id, l] of this.live) {
      if (!wantedSet.has(id) || !this.layer.get(id)) {
        this.release(l);
        this.declutterDirty = true;
      }
    }

    // 3. Create missing views within budget, biggest first (wanted is sorted).
    let budget = spec.createBudget ?? (this.isPixi ? 50 : 20);
    let more = this.selectDirty;
    for (const id of this.wanted) {
      if (this.live.has(id)) continue;
      if (budget <= 0) {
        more = true;
        break;
      }
      const a = this.layer.get(id);
      if (!a) continue;
      budget--;
      const state = this.layer.getState(id);
      const ctx = this.ctx(id, t);
      let view = spec.update ? this.pool.pop() : undefined;
      if (view) spec.update?.(view, a, state, ctx);
      else view = spec.create(a, state, ctx);
      this.mount(view);
      this.live.set(id, {
        id,
        view,
        a,
        state,
        dirty: false,
        box: null,
        sx: 0,
        sy: 0,
        covered: false,
      });
      this.declutterDirty = true;
    }

    // 4. Refresh changed views, then position everything.
    for (const l of this.live.values()) {
      const a = this.layer.get(l.id);
      if (!a) continue;
      const state = this.layer.getState(l.id);
      if (l.dirty || a !== l.a || state !== l.state || (zoomed && spec.updateOnZoom)) {
        if (spec.update) spec.update(l.view, a, state, this.ctx(l.id, t));
        else {
          this.dispose(l.view);
          l.view = spec.create(a, state, this.ctx(l.id, t));
          this.mount(l.view);
        }
        l.a = a;
        l.state = state;
        l.dirty = false;
        l.box = null;
        this.declutterDirty = true;
      }
      this.place(l, t, size);
    }
    // A pure pan moves every view by the same amount: overlaps stay as they are. While
    // zooming, re-check at the reselect pace and once more when the view settles.
    if (spec.avoidOverlap && spec.space !== 'image' && this.declutterDirty) {
      if (!viewChanged || now - this.lastDeclutter >= RESELECT_MS) {
        this.declutter(t);
        this.declutterDirty = false;
        this.lastDeclutter = now;
      } else more = true;
    }
    return more;
  }

  /** Greedy: show views in priority order, skip any that hits one already shown (grid buckets). */
  private declutter(t: ViewTransform): void {
    const opt = typeof this.spec.avoidOverlap === 'object' ? this.spec.avoidOverlap : {};
    const pad = opt.padding ?? 2;
    const scored: { l: Live<V>; p: number; area: number }[] = [];
    for (const l of this.live.values()) {
      const b = this.layer.bounds(l.id);
      const area = b ? b.width * b.height : 0;
      const p = opt.priority
        ? opt.priority(l.a, l.state, this.ctx(l.id, t))
        : l.state.selected
          ? 2
          : l.state.hovered
            ? 1
            : 0;
      scored.push({ l, p, area });
    }
    scored.sort((a, b) => b.p - a.p || b.area - a.area);
    const CELL = 64;
    const grid = new Map<number, Rect[]>();
    const key = (cx: number, cy: number) => cx * 100003 + cy;
    for (const { l } of scored) {
      if (!l.box) l.box = this.measure(l.view);
      const r = {
        x: l.sx + l.box.x - pad,
        y: l.sy + l.box.y - pad,
        width: l.box.width + pad * 2,
        height: l.box.height + pad * 2,
      };
      const cx0 = Math.floor(r.x / CELL);
      const cy0 = Math.floor(r.y / CELL);
      const cx1 = Math.floor((r.x + r.width) / CELL);
      const cy1 = Math.floor((r.y + r.height) / CELL);
      let hit = false;
      for (let cy = cy0; cy <= cy1 && !hit; cy++)
        for (let cx = cx0; cx <= cx1 && !hit; cx++)
          for (const o of grid.get(key(cx, cy)) ?? [])
            if (
              r.x < o.x + o.width &&
              o.x < r.x + r.width &&
              r.y < o.y + o.height &&
              o.y < r.y + r.height
            ) {
              hit = true;
              break;
            }
      if (!hit)
        for (let cy = cy0; cy <= cy1; cy++)
          for (let cx = cx0; cx <= cx1; cx++) {
            const k = key(cx, cy);
            const list = grid.get(k);
            if (list) list.push(r);
            else grid.set(k, [r]);
          }
      if (hit !== l.covered) {
        l.covered = hit;
        if (this.isPixi) (l.view as Container).visible = !hit;
        else (l.view as HTMLElement).style.visibility = hit ? 'hidden' : '';
      }
    }
  }

  /** Incremental version of `select` for a few changed ids (hover, selection, edits). */
  private recheck(t: ViewTransform, visible: Rect): void {
    const maxCount = this.spec.maxCount ?? (this.isPixi ? 500 : 100);
    const minImage = (this.spec.minScreenSize ?? 0) / t.scale;
    const wanted = new Set(this.wanted);
    for (const id of this.pendingIds) {
      if (this.eligible(id, t, visible, minImage) !== undefined) wanted.add(id);
      else wanted.delete(id);
    }
    this.pendingIds.clear();
    if (wanted.size > maxCount) {
      // The size cut-off decides who stays: let the full pass sort it out.
      this.select(t, visible);
      return;
    }
    this.wanted = [...wanted];
  }

  /** Size of the annotation if it should be decorated, else undefined. */
  private eligible(
    id: string,
    t: ViewTransform,
    visible: Rect,
    minImage: number,
  ): number | undefined {
    const b = this.layer.bounds(id);
    if (!b || !intersects(b, visible)) return undefined;
    const size = Math.max(b.width, b.height);
    if (size < minImage) return undefined;
    const state = this.layer.getState(id);
    if (state.hidden || !this.layer.isVisible(id)) return undefined;
    if (this.spec.withState && !state[this.spec.withState]) return undefined;
    if (this.spec.filter) {
      const a = this.layer.get(id);
      if (!a || !this.spec.filter(a, state, this.ctx(id, t))) return undefined;
    }
    return size;
  }

  private select(t: ViewTransform, visible: Rect): void {
    const spec = this.spec;
    const maxCount = spec.maxCount ?? (this.isPixi ? 500 : 100);
    const minImage = (spec.minScreenSize ?? 0) / t.scale;
    // Nothing can be big enough at this zoom: skip the spatial query entirely.
    if (minImage > this.layer.maxDimension) {
      this.wanted = [];
      return;
    }
    const scored: { id: string; size: number }[] = [];
    // A state flag narrows candidates to a handful (e.g. only the selection) without any spatial query.
    const candidates = spec.withState
      ? this.layer.withState(spec.withState)
      : this.layer.index.search(visible, minImage);
    for (const id of candidates) {
      const size = this.eligible(id, t, visible, minImage);
      if (size !== undefined) scored.push({ id, size });
    }
    if (scored.length > maxCount) scored.sort((p, q) => q.size - p.size).length = maxCount;
    this.wanted = scored.map((s) => s.id);
  }

  private ctx(id: string, t: ViewTransform): DecoratorContext {
    const b = this.layer.bounds(id) ?? { x: 0, y: 0, width: 0, height: 0 };
    return {
      bounds: b,
      screenWidth: b.width * t.scale,
      screenHeight: b.height * t.scale,
      scale: t.scale,
    };
  }

  private anchorPoint(l: Live<V>): Point {
    const a = this.spec.anchor ?? 'top-left';
    const b = this.layer.bounds(l.id) as Rect;
    if (typeof a === 'function') return a(l.a, b);
    const fx = a.endsWith('left') ? 0 : a.endsWith('right') ? 1 : 0.5;
    const fy = a.startsWith('top') ? 0 : a.startsWith('bottom') ? 1 : 0.5;
    return [b.x + b.width * fx, b.y + b.height * fy];
  }

  private place(l: Live<V>, t: ViewTransform, size: Size): void {
    const [ix, iy] = this.anchorPoint(l);
    if (this.spec.space === 'image') {
      if (this.isPixi) {
        const c = l.view as Container;
        c.position.set(ix, iy);
        // The world is mirrored when flipped; un-mirror the content so text stays readable.
        c.scale.y = Math.abs(c.scale.y) * (t.flipped ? -1 : 1);
      } else {
        const [sx, sy] = imageToScreen(t, ix, iy);
        (l.view as HTMLElement).style.transform =
          `translate3d(${sx}px, ${sy}px, 0) rotate(${t.rotation}rad) scale(${t.scale})`;
      }
      return;
    }
    const [sx, sy] = imageToScreen(t, ix, iy);
    let x = sx + (this.spec.offset?.[0] ?? 0);
    let y = sy + (this.spec.offset?.[1] ?? 0);
    const kv = this.spec.keepInView;
    if (kv) {
      const m = kv === true ? 8 : kv;
      if (!l.box) l.box = this.measure(l.view);
      const b = l.box;
      // Right/bottom first, so a view larger than the screen sticks to the top-left.
      x = Math.max(m - b.x, Math.min(x, size.width - m - b.x - b.width));
      y = Math.max(m - b.y, Math.min(y, size.height - m - b.y - b.height));
    }
    l.sx = Math.round(x);
    l.sy = Math.round(y);
    if (this.isPixi) (l.view as Container).position.set(l.sx, l.sy);
    else (l.view as HTMLElement).style.transform = `translate3d(${l.sx}px, ${l.sy}px, 0)`;
  }

  private measure(view: V): Rect {
    if (this.isPixi) {
      const b = (view as Container).getLocalBounds();
      const c = view as Container;
      return {
        x: (b.x - c.pivot.x) * c.scale.x,
        y: (b.y - c.pivot.y) * Math.abs(c.scale.y),
        width: b.width * c.scale.x,
        height: b.height * Math.abs(c.scale.y),
      };
    }
    const el = view as HTMLElement;
    // Positioned at (0,0): offsetLeft/Top are its margins. CSS `translate` is not accounted for.
    return { x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight };
  }

  private mount(view: V): void {
    if (this.isPixi) {
      const c = view as Container;
      c.visible = true;
      (this.spec.space === 'image' ? this.pixiImage : this.pixiScreen).addChild(c);
    } else {
      const el = view as HTMLElement;
      el.style.position = 'absolute';
      el.style.left = '0';
      el.style.top = '0';
      el.style.transformOrigin = '0 0';
      el.style.willChange = 'transform';
      el.style.display = '';
      el.style.visibility = '';
      if (el.parentElement !== this.htmlRoot) this.htmlRoot.appendChild(el);
    }
  }

  private release(l: Live<V>): void {
    this.live.delete(l.id);
    if (this.spec.update && this.pool.length < (this.spec.poolSize ?? 200)) {
      if (this.isPixi) (l.view as Container).visible = false;
      else (l.view as HTMLElement).style.display = 'none';
      this.pool.push(l.view);
    } else {
      this.dispose(l.view);
    }
  }

  private dispose(view: V): void {
    if (this.spec.destroy) this.spec.destroy(view);
    else if (this.isPixi) (view as Container).destroy({ children: true });
    else (view as HTMLElement).remove();
  }

  destroyAll(): void {
    for (const l of this.live.values()) this.dispose(l.view);
    for (const v of this.pool) this.dispose(v);
    this.live.clear();
    this.pool = [];
  }
}

export class DecoratorLayer {
  /** Screen-space PixiJS decorations. */
  readonly screenContainer = new Container({ label: 'annotix:decorations-screen' });
  /** Image-space PixiJS decorations. */
  readonly imageContainer = new Container({ label: 'annotix:decorations-image' });
  readonly htmlRoot: HTMLDivElement;
  private decorators = new Map<string, Decorator<Container | HTMLElement>>();
  private lastTransform: ViewTransform | null = null;

  constructor(private layer: AnnotationLayer) {
    this.htmlRoot = document.createElement('div');
    Object.assign(this.htmlRoot.style, {
      position: 'absolute',
      inset: '0',
      overflow: 'hidden',
      pointerEvents: 'none',
    });
  }

  add(id: string, spec: AnyDecoratorSpec): void {
    this.remove(id);
    this.decorators.set(
      id,
      new Decorator(
        spec as DecoratorSpec<Container | HTMLElement> & { kind: 'pixi' | 'html' },
        this.layer,
        this.screenContainer,
        this.imageContainer,
        this.htmlRoot,
      ),
    );
  }

  remove(id: string): void {
    this.decorators.get(id)?.destroyAll();
    this.decorators.delete(id);
  }

  has(id: string): boolean {
    return this.decorators.has(id);
  }

  /** The live view for an annotation, if it is currently decorated. */
  getView(decoratorId: string, annotationId: string): Container | HTMLElement | undefined {
    return this.decorators.get(decoratorId)?.live.get(annotationId)?.view;
  }

  invalidate(annotationId: string): void {
    for (const d of this.decorators.values()) d.invalidate(annotationId);
  }

  invalidateAll(): void {
    for (const d of this.decorators.values()) d.invalidateAll();
  }

  get count(): number {
    let n = 0;
    for (const d of this.decorators.values()) n += d.live.size;
    return n;
  }

  frame(t: ViewTransform, visible: Rect, size: Size): boolean {
    if (this.decorators.size === 0) return false;
    const p = this.lastTransform;
    const viewChanged =
      !p || p.x !== t.x || p.y !== t.y || p.scale !== t.scale || p.rotation !== t.rotation;
    this.lastTransform = { ...t };
    const now = performance.now();
    let more = false;
    for (const d of this.decorators.values())
      if (d.frame(t, visible, size, viewChanged, now)) more = true;
    return more;
  }

  destroy(): void {
    for (const id of Array.from(this.decorators.keys())) this.remove(id);
    this.htmlRoot.remove();
  }
}
