import type { Annotation, Point, Shape } from '@annotix/core';
import type { AnnotationState, Annotix, AnnotixPointerEvent } from '@annotix/pixi';
import { Graphics } from 'pixi.js';

import { builtinRules } from './rules';
import type { DragInput, EditHandle, EditRule } from './rules';

export interface HandleLook {
  /** Square handle edge / vertex diameter in CSS px. Default 9. */
  size: number;
  fill: number;
  stroke: number;
  /** Rotate handle and the frame line. */
  accent: number;
}

export interface EditChange {
  readonly before: Annotation;
  readonly after: Annotation;
  readonly phase: 'start' | 'move' | 'end';
  /** What was dragged: a handle, the body (`'move'`) or a deleted handle (`'remove'`). */
  readonly action: 'handle' | 'move' | 'remove';
  readonly handle?: EditHandle;
}

export interface ConstrainContext {
  readonly action: EditChange['action'];
  readonly handle?: EditHandle;
}

export interface EditorOptions {
  /** Edit rules per shape type, merged over the built-ins. Set a type to `null` to disable it. */
  rules?: Readonly<Record<string, EditRule | null>>;
  look?: Partial<HandleLook>;
  /**
   * Draw a handle yourself (into a screen-space Graphics, at `screen`). Return false to fall
   * back to the built-in look, e.g. only customize your own handle kinds.
   */
  drawHandle?: (
    graphics: Graphics,
    handle: EditHandle,
    screen: Point,
    state: { hover: boolean; active: boolean },
  ) => boolean | undefined;
  /**
   * Whether an annotation may be edited at all (e.g. `(annotation, state) => !state.locked`).
   * Non-editable ones show no handles and ignore drags, nudges and vertex deletes; they can still
   * be selected. Re-checked when the target's state changes.
   */
  editable?: (annotation: Annotation, state: AnnotationState) => boolean;
  /** Drag the body to move the shape. Default true. */
  move?: boolean;
  /** Snap dragged image coordinates (e.g. to whole pixels, a grid, or other shapes). */
  snap?: (point: Point, ctx: { annotation: Annotation; handle?: EditHandle }) => Point;
  /**
   * Veto or adjust an edit before it is applied (return undefined to reject this step).
   * `ctx.action` tells a body move from a handle drag; see `keepInside` for a ready-made one.
   */
  constrain?: (
    next: Annotation,
    previous: Annotation,
    ctx: ConstrainContext,
  ) => Annotation | undefined;
  /** Called on start, every move, and end. Push `before`/`after` from `'end'` to your undo stack. */
  onChange?: (change: EditChange) => void;
  /** Listener priority on the engine; above your tools so handle drags win. Default 100. */
  priority?: number;
  /** Extra screen px around handles that still count as a hit. Default 4. */
  hitSlop?: number;
}

interface Drag {
  before: Annotation;
  start: Point;
  handle: EditHandle | undefined;
  moved: boolean;
}

/**
 * Transform handles for one annotation at a time: resize, rotate, move and vertex editing.
 * Purely optional: it only uses Annotix's public API (events, update, layers).
 */
export class Editor {
  private readonly rules: Map<string, EditRule>;
  private readonly look: HandleLook;
  private readonly graphics = new Graphics({ label: 'annotix:edit-handles' });
  private target: string | undefined;
  private shown: Annotation | undefined;
  private handles: EditHandle[] = [];
  private hover: EditHandle | undefined;
  private drag: Drag | undefined;
  private readonly cleanups: (() => void)[] = [];
  private enabled = true;

  constructor(
    readonly engine: Annotix,
    private readonly options: EditorOptions = {},
  ) {
    this.rules = new Map(Object.entries(builtinRules));
    for (const [type, rule] of Object.entries(options.rules ?? {})) {
      if (rule) this.rules.set(type, rule);
      else this.rules.delete(type);
    }
    this.look = { size: 9, fill: 0xffffff, stroke: 0x1d6cff, accent: 0x1d6cff, ...options.look };
    engine.layers.screen.addChild(this.graphics);
    const priority = { priority: options.priority ?? 100 };
    this.cleanups.push(
      engine.on('pointerdown', (event) => this.onDown(event), priority),
      engine.on('pointermove', (event) => this.onMove(event), priority),
      engine.on('pointerup', (event) => this.onUp(event), priority),
      engine.on('pointercancel', (event) => this.onUp(event), priority),
      engine.on('dblclick', (event) => this.onDblClick(event), priority),
      engine.on('viewchange', () => this.redraw()),
      engine.on('statechange', (change) => {
        if (this.options.editable && this.target && change.ids.includes(this.target)) {
          if (this.drag && !this.rule(this.drag.before)) this.cancel();
          this.redraw();
          this.engine.requestRender();
        }
      }),
      // Follow outside changes to the target (undo, reloads, removal).
      engine.on('change', (change) => {
        if (!this.target || this.drag) return;
        if (change.type === 'reset' || change.ids.includes(this.target)) {
          if (this.engine.get(this.target) !== this.shown) this.redraw();
        }
      }),
    );
  }

