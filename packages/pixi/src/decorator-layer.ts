import { emptyRect, imageToScreen, intersects, transformsEqual } from '@annotix/core';
import type { Annotation, Point, Rect, Size, ViewTransform } from '@annotix/core';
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
  readonly bounds: Rect;
  /** Size of the annotation on screen, CSS px. */
  readonly screenWidth: number;
  readonly screenHeight: number;
  /** Screen px per image px. */
  readonly scale: number;
}

/**
 * Attach anything to annotations: PixiJS objects (`kind: 'pixi'`) or DOM elements (`kind: 'html'`).
 * You decide what it looks like; Annotix decides when it exists:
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
  anchor?: DecoratorAnchor | ((annotation: Annotation, bounds: Rect) => Point);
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
        priority?: (
          annotation: Annotation,
          state: AnnotationState,
          ctx: DecoratorContext,
        ) => number;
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
  filter?: (annotation: Annotation, state: AnnotationState, ctx: DecoratorContext) => boolean;
  /** Build the view. */
  create(annotation: Annotation, state: AnnotationState, ctx: DecoratorContext): V;
  /**
   * Refresh a view after its annotation or state changed, or to reuse a pooled view
   * for another annotation. Without it, views are recreated instead.
   */
  update?(view: V, annotation: Annotation, state: AnnotationState, ctx: DecoratorContext): void;
  /** Also call `update` whenever the zoom changes (e.g. the text shows the on-screen size). Default false. */
  updateOnZoom?: boolean;
  /** Called when a view is dropped for good. Default: `view.destroy()` / `element.remove()`. */
  destroy?(view: V): void;
}

export type PixiDecoratorSpec<V extends Container = Container> = DecoratorSpec<V> & {
  kind: 'pixi';
};
export type HtmlDecoratorSpec<V extends HTMLElement = HTMLElement> = DecoratorSpec<V> & {
  kind: 'html';
};
export type AnyDecoratorSpec = PixiDecoratorSpec | HtmlDecoratorSpec;

type View = Container | HTMLElement;

interface Live {
  id: string;
  view: View;
  annotation: Annotation;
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

class Decorator {
  readonly live = new Map<string, Live>();
  private pool: View[] = [];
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
    readonly spec: DecoratorSpec<View> & { kind: 'pixi' | 'html' },
    private layer: AnnotationLayer,
    private pixiScreen: Container,
    private pixiImage: Container,
    private htmlRoot: HTMLElement,
  ) {}

  get isPixi(): boolean {
    return this.spec.kind === 'pixi';
  }

  invalidate(id: string): void {
    const live = this.live.get(id);
    if (live) live.dirty = true;
    this.pendingIds.add(id);
  }

  invalidateAll(): void {
    for (const live of this.live.values()) live.dirty = true;
    this.selectDirty = true;
  }

