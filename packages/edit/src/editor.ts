import type { Annotation, Point, Shape } from '@annotix/core';
import type { Annotix, AnnotationState, AnnotixPointerEvent } from '@annotix/pixi';
import { Graphics } from 'pixi.js';
import { builtinRules, type DragInput, type EditHandle, type EditRule } from './rules';

export interface HandleLook {
  /** Square handle edge / vertex diameter in CSS px. Default 9. */
  size: number;
  fill: number;
  stroke: number;
  /** Rotate handle and the frame line. */
  accent: number;
}

export interface EditChange {
  before: Annotation;
  after: Annotation;
  phase: 'start' | 'move' | 'end';
  /** What was dragged: a handle, the body (`'move'`) or a deleted handle (`'remove'`). */
  action: 'handle' | 'move' | 'remove';
  handle?: EditHandle;
}

export interface ConstrainContext {
  action: EditChange['action'];
  handle?: EditHandle;
}

export interface EditorOptions {
  /** Edit rules per shape type, merged over the built-ins. Set a type to `null` to disable it. */
  rules?: Record<string, EditRule | null>;
  look?: Partial<HandleLook>;
  /**
   * Draw a handle yourself (into a screen-space Graphics, at `screen`). Return false to fall
   * back to the built-in look, e.g. only customise your own handle kinds.
   */
  drawHandle?: (
    g: Graphics,
    handle: EditHandle,
    screen: Point,
    state: { hover: boolean; active: boolean },
  ) => boolean | undefined;
  /**
   * Whether an annotation may be edited at all (e.g. `(a, s) => !s.locked`). Non-editable ones
   * show no handles and ignore drags, nudges and vertex deletes; they can still be selected.
   * Re-checked when the target's state changes.
   */
  editable?: (a: Annotation, state: AnnotationState) => boolean;
  /** Drag the body to move the shape. Default true. */
  move?: boolean;
  /** Snap dragged image coordinates (e.g. to whole pixels, a grid, or other shapes). */
  snap?: (p: Point, ctx: { annotation: Annotation; handle?: EditHandle }) => Point;
  /**
   * Veto or adjust an edit before it is applied (return null to reject this step).
   * `ctx.action` tells a body move from a handle drag; see `keepInside` for a ready-made one.
   */
  constrain?: (next: Annotation, prev: Annotation, ctx: ConstrainContext) => Annotation | null;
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
  handle: EditHandle | null;
  moved: boolean;
}

/**
 * Transform handles for one annotation at a time: resize, rotate, move and vertex editing.
 * Purely optional: it only uses annotix's public API (events, update, layers).
 */
export class Editor {
  private rules: Map<string, EditRule>;
  private look: HandleLook;
  private g = new Graphics({ label: 'annotix:edit-handles' });
  private target: string | null = null;
  private shown: Annotation | null = null;
  private handles: EditHandle[] = [];
  private hover: EditHandle | null = null;
  private drag: Drag | null = null;
  private offs: (() => void)[] = [];
  private enabled = true;

  constructor(
    readonly engine: Annotix,
    private options: EditorOptions = {},
  ) {
    this.rules = new Map(Object.entries(builtinRules));
    for (const [type, rule] of Object.entries(options.rules ?? {})) {
      if (rule) this.rules.set(type, rule);
      else this.rules.delete(type);
    }
    this.look = { size: 9, fill: 0xffffff, stroke: 0x1d6cff, accent: 0x1d6cff, ...options.look };
    engine.layers.screen.addChild(this.g);
    const p = { priority: options.priority ?? 100 };
    this.offs.push(
      engine.on('pointerdown', (e) => this.onDown(e), p),
      engine.on('pointermove', (e) => this.onMove(e), p),
      engine.on('pointerup', (e) => this.onUp(e), p),
      engine.on('pointercancel', (e) => this.onUp(e), p),
      engine.on('dblclick', (e) => this.onDblClick(e), p),
      engine.on('viewchange', () => this.redraw()),
      engine.on('statechange', (c) => {
        if (this.options.editable && this.target && c.ids.includes(this.target)) {
          if (this.drag && !this.rule(this.drag.before)) this.cancel();
          this.redraw();
          this.engine.requestRender();
        }
      }),
      // Follow outside changes to the target (undo, reloads, removal).
      engine.on('change', (c) => {
        if (!this.target || this.drag) return;
        if (c.type === 'reset' || c.ids.includes(this.target)) {
          if (this.engine.get(this.target) !== this.shown) this.redraw();
        }
      }),
    );
  }