  /** The annotation being edited, if any. */
  get targetId(): string | undefined {
    return this.target;
  }

  get isDragging(): boolean {
    return this.drag?.moved === true;
  }

  /** Edit this annotation (or nothing). Annotations without a rule show no handles. */
  attach(id: string | undefined): void {
    if (this.drag) this.cancel();
    this.target = id;
    this.setHover(undefined);
    this.redraw();
    this.engine.requestRender();
  }

  /** Temporarily hide handles and ignore input (e.g. while another tool is active). */
  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on && this.drag) this.cancel();
    this.redraw();
    this.engine.requestRender();
  }

  setRule(type: string, rule: EditRule | null): void {
    if (rule) this.rules.set(type, rule);
    else this.rules.delete(type);
    this.redraw();
  }

  /** Start dragging the body from a pointerdown you handled yourself (select-and-drag in one go). */
  startMove(event: AnnotixPointerEvent): void {
    const annotation = this.target ? this.engine.get(this.target) : undefined;
    if (!annotation || this.options.move === false || !this.rule(annotation)?.translate) return;
    event.preventNavigation();
    this.drag = { before: annotation, start: event.image, handle: undefined, moved: false };
  }

  /**
   * Move the target by image px (keyboard nudging). Reported as one finished edit, so
   * each call is one undo step; batch repeats yourself if you prefer.
   */
  nudge(dx: number, dy: number): void {
    const annotation = this.target ? this.engine.get(this.target) : undefined;
    const translate = annotation && this.rule(annotation)?.translate;
    if (!annotation || !translate || this.drag) return;
    let next: Annotation | undefined = {
      ...annotation,
      shape: translate(annotation.shape, dx, dy),
    };
    if (this.options.constrain) next = this.options.constrain(next, annotation, { action: 'move' });
    if (!next) return;
    this.engine.update(next);
    this.options.onChange?.({ before: annotation, after: next, phase: 'end', action: 'move' });
    this.redraw();
  }

  /** Abort the current drag and restore the shape. */
  cancel(): void {
    const drag = this.drag;
    if (!drag) return;
    this.drag = undefined;
    if (drag.moved) this.engine.update(drag.before);
    this.redraw();
  }

  /** Handles of the current target in image px (for your own UI or tests). */
  getHandles(): EditHandle[] {
    return this.handles.slice();
  }

  destroy(): void {
    for (const cleanup of this.cleanups) cleanup();
    this.cleanups.length = 0;
    this.setHover(undefined);
    this.graphics.destroy();
  }

  // ---------- internals ----------

  private rule(annotation: Annotation): EditRule | undefined {
    const ok = this.options.editable;
    if (ok && !ok(annotation, this.engine.getState(annotation.id))) return undefined;
    return this.rules.get(annotation.shape.type);
  }

  /** The hovered handle and its cursor. Without either, the cursor belongs to someone else. */
  private setHover(handle: EditHandle | undefined): void {
    if (!handle && !this.hover) return;
    this.hover = handle;
    this.engine.viewport.mountElement.style.cursor = handle?.cursor ?? '';
  }

  private redraw(): void {
    const graphics = this.graphics;
    graphics.clear();
    const annotation = this.target ? this.engine.get(this.target) : undefined;
    this.shown = annotation;
    if (this.target && !annotation) this.target = undefined; // removed
    const rule = annotation && this.rule(annotation);
    if (!annotation || !rule || !this.enabled) {
      this.handles = [];
      this.setHover(undefined);
      return;
    }
    const pixel = this.engine.pixelSize;
    this.handles = declutter(
      rule.handles(annotation.shape, { pixel }),
      (point) => this.engine.imageToScreen(point),
      this.look.size,
    );
    const look = this.look;
    const toScreen = (point: Point) => this.engine.imageToScreen(point);

    const frame = rule.frame?.(annotation.shape);
    if (frame && frame.length > 1) {
      const points = frame.flatMap((point) => toScreen(point));
      graphics.poly(points, true).stroke({ color: look.accent, width: 1, alpha: 0.5 });
    }
    const rotateHandle = this.handles.find((handle) => handle.kind === 'rotate');
    if (rotateHandle) {
      // Stem from the top-center resize handle to the rotate knob.
      const top = this.handles.find((handle) => handle.id === '0,-1');
      if (top) {
        const [x0, y0] = toScreen(top.point);
        const [x1, y1] = toScreen(rotateHandle.point);
        graphics.moveTo(x0, y0).lineTo(x1, y1).stroke({ color: look.accent, width: 1 });
      }
    }
    // Draw insert handles first so vertices sit on top.
    const order = [...this.handles].sort((a, b) => kindOrder(b.kind) - kindOrder(a.kind));
    const activeId = this.drag?.handle?.id;
    // Off-screen handles are skipped, so huge polygons stay cheap to edit when zoomed in.
    const { width: vw, height: vh } = this.engine.viewport.getSize();
    const margin = look.size * 2;
    for (const handle of order) {
      const point = toScreen(handle.point);
      if (
        point[0] < -margin ||
        point[1] < -margin ||
        point[0] > vw + margin ||
        point[1] > vh + margin
      )
        continue;
      const state = { hover: this.hover?.id === handle.id, active: activeId === handle.id };
      if (this.options.drawHandle?.(graphics, handle, point, state)) continue;
      drawBuiltinHandle(graphics, handle, point, state, look);
    }
  }

  private hitHandle(screen: Point): EditHandle | undefined {
    const reach = this.look.size / 2 + (this.options.hitSlop ?? 4);
    let best: EditHandle | undefined;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const handle of this.handles) {
      const [x, y] = this.engine.imageToScreen(handle.point);
      const distance = Math.hypot(x - screen[0], y - screen[1]);
      // Prefer vertices over insert/resize handles when they overlap.
      const bias = kindOrder(handle.kind) * 0.01;
      if (distance <= reach && distance + bias < bestDistance) {
        best = handle;
        bestDistance = distance + bias;
      }
    }
    return best;
  }

  private onDown(event: AnnotixPointerEvent): void {
    if (!this.enabled || !this.target) return;
    if (event.original.button !== 0) return;
    const annotation = this.engine.get(this.target);
    if (!annotation) return;
    const handle = this.hitHandle(event.screen);
    if (handle) {
      event.preventNavigation();
      event.stopPropagation();
      if (event.original.altKey && this.tryRemove(annotation, handle)) return;
      this.drag = { before: annotation, start: event.image, handle, moved: false };
      this.redraw();
      return;
    }
    // Body drag only when the target is what's on top under the pointer.
    if (this.options.move !== false && this.rule(annotation)?.translate) {
      if (this.engine.hitTest(event.image)[0]?.id === annotation.id) {
        event.preventNavigation();
        event.stopPropagation();
        this.drag = { before: annotation, start: event.image, handle: undefined, moved: false };
      }
    }
  }

  private onMove(event: AnnotixPointerEvent): void {
    if (!this.enabled) return;
    const drag = this.drag;
    if (!drag) {
      if (!this.target || event.original.buttons) return;
      const handle = this.hitHandle(event.screen);
      if (handle?.id !== this.hover?.id) {
        this.setHover(handle);
        this.redraw();
        this.engine.requestRender();
      }
      if (handle) event.stopPropagation(); // keep tools' hover logic from overriding the cursor
      return;
    }
    event.preventNavigation();
    event.stopPropagation();
    const rule = this.rule(drag.before);
    if (!rule) return;
    const { shiftKey, altKey } = event.original;
    const snap = (point: Point) =>
      this.options.snap
        ? this.options.snap(point, { annotation: drag.before, handle: drag.handle })
        : point;
    let shape: Shape;
    if (drag.handle) {
      const input: DragInput = {
        handle: drag.handle,
        start: drag.start,
        current: snap(event.image),
        shift: shiftKey,
        alt: altKey,
        pixel: this.engine.pixelSize,
      };
      shape = rule.drag(drag.before.shape, input);
    } else if (rule.translate) {
      const current = snap(event.image);
      let dx = current[0] - drag.start[0];
      let dy = current[1] - drag.start[1];
      if (shiftKey) {
        // Axis lock.
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      shape = rule.translate(drag.before.shape, dx, dy);
    } else {
      return;
    }
    const previous = this.engine.get(drag.before.id) ?? drag.before;
    let next: Annotation | undefined = { ...drag.before, shape };
    if (this.options.constrain)
      next = this.options.constrain(
        next,
        previous,
        drag.handle ? { action: 'handle', handle: drag.handle } : { action: 'move' },
      );
    if (!next) return;
    if (!drag.moved) {
      drag.moved = true;
      this.emit(drag, drag.before, 'start');
    }
    this.engine.update(next);
    this.emit(drag, next, 'move');
    this.redraw();
  }

  private onUp(event: AnnotixPointerEvent): void {
    const drag = this.drag;
    if (!drag) return;
    this.drag = undefined;
    event.preventNavigation();
    const after = this.engine.get(drag.before.id);
    if (drag.moved && after) this.emit(drag, after, 'end');
    this.redraw();
    this.engine.requestRender();
  }

  private onDblClick(event: AnnotixPointerEvent): void {
    if (!this.enabled || !this.target) return;
    const annotation = this.engine.get(this.target);
    const handle = this.hitHandle(event.screen);
    if (!annotation || !handle) return;
    event.preventNavigation();
    event.stopPropagation();
    this.tryRemove(annotation, handle);
  }

  private tryRemove(annotation: Annotation, handle: EditHandle): boolean {
    const shape = this.rule(annotation)?.remove?.(annotation.shape, handle);
    if (!shape) return false;
    let next: Annotation | undefined = { ...annotation, shape };
    if (this.options.constrain)
      next = this.options.constrain(next, annotation, { action: 'remove', handle });
    if (!next) return false;
    this.engine.update(next);
    this.options.onChange?.({
      before: annotation,
      after: next,
      phase: 'end',
      action: 'remove',
      handle,
    });
    this.setHover(undefined);
    this.redraw();
    return true;
  }

  private emit(drag: Drag, after: Annotation, phase: EditChange['phase']): void {
    this.options.onChange?.({
      before: drag.before,
      after,
      phase,
      action: drag.handle ? 'handle' : 'move',
      handle: drag.handle,
    });
  }
}