  /** Returns true if work is left for another frame. */
  frame(
    transform: ViewTransform,
    visible: Rect,
    size: Size,
    viewChanged: boolean,
    now: number,
  ): boolean {
    const spec = this.spec;
    const zoomed = transform.scale !== this.lastScale;
    if (zoomed || transform.rotation !== this.lastRotation || spec.keepInView)
      this.declutterDirty = true;
    this.lastScale = transform.scale;
    this.lastRotation = transform.rotation;
    if (viewChanged) this.selectDirty = true;

    // 1. Decide which annotations should be decorated (throttled while moving).
    if (this.selectDirty && (now - this.lastSelect >= RESELECT_MS || !viewChanged)) {
      this.select(transform, visible);
      this.lastSelect = now;
      this.selectDirty = false;
      this.pendingIds.clear();
    }
    if (this.pendingIds.size) this.recheck(transform, visible);
    const wantedSet = new Set(this.wanted);

    // 2. Drop views that are no longer wanted.
    for (const [id, live] of this.live) {
      if (!wantedSet.has(id) || !this.layer.get(id)) {
        this.release(live);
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
      const annotation = this.layer.get(id);
      if (!annotation) continue;
      budget--;
      const state = this.layer.getState(id);
      const ctx = this.ctx(id, transform);
      let view = spec.update ? this.pool.pop() : undefined;
      if (view) spec.update?.(view, annotation, state, ctx);
      else view = spec.create(annotation, state, ctx);
      this.mount(view);
      this.live.set(id, {
        id,
        view,
        annotation,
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
    for (const live of this.live.values()) {
      const annotation = this.layer.get(live.id);
      if (!annotation) continue;
      const state = this.layer.getState(live.id);
      if (
        live.dirty ||
        annotation !== live.annotation ||
        state !== live.state ||
        (zoomed && spec.updateOnZoom)
      ) {
        if (spec.update) spec.update(live.view, annotation, state, this.ctx(live.id, transform));
        else {
          this.dispose(live.view);
          live.view = spec.create(annotation, state, this.ctx(live.id, transform));
          this.mount(live.view);
        }
        live.annotation = annotation;
        live.state = state;
        live.dirty = false;
        live.box = null;
        this.declutterDirty = true;
      }
      this.place(live, transform, size);
    }
    // A pure pan moves every view by the same amount: overlaps stay as they are. While
    // zooming, re-check at the reselect pace and once more when the view settles.
    if (spec.avoidOverlap && spec.space !== 'image' && this.declutterDirty) {
      if (!viewChanged || now - this.lastDeclutter >= RESELECT_MS) {
        this.declutter(transform);
        this.declutterDirty = false;
        this.lastDeclutter = now;
      } else more = true;
    }
    return more;
  }

  /** Greedy: show views in priority order, skip any that hits one already shown (grid buckets). */
  private declutter(transform: ViewTransform): void {
    const opt = typeof this.spec.avoidOverlap === 'object' ? this.spec.avoidOverlap : {};
    const pad = opt.padding ?? 2;
    const scored: { live: Live; priority: number; area: number }[] = [];
    for (const live of this.live.values()) {
      const bounds = this.layer.bounds(live.id);
      const area = bounds ? bounds.width * bounds.height : 0;
      const priority = opt.priority
        ? opt.priority(live.annotation, live.state, this.ctx(live.id, transform))
        : live.state.selected
          ? 2
          : live.state.hovered
            ? 1
            : 0;
      scored.push({ live, priority, area });
    }
    scored.sort((a, b) => b.priority - a.priority || b.area - a.area);
    const CELL = 64;
    const grid = new Map<number, Rect[]>();
    const key = (cx: number, cy: number) => cx * 100003 + cy;
    for (const { live } of scored) {
      if (!live.box) live.box = this.measure(live.view);
      const padded = {
        x: live.sx + live.box.x - pad,
        y: live.sy + live.box.y - pad,
        width: live.box.width + pad * 2,
        height: live.box.height + pad * 2,
      };
      const cx0 = Math.floor(padded.x / CELL);
      const cy0 = Math.floor(padded.y / CELL);
      const cx1 = Math.floor((padded.x + padded.width) / CELL);
      const cy1 = Math.floor((padded.y + padded.height) / CELL);
      let hit = false;
      for (let cy = cy0; cy <= cy1 && !hit; cy++)
        for (let cx = cx0; cx <= cx1 && !hit; cx++)
          for (const rect of grid.get(key(cx, cy)) ?? [])
            if (
              padded.x < rect.x + rect.width &&
              rect.x < padded.x + padded.width &&
              padded.y < rect.y + rect.height &&
              rect.y < padded.y + padded.height
            ) {
              hit = true;
              break;
            }
      if (!hit)
        for (let cy = cy0; cy <= cy1; cy++)
          for (let cx = cx0; cx <= cx1; cx++) {
            const k = key(cx, cy);
            const list = grid.get(k);
            if (list) list.push(padded);
            else grid.set(k, [padded]);
          }
      if (hit !== live.covered) {
        live.covered = hit;
        if (live.view instanceof Container) live.view.visible = !hit;
        else live.view.style.visibility = hit ? 'hidden' : '';
      }
    }
  }

  /** Incremental version of `select` for a few changed ids (hover, selection, edits). */
  private recheck(transform: ViewTransform, visible: Rect): void {
    const maxCount = this.spec.maxCount ?? (this.isPixi ? 500 : 100);
    const minImage = (this.spec.minScreenSize ?? 0) / transform.scale;
    const wanted = new Set(this.wanted);
    for (const id of this.pendingIds) {
      if (this.eligible(id, transform, visible, minImage) !== undefined) wanted.add(id);
      else wanted.delete(id);
    }
    this.pendingIds.clear();
    if (wanted.size > maxCount) {
      // The size cut-off decides who stays: let the full pass sort it out.
      this.select(transform, visible);
      return;
    }
    this.wanted = [...wanted];
  }

  /** Size of the annotation if it should be decorated, else undefined. */
  private eligible(
    id: string,
    transform: ViewTransform,
    visible: Rect,
    minImage: number,
  ): number | undefined {
    const bounds = this.layer.bounds(id);
    if (!bounds || !intersects(bounds, visible)) return undefined;
    const size = Math.max(bounds.width, bounds.height);
    if (size < minImage) return undefined;
    const state = this.layer.getState(id);
    if (state.hidden || !this.layer.isVisible(id)) return undefined;
    if (this.spec.withState && !state[this.spec.withState]) return undefined;
    if (this.spec.filter) {
      const annotation = this.layer.get(id);
      if (!annotation || !this.spec.filter(annotation, state, this.ctx(id, transform)))
        return undefined;
    }
    return size;
  }

  private select(transform: ViewTransform, visible: Rect): void {
    const spec = this.spec;
    const maxCount = spec.maxCount ?? (this.isPixi ? 500 : 100);
    const minImage = (spec.minScreenSize ?? 0) / transform.scale;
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
      const size = this.eligible(id, transform, visible, minImage);
      if (size !== undefined) scored.push({ id, size });
    }
    if (scored.length > maxCount)
      scored.sort((first, second) => second.size - first.size).length = maxCount;
    this.wanted = scored.map((entry) => entry.id);
  }

  private ctx(id: string, transform: ViewTransform): DecoratorContext {
    const bounds = this.layer.bounds(id) ?? { x: 0, y: 0, width: 0, height: 0 };
    return {
      bounds,
      screenWidth: bounds.width * transform.scale,
      screenHeight: bounds.height * transform.scale,
      scale: transform.scale,
    };
  }

  private anchorPoint(live: Live): Point {
    const anchor = this.spec.anchor ?? 'top-left';
    const bounds = this.layer.bounds(live.id) ?? emptyRect();
    if (typeof anchor === 'function') return anchor(live.annotation, bounds);
    const fx = anchor.endsWith('left') ? 0 : anchor.endsWith('right') ? 1 : 0.5;
    const fy = anchor.startsWith('top') ? 0 : anchor.startsWith('bottom') ? 1 : 0.5;
    return [bounds.x + bounds.width * fx, bounds.y + bounds.height * fy];
  }

  private place(live: Live, transform: ViewTransform, size: Size): void {
    const [ix, iy] = this.anchorPoint(live);
    if (this.spec.space === 'image') {
      if (live.view instanceof Container) {
        const container = live.view;
        container.position.set(ix, iy);
        // The world is mirrored when flipped; un-mirror the content so text stays readable.
        container.scale.y = Math.abs(container.scale.y) * (transform.flipped ? -1 : 1);
      } else {
        const [sx, sy] = imageToScreen(transform, ix, iy);
        live.view.style.transform = `translate3d(${sx}px, ${sy}px, 0) rotate(${transform.rotation}rad) scale(${transform.scale})`;
      }
      return;
    }
    const [sx, sy] = imageToScreen(transform, ix, iy);
    let x = sx + (this.spec.offset?.[0] ?? 0);
    let y = sy + (this.spec.offset?.[1] ?? 0);
    const kv = this.spec.keepInView;
    if (kv) {
      const margin = kv === true ? 8 : kv;
      if (!live.box) live.box = this.measure(live.view);
      const bounds = live.box;
      // Right/bottom first, so a view larger than the screen sticks to the top-left.
      x = Math.max(margin - bounds.x, Math.min(x, size.width - margin - bounds.x - bounds.width));
      y = Math.max(margin - bounds.y, Math.min(y, size.height - margin - bounds.y - bounds.height));
    }
    live.sx = Math.round(x);
    live.sy = Math.round(y);
    if (live.view instanceof Container) live.view.position.set(live.sx, live.sy);
    else live.view.style.transform = `translate3d(${live.sx}px, ${live.sy}px, 0)`;
  }

  private measure(view: View): Rect {
    if (view instanceof Container) {
      const bounds = view.getLocalBounds();
      const container = view;
      return {
        x: (bounds.x - container.pivot.x) * container.scale.x,
        y: (bounds.y - container.pivot.y) * Math.abs(container.scale.y),
        width: bounds.width * container.scale.x,
        height: bounds.height * Math.abs(container.scale.y),
      };
    }
    const element = view;
    // Positioned at (0,0): offsetLeft/Top are its margins. CSS `translate` is not accounted for.
    return {
      x: element.offsetLeft,
      y: element.offsetTop,
      width: element.offsetWidth,
      height: element.offsetHeight,
    };
  }

  private mount(view: View): void {
    if (view instanceof Container) {
      const container = view;
      container.visible = true;
      (this.spec.space === 'image' ? this.pixiImage : this.pixiScreen).addChild(container);
    } else {
      const element = view;
      element.style.position = 'absolute';
      element.style.left = '0';
      element.style.top = '0';
      element.style.transformOrigin = '0 0';
      element.style.willChange = 'transform';
      element.style.display = '';
      element.style.visibility = '';
      if (element.parentElement !== this.htmlRoot) this.htmlRoot.appendChild(element);
    }
  }

  private release(live: Live): void {
    this.live.delete(live.id);
    if (this.spec.update && this.pool.length < (this.spec.poolSize ?? 200)) {
      if (live.view instanceof Container) live.view.visible = false;
      else live.view.style.display = 'none';
      this.pool.push(live.view);
    } else {
      this.dispose(live.view);
    }
  }

  private dispose(view: View): void {
    if (this.spec.destroy) this.spec.destroy(view);
    else if (view instanceof Container) view.destroy({ children: true });
    else view.remove();
  }

  destroyAll(): void {
    for (const live of this.live.values()) this.dispose(live.view);
    for (const view of this.pool) this.dispose(view);
    this.live.clear();
    this.pool = [];
  }
}

/** Creates, places and reuses the decorator views of the annotations on screen. */
export class DecoratorLayer {
  /** Screen-space PixiJS decorations. */
  readonly screenContainer = new Container({ label: 'annotix:decorations-screen' });
  /** Image-space PixiJS decorations. */
  readonly imageContainer = new Container({ label: 'annotix:decorations-image' });
  readonly htmlRoot: HTMLDivElement;
  private decorators = new Map<string, Decorator>();
  private lastView: { transform: ViewTransform; size: Size } | null = null;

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
      new Decorator(spec, this.layer, this.screenContainer, this.imageContainer, this.htmlRoot),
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
    for (const decorator of this.decorators.values()) decorator.invalidate(annotationId);
  }

  invalidateAll(): void {
    for (const decorator of this.decorators.values()) decorator.invalidateAll();
  }

  get count(): number {
    let count = 0;
    for (const decorator of this.decorators.values()) count += decorator.live.size;
    return count;
  }

  frame(transform: ViewTransform, visible: Rect, size: Size): boolean {
    if (this.decorators.size === 0) return false;
    // A resize shows new image area under the same transform, so it counts as a change too.
    const last = this.lastView;
    const viewChanged =
      !last ||
      !transformsEqual(last.transform, transform) ||
      last.size.width !== size.width ||
      last.size.height !== size.height;
    this.lastView = { transform: { ...transform }, size: { ...size } };
    const now = performance.now();
    let more = false;
    for (const decorator of this.decorators.values())
      if (decorator.frame(transform, visible, size, viewChanged, now)) more = true;
    return more;
  }

  destroy(): void {
    for (const id of Array.from(this.decorators.keys())) this.remove(id);
    this.htmlRoot.remove();
  }
}