  /** The annotation being edited, if any. */
  get targetId(): string | null {
    return this.target;
  }

  get isDragging(): boolean {
    return !!this.drag?.moved;
  }

  /** Edit this annotation (or nothing). Annotations without a rule show no handles. */
  attach(id: string | null): void {
    if (this.drag) this.cancel();
    this.target = id;
    this.hover = null;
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
  startMove(e: AnnotixPointerEvent): void {
    const a = this.target ? this.engine.get(this.target) : undefined;
    if (!a || this.options.move === false || !this.rule(a)?.translate) return;
    e.preventNavigation();
    this.drag = { before: a, start: e.image, handle: null, moved: false };
  }

  /**
   * Move the target by image px (keyboard nudging). Reported as one finished edit, so
   * each call is one undo step; batch repeats yourself if you prefer.
   */
  nudge(dx: number, dy: number): void {
    const a = this.target ? this.engine.get(this.target) : undefined;
    const t = a && this.rule(a)?.translate;
    if (!a || !t || this.drag) return;
    let next: Annotation | null = { ...a, shape: t(a.shape, dx, dy) };
    if (this.options.constrain) next = this.options.constrain(next, a, { action: 'move' });
    if (!next) return;
    this.engine.update(next);
    this.options.onChange?.({ before: a, after: next, phase: 'end', action: 'move' });
    this.redraw();
  }

  /** Abort the current drag and restore the shape. */
  cancel(): void {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (d.moved) this.engine.update(d.before);
    this.redraw();
  }

  /** Handles of the current target in image px (for your own UI or tests). */
  getHandles(): EditHandle[] {
    return this.handles.slice();
  }

  destroy(): void {
    for (const off of this.offs) off();
    this.offs = [];
    this.g.destroy();
  }

  // ---------- internals ----------

  private rule(a: Annotation): EditRule | undefined {
    const ok = this.options.editable;
    if (ok && !ok(a, this.engine.getState(a.id))) return undefined;
    return this.rules.get(a.shape.type);
  }

  private redraw(): void {
    const g = this.g;
    g.clear();
    const a = this.target ? this.engine.get(this.target) : undefined;
    this.shown = a ?? null;
    if (this.target && !a) this.target = null; // removed
    const rule = a && this.rule(a);
    if (!a || !rule || !this.enabled) {
      this.handles = [];
      return;
    }
    const pixel = this.engine.pixelSize;
    this.handles = declutter(
      rule.handles(a.shape, { pixel }),
      (p) => this.engine.imageToScreen(p),
      this.look.size,
    );
    const L = this.look;
    const toScreen = (p: Point) => this.engine.imageToScreen(p);

    const frame = rule.frame?.(a.shape);
    if (frame && frame.length > 1) {
      const pts = frame.flatMap((p) => toScreen(p));
      g.poly(pts, true).stroke({ color: L.accent, width: 1, alpha: 0.5 });
    }
    const rot = this.handles.find((h) => h.kind === 'rotate');
    if (rot) {
      // Stem from the top-center resize handle to the rotate knob.
      const top = this.handles.find((h) => h.id === '0,-1');
      if (top) {
        const [x0, y0] = toScreen(top.point);
        const [x1, y1] = toScreen(rot.point);
        g.moveTo(x0, y0).lineTo(x1, y1).stroke({ color: L.accent, width: 1 });
      }
    }
    // Draw insert handles first so vertices sit on top.
    const order = [...this.handles].sort((p, q) => kindOrder(q.kind) - kindOrder(p.kind));
    const activeId = this.drag?.handle?.id;
    // Off-screen handles are skipped, so huge polygons stay cheap to edit when zoomed in.
    const { width: vw, height: vh } = this.engine.viewport.getSize();
    const m = L.size * 2;
    for (const h of order) {
      const sp = toScreen(h.point);
      if (sp[0] < -m || sp[1] < -m || sp[0] > vw + m || sp[1] > vh + m) continue;
      const state = { hover: this.hover?.id === h.id, active: activeId === h.id };
      if (this.options.drawHandle?.(g, h, sp, state)) continue;
      drawBuiltinHandle(g, h, sp, state, L);
    }
  }

  private hitHandle(screen: Point): EditHandle | null {
    const r = this.look.size / 2 + (this.options.hitSlop ?? 4);
    let best: EditHandle | null = null;
    let bestD = Infinity;
    for (const h of this.handles) {
      const [x, y] = this.engine.imageToScreen(h.point);
      const d = Math.hypot(x - screen[0], y - screen[1]);
      // Prefer vertices over insert/resize handles when they overlap.
      const bias = kindOrder(h.kind) * 0.01;
      if (d <= r && d + bias < bestD) {
        best = h;
        bestD = d + bias;
      }
    }
    return best;
  }

  private onDown(e: AnnotixPointerEvent): void {
    if (!this.enabled || !this.target) return;
    if ((e.original as PointerEvent).button !== 0) return;
    const a = this.engine.get(this.target);
    if (!a) return;
    const h = this.hitHandle(e.screen);
    if (h) {
      e.preventNavigation();
      e.stopPropagation();
      if ((e.original as PointerEvent).altKey && this.tryRemove(a, h)) return;
      this.drag = { before: a, start: e.image, handle: h, moved: false };
      this.redraw();
      return;
    }
    // Body drag only when the target is what's on top under the pointer.
    if (this.options.move !== false && this.rule(a)?.translate) {
      if (this.engine.hitTest(e.image)[0]?.id === a.id) {
        e.preventNavigation();
        e.stopPropagation();
        this.drag = { before: a, start: e.image, handle: null, moved: false };
      }
    }
  }

  private onMove(e: AnnotixPointerEvent): void {
    if (!this.enabled) return;
    const d = this.drag;
    if (!d) {
      if (!this.target || (e.original as PointerEvent).buttons) return;
      const h = this.hitHandle(e.screen);
      if (h?.id !== this.hover?.id) {
        this.hover = h;
        this.engine.viewport.mountElement.style.cursor = h?.cursor ?? '';
        this.redraw();
        this.engine.requestRender();
      }
      if (h) e.stopPropagation(); // keep tools' hover logic from overriding the cursor
      return;
    }
    e.preventNavigation();
    e.stopPropagation();
    const rule = this.rule(d.before);
    if (!rule) return;
    const pe = e.original as PointerEvent;
    const snap = (p: Point) =>
      this.options.snap
        ? this.options.snap(p, { annotation: d.before, handle: d.handle ?? undefined })
        : p;
    let shape: Shape;
    if (d.handle) {
      const input: DragInput = {
        handle: d.handle,
        start: d.start,
        current: snap(e.image),
        shift: pe.shiftKey,
        alt: pe.altKey,
        pixel: this.engine.pixelSize,
      };
      shape = rule.drag(d.before.shape, input);
    } else {
      const cur = snap(e.image);
      let dx = cur[0] - d.start[0];
      let dy = cur[1] - d.start[1];
      if (pe.shiftKey) {
        // Axis lock.
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      shape = (rule.translate as NonNullable<EditRule['translate']>)(d.before.shape, dx, dy);
    }
    const prev = this.engine.get(d.before.id) ?? d.before;
    let next: Annotation | null = { ...d.before, shape };
    if (this.options.constrain)
      next = this.options.constrain(
        next,
        prev,
        d.handle ? { action: 'handle', handle: d.handle } : { action: 'move' },
      );
    if (!next) return;
    if (!d.moved) {
      d.moved = true;
      this.emit(d, d.before, 'start');
    }
    this.engine.update(next);
    this.emit(d, next, 'move');
    this.redraw();
  }

  private onUp(e: AnnotixPointerEvent): void {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    e.preventNavigation();
    const after = this.engine.get(d.before.id);
    if (d.moved && after) this.emit(d, after, 'end');
    this.redraw();
    this.engine.requestRender();
  }

  private onDblClick(e: AnnotixPointerEvent): void {
    if (!this.enabled || !this.target) return;
    const a = this.engine.get(this.target);
    const h = this.hitHandle(e.screen);
    if (!a || !h) return;
    e.preventNavigation();
    e.stopPropagation();
    this.tryRemove(a, h);
  }

  private tryRemove(a: Annotation, h: EditHandle): boolean {
    const shape = this.rule(a)?.remove?.(a.shape, h);
    if (!shape) return false;
    let next: Annotation | null = { ...a, shape };
    if (this.options.constrain)
      next = this.options.constrain(next, a, { action: 'remove', handle: h });
    if (!next) return false;
    this.engine.update(next);
    this.options.onChange?.({ before: a, after: next, phase: 'end', action: 'remove', handle: h });
    this.hover = null;
    this.redraw();
    return true;
  }

  private emit(d: Drag, after: Annotation, phase: EditChange['phase']): void {
    this.options.onChange?.({
      before: d.before,
      after,
      phase,
      action: d.handle ? 'handle' : 'move',
      handle: d.handle ?? undefined,
    });
  }
}

/**
 * Drops handles that would sit on top of a more important one (small shapes on screen):
 * vertices win over rotate, rotate over resize corners, corners over edge midpoints.
 */
function declutter(
  handles: EditHandle[],
  toScreen: (p: Point) => Point,
  size: number,
): EditHandle[] {
  const ranked = handles
    .map((h, i) => ({ h, i, s: toScreen(h.point), r: kindOrder(h.kind) * 2 + (isEdge(h) ? 1 : 0) }))
    .sort((a, b) => a.r - b.r || a.i - b.i);
  const kept: typeof ranked = [];
  const min = size * 1.2;
  // Spatial hash of kept handles: O(n) even for polygons with thousands of vertices.
  const grid = new Map<string, Point[]>();
  const cell = (x: number, y: number) => `${Math.floor(x / min)},${Math.floor(y / min)}`;
  const near = (p: Point) => {
    const cx = Math.floor(p[0] / min);
    const cy = Math.floor(p[1] / min);
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++)
        for (const q of grid.get(`${cx + dx},${cy + dy}`) ?? [])
          if (Math.hypot(q[0] - p[0], q[1] - p[1]) < min) return true;
    return false;
  };
  for (const c of ranked) {
    // Vertices are never dropped: they are the shape.
    if (c.h.kind !== 'vertex' && near(c.s)) continue;
    kept.push(c);
    const k = cell(c.s[0], c.s[1]);
    const list = grid.get(k);
    if (list) list.push(c.s);
    else grid.set(k, [c.s]);
  }
  return kept.sort((a, b) => a.i - b.i).map((c) => c.h);
}

const isEdge = (h: EditHandle) => h.kind === 'resize' && /^-?\d,0$|^0,-?\d$/.test(h.id);

function kindOrder(kind: string): number {
  return kind === 'vertex' ? 0 : kind === 'rotate' ? 1 : kind === 'resize' ? 2 : 3;
}

function drawBuiltinHandle(
  g: Graphics,
  h: EditHandle,
  [x, y]: Point,
  state: { hover: boolean; active: boolean },
  L: HandleLook,
): void {
  const s = L.size * (state.hover || state.active ? 1.25 : 1);
  switch (h.kind) {
    case 'vertex':
      g.circle(x, y, s / 2);
      if (h.look !== 'hollow')
        g.fill({ color: state.active ? L.stroke : L.fill, alpha: h.look === 'faded' ? 0.45 : 1 });
      g.stroke({ color: L.stroke, width: 1.5, alpha: h.look ? 0.75 : 1 });
      break;
    case 'insert':
      g.circle(x, y, s / 3)
        .fill({ color: L.fill, alpha: state.hover ? 1 : 0.6 })
        .stroke({
          color: L.stroke,
          width: 1,
          alpha: 0.8,
        });
      break;
    case 'rotate':
      g.circle(x, y, s / 2)
        .fill(L.fill)
        .stroke({ color: L.accent, width: 1.5 });
      break;
    default:
      g.rect(x - s / 2, y - s / 2, s, s)
        .fill(state.active ? L.stroke : L.fill)
        .stroke({ color: L.stroke, width: 1.5 });
  }
}

export function createEditor(engine: Annotix, options?: EditorOptions): Editor {
  return new Editor(engine, options);
}