/**
 * Drops handles that would sit on top of a more important one (small shapes on screen):
 * vertices win over rotate, rotate over resize corners, corners over edge midpoints.
 */
function declutter(
  handles: EditHandle[],
  toScreen: (point: Point) => Point,
  size: number,
): EditHandle[] {
  const ranked = handles
    .map((handle, i) => ({
      handle,
      i,
      screen: toScreen(handle.point),
      rank: kindOrder(handle.kind) * 2 + (isEdge(handle) ? 1 : 0),
    }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i);
  const kept: typeof ranked = [];
  const min = size * 1.2;
  // Spatial hash of kept handles: O(n) even for polygons with thousands of vertices.
  const grid = new Map<string, Point[]>();
  const cell = (x: number, y: number) => `${Math.floor(x / min)},${Math.floor(y / min)}`;
  const near = (point: Point) => {
    const cx = Math.floor(point[0] / min);
    const cy = Math.floor(point[1] / min);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const other of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (Math.hypot(other[0] - point[0], other[1] - point[1]) < min) return true;
        }
      }
    }
    return false;
  };
  for (const candidate of ranked) {
    // Vertices are never dropped: they are the shape.
    if (candidate.handle.kind !== 'vertex' && near(candidate.screen)) continue;
    kept.push(candidate);
    const k = cell(candidate.screen[0], candidate.screen[1]);
    const list = grid.get(k);
    if (list) list.push(candidate.screen);
    else grid.set(k, [candidate.screen]);
  }
  return kept.sort((a, b) => a.i - b.i).map((candidate) => candidate.handle);
}

const isEdge = (handle: EditHandle) =>
  handle.kind === 'resize' && /^-?\d,0$|^0,-?\d$/.test(handle.id);

function kindOrder(kind: string): number {
  return kind === 'vertex' ? 0 : kind === 'rotate' ? 1 : kind === 'resize' ? 2 : 3;
}

function drawBuiltinHandle(
  graphics: Graphics,
  handle: EditHandle,
  [x, y]: Point,
  state: { hover: boolean; active: boolean },
  look: HandleLook,
): void {
  const size = look.size * (state.hover || state.active ? 1.25 : 1);
  switch (handle.kind) {
    case 'vertex':
      graphics.circle(x, y, size / 2);
      if (handle.look !== 'hollow')
        graphics.fill({
          color: state.active ? look.stroke : look.fill,
          alpha: handle.look === 'faded' ? 0.45 : 1,
        });
      graphics.stroke({ color: look.stroke, width: 1.5, alpha: handle.look ? 0.75 : 1 });
      break;
    case 'insert':
      graphics
        .circle(x, y, size / 3)
        .fill({ color: look.fill, alpha: state.hover ? 1 : 0.6 })
        .stroke({
          color: look.stroke,
          width: 1,
          alpha: 0.8,
        });
      break;
    case 'rotate':
      graphics
        .circle(x, y, size / 2)
        .fill(look.fill)
        .stroke({ color: look.accent, width: 1.5 });
      break;
    default:
      graphics
        .rect(x - size / 2, y - size / 2, size, size)
        .fill(state.active ? look.stroke : look.fill)
        .stroke({ color: look.stroke, width: 1.5 });
  }
}

/** Adds transform handles to an engine. Call `destroy()` when done. */
export function createEditor(engine: Annotix, options: EditorOptions = {}): Editor {
  return new Editor(engine, options);
}
