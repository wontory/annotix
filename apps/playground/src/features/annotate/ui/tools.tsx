import {
  type Annotation,
  type BBoxShape,
  type EllipseShape,
  MaskData,
  type MaskRecorder,
  type Point,
} from '@annotix/core';
import { createEditor, keepInside } from '@annotix/edit';
import type { Annotix, AnnotixPointerEvent } from '@annotix/pixi';
import { useAnnotix } from '@annotix/react';
import { Graphics } from 'pixi.js';
import { useEffect, useRef } from 'react';
import { css, cx } from '#styled-system/css/index.js';

import { classColor, unlocked } from '@/entities/annotation';
import { focusOwnsKey, type History } from '@/shared/lib';
import { setupWand } from '../lib/wand';

/** Distance readout next to the ruler, in screen px. */
const measureLabel = css({
  position: 'absolute',
  left: '0',
  top: '0',
  zIndex: '5',
  pointerEvents: 'none',
  paddingInline: 'padding.control',
  paddingBlock: 'padding.compact',
  rounded: 'control',
  bg: 'bg.inverse.default',
  color: 'fg.onEmphasis.default',
  textStyle: 'code',
  fontVariantNumeric: 'tabular-nums',
  whiteSpace: 'nowrap',
  boxShadow: 'overlay',
});

export type ToolId =
  | 'pan'
  | 'select'
  | 'bbox'
  | 'ellipse'
  | 'polygon'
  | 'brush'
  | 'eraser'
  | 'measure'
  | 'wand';

export interface ToolProps {
  tool: ToolId;
  classId: string;
  brushSize: number;
  history: History;
  masks: Map<string, MaskData>;
  /** Clamp drawing and editing to the image. */
  keepInImage: boolean;
  /** Magic wand colour tolerance, 0–100. */
  wandTolerance: number;
}

let nextId = 1;
const newId = () => `user-${Date.now().toString(36)}-${nextId++}`;

/**
 * Example tools built only on annotix's public API: pointer events in image px,
 * hitTest, the overlay layer for drafts, and MaskData painting.
 */
export function Tools({
  tool,
  classId,
  brushSize,
  history,
  masks,
  keepInImage,
  wandTolerance,
}: ToolProps) {
  const engine = useAnnotix();
  // Read at click time, so moving the slider doesn't rebuild the tool.
  const tolerance = useRef(wandTolerance);
  useEffect(() => {
    tolerance.current = wandTolerance;
  }, [wandTolerance]);

  useEffect(() => {
    const draft = new Graphics();
    engine.layers.overlay.addChild(draft);
    const cursor = new Graphics();
    engine.layers.screen.addChild(cursor);
    const offs: (() => void)[] = [];
    const on = <
      K extends 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel' | 'dblclick',
    >(
      type: K,
      fn: (e: AnnotixPointerEvent) => void,
    ) => offs.push(engine.on(type, fn));
    const color = classColor(classId);
    const px = () => engine.pixelSize;
    const redraw = () => engine.requestRender();
    const el = engine.viewport.mountElement;
    const { width: iw, height: ih } = engine.viewport.imageSize;
    const clampPt = (p: Point): Point =>
      keepInImage ? [Math.min(iw, Math.max(0, p[0])), Math.min(ih, Math.max(0, p[1]))] : p;
    // The engine's DOM element, not React state: setting its cursor from the effect is fine.
    // oxlint-disable-next-line react/immutability
    el.style.cursor = tool === 'pan' ? '' : tool === 'select' ? 'default' : 'crosshair';

    if (tool === 'select') offs.push(setupSelect(engine, history, masks, on, keepInImage));
    if (tool === 'bbox' || tool === 'ellipse') {
      let start: Point | null = null;
      let shape: BBoxShape | EllipseShape | null = null;
      const make = (a: Point, b: Point, square: boolean): BBoxShape | EllipseShape => {
        let w = b[0] - a[0];
        let h = b[1] - a[1];
        if (square) {
          const s = Math.max(Math.abs(w), Math.abs(h));
          w = Math.sign(w || 1) * s;
          h = Math.sign(h || 1) * s;
        }
        if (tool === 'bbox')
          return {
            type: 'bbox',
            x: Math.min(a[0], a[0] + w),
            y: Math.min(a[1], a[1] + h),
            width: Math.abs(w),
            height: Math.abs(h),
          };
        return {
          type: 'ellipse',
          cx: a[0] + w / 2,
          cy: a[1] + h / 2,
          rx: Math.abs(w) / 2,
          ry: Math.abs(h) / 2,
        };
      };
      on('pointerdown', (e) => {
        if ((e.original as PointerEvent).button !== 0) return;
        e.preventNavigation();
        start = clampPt(e.image);
      });
      on('pointermove', (e) => {
        if (!start) return;
        e.preventNavigation();
        shape = make(start, clampPt(e.image), (e.original as PointerEvent).shiftKey);
        draft.clear();
        if (shape.type === 'bbox') draft.rect(shape.x, shape.y, shape.width, shape.height);
        else draft.ellipse(shape.cx, shape.cy, shape.rx, shape.ry);
        draft.fill({ color, alpha: 0.15 }).stroke({ color, width: 1.5 * px() });
        redraw();
      });
      on('pointerup', () => {
        if (start && shape) {
          const a: Annotation = { id: newId(), classId, shape };
          engine.add(a);
          history.push({ kind: 'add', a });
        }
        start = null;
        shape = null;
        draft.clear();
        redraw();
      });
      // A second finger (pinch) cancels the drag: drop the draft.
      on('pointercancel', () => {
        start = null;
        shape = null;
        draft.clear();
        redraw();
      });
    }

    if (tool === 'polygon') {
      const pts: number[] = [];
      let hover: Point | null = null;
      const paint = () => {
        draft.clear();
        if (!pts.length) return redraw();
        draft
          .poly(hover ? [...pts, hover[0], hover[1]] : pts, false)
          .stroke({ color, width: 1.5 * px() });
        for (let i = 0; i < pts.length; i += 2)
          draft.circle(pts[i] as number, pts[i + 1] as number, 3.5 * px()).fill(0xffffff);
        redraw();
      };
      const finish = () => {
        if (pts.length >= 6) {
          const a: Annotation = {
            id: newId(),
            classId,
            shape: { type: 'polygon', rings: [pts.slice()] },
          };
          engine.add(a);
          history.push({ kind: 'add', a });
        }
        pts.length = 0;
        paint();
      };
      on('pointerdown', (e) => {
        if ((e.original as PointerEvent).button !== 0) return;
        e.preventNavigation();
        const [x, y] = clampPt(e.image);
        if (pts.length >= 6) {
          const [sx, sy] = engine.imageToScreen([pts[0] as number, pts[1] as number]);
          if (Math.hypot(sx - e.screen[0], sy - e.screen[1]) < 8) return finish();
        }
        pts.push(x, y);
        paint();
      });
      on('pointermove', (e) => {
        hover = clampPt(e.image);
        if (pts.length) paint();
      });
      on('dblclick', (e) => {
        e.preventNavigation();
        pts.splice(-2, 2); // the dblclick's second click added a duplicate vertex
        finish();
      });
      const onKey = (e: KeyboardEvent) => {
        if (focusOwnsKey(e)) return;
        if (e.key === 'Enter') finish();
        if (e.key === 'Escape') {
          pts.length = 0;
          paint();
        }
      };
      window.addEventListener('keydown', onKey);
      offs.push(() => window.removeEventListener('keydown', onKey));
    }

    if (tool === 'measure') offs.push(setupMeasure(engine, on));
    if (tool === 'wand')
      offs.push(
        setupWand(
          engine,
          history,
          { classId, color, tolerance: () => tolerance.current, keepInImage, newId },
          on,
        ),
      );

    if (tool === 'brush' || tool === 'eraser') {
      const value = tool === 'brush' ? 255 : 0;
      let last: Point | null = null;
      // Radius of the last dab: a segment may skip its start cap only if that cap was this size.
      let lastRadius = 0;
      let rec: MaskRecorder | null = null;
      let mask: MaskData | null = null;
      // A pen's pressure scales the brush (down to 20%); mouse and touch paint at full size.
      const radiusOf = (e: AnnotixPointerEvent) =>
        (brushSize / 2) * px() * (e.pointerType === 'pen' ? Math.max(0.2, e.pressure) : 1);
      const maskOf = (id: string | undefined) => {
        const sh = id ? engine.get(id)?.shape : undefined;
        return sh?.type === 'mask' ? (sh.maskId as string) : undefined;
      };
      on('pointerdown', (e) => {
        if ((e.original as PointerEvent).button !== 0) return;
        e.preventNavigation();
        // Each brush stroke is its own object; Shift+stroke adds to the selected mask.
        // The eraser works on the selected mask, else the one under the cursor.
        const ev = e.original as PointerEvent;
        const selectedMask = maskOf(engine.getIdsWithState('selected').find((id) => maskOf(id)));
        let maskId = tool === 'eraser' || ev.shiftKey ? selectedMask : undefined;
        if (!maskId && tool === 'eraser')
          maskId = maskOf(
            engine.hitTest(e.image, { filter: (a) => a.shape.type === 'mask' })[0]?.id,
          );
        if (maskId) {
          mask = masks.get(maskId) ?? null;
          rec = mask?.record() ?? null;
        } else if (tool === 'brush') {
          // A new mask object, selected so Shift+stroke can extend it.
          const m = new MaskData(engine.viewport.imageSize);
          const id = newId();
          masks.set(id, m);
          engine.addMask(id, m, { color, alpha: 0.45 });
          const a: Annotation = { id, classId, shape: { type: 'mask', maskId: id } };
          engine.add(a);
          engine.setExclusiveState('selected', [id]);
          history.push({ kind: 'add', a });
          mask = m;
        }
        if (!mask) return;
        last = e.image;
        lastRadius = radiusOf(e);
        mask.paintCircle(e.image[0], e.image[1], lastRadius, value);
      });
      on('pointermove', (e) => {
        cursor
          .clear()
          .circle(e.screen[0], e.screen[1], brushSize / 2)
          .stroke({ color: 0xffffff, width: 1, alpha: 0.9 });
        redraw();
        if (!last || !mask) return;
        e.preventNavigation();
        const r = radiusOf(e);
        // Pens and fast mice report several positions per frame; follow all of them.
        for (const p of e.samples()) {
          mask.paintStroke(last[0], last[1], p[0], p[1], r, value, {
            continued: r === lastRadius,
          });
          lastRadius = r;
          last = p;
        }
      });
      const end = () => {
        if (rec && mask) history.push({ kind: 'mask', mask, patch: rec.end() });
        rec = null;
        last = null;
        mask = null;
      };
      on('pointerup', end);
      // Pinching mid-stroke keeps what was painted so far as one undo step.
      on('pointercancel', end);
      const onKey = (e: KeyboardEvent) => {
        if (focusOwnsKey(e)) return;
        // Deselect: nothing for Shift+stroke to extend.
        if (e.key === 'Enter' || e.key === 'Escape') engine.setExclusiveState('selected', []);
      };
      window.addEventListener('keydown', onKey);
      offs.push(() => window.removeEventListener('keydown', onKey));
    }

    return () => {
      for (const off of offs) off();
      draft.destroy();
      cursor.destroy();
      redraw();
    };
  }, [engine, tool, classId, brushSize, history, masks, keepInImage]);

  return null;
}

/**
 * Ruler: drag to measure distance in image px (Shift snaps to 15°). The line is drawn in
 * screen space so it stays crisp at any zoom; the result stays until Esc or the next drag.
 */
function setupMeasure(
  engine: Annotix,
  on: (
    type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
    fn: (e: AnnotixPointerEvent) => void,
  ) => void,
): () => void {
  const g = new Graphics();
  engine.layers.screen.addChild(g);
  const label = document.createElement('div');
  label.className = cx('measure-label', measureLabel);
  label.hidden = true;
  engine.viewport.mountElement.appendChild(label);
  let a: Point | null = null;
  let b: Point | null = null;
  let dragging = false;

  const paint = () => {
    g.clear();
    if (!a || !b) {
      label.hidden = true;
      engine.requestRender();
      return;
    }
    const [ax, ay] = engine.imageToScreen(a);
    const [bx, by] = engine.imageToScreen(b);
    // Dark halo under a bright line reads on any image.
    g.moveTo(ax, ay).lineTo(bx, by).stroke({ color: 0x000000, width: 4, alpha: 0.5 });
    g.moveTo(ax, ay).lineTo(bx, by).stroke({ color: 0xffe066, width: 1.5 });
    const ang = Math.atan2(by - ay, bx - ax) + Math.PI / 2;
    const tx = Math.cos(ang) * 6;
    const ty = Math.sin(ang) * 6;
    for (const [x, y] of [
      [ax, ay],
      [bx, by],
    ] as const)
      g.moveTo(x - tx, y - ty)
        .lineTo(x + tx, y + ty)
        .stroke({ color: 0xffe066, width: 1.5 });
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    const deg = (Math.atan2(-dy, dx) * 180) / Math.PI; // counter-clockwise from +x, like a protractor
    label.textContent = `${fmtLen(len)} · Δ${fmtLen(Math.abs(dx))} × ${fmtLen(Math.abs(dy))} · ${deg.toFixed(1)}°`;
    label.hidden = false;
    label.style.transform = `translate(${Math.round(bx + 12)}px, ${Math.round(by + 12)}px)`;
    engine.requestRender();
  };
  const snap = (from: Point, to: Point, enabled: boolean): Point => {
    if (!enabled) return to;
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const step = Math.PI / 12;
    const t = Math.round(Math.atan2(dy, dx) / step) * step;
    const r = Math.hypot(dx, dy);
    return [from[0] + Math.cos(t) * r, from[1] + Math.sin(t) * r];
  };
  on('pointerdown', (e) => {
    if ((e.original as PointerEvent).button !== 0) return;
    e.preventNavigation();
    a = e.image;
    b = e.image;
    dragging = true;
    paint();
  });
  on('pointermove', (e) => {
    if (!dragging || !a) return;
    e.preventNavigation();
    b = snap(a, e.image, (e.original as PointerEvent).shiftKey);
    paint();
  });
  on('pointerup', () => {
    dragging = false;
  });
  on('pointercancel', () => {
    dragging = false;
  });
  const offView = engine.on('viewchange', paint);
  const onKey = (e: KeyboardEvent) => {
    if (focusOwnsKey(e)) return;
    if (e.key !== 'Escape') return;
    a = b = null;
    paint();
  };
  window.addEventListener('keydown', onKey);
  return () => {
    window.removeEventListener('keydown', onKey);
    offView();
    g.destroy();
    label.remove();
  };
}

const fmtLen = (px: number) =>
  px >= 10_000 ? `${(px / 1000).toFixed(1)}k px` : `${px.toFixed(px < 100 ? 1 : 0)} px`;

function setupSelect(
  engine: Annotix,
  history: History,
  masks: Map<string, MaskData>,
  on: (
    type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
    fn: (e: AnnotixPointerEvent) => void,
  ) => void,
  keepInImage = false,
): () => void {
  // Handles, body drag and vertex edits come from @annotix/edit; this tool only decides
  // what is selected and turns finished edits into undo entries.
  const editor = createEditor(engine, {
    // Locked labels can be selected but not changed.
    editable: (_a, s) => !s.locked,
    constrain: keepInImage ? keepInside({ x: 0, y: 0, ...engine.viewport.imageSize }) : undefined,
    onChange: (c) => {
      if (c.phase !== 'end') return;
      const s = c.after.shape;
      if (s.type === 'mask' && s.offset) {
        // Mask objects are dragged as a display offset; bake it into the pixels on drop.
        const mask = masks.get(s.maskId as string);
        const [dx, dy] = s.offset as [number, number];
        const rest = { ...c.after, shape: { type: 'mask', maskId: s.maskId } };
        if (!mask) return;
        const rec = mask.record();
        mask.translate(dx, dy);
        engine.update(rest);
        history.push({ kind: 'mask', mask, patch: rec.end() });
        return;
      }
      history.push({ kind: 'change', before: c.before, after: c.after });
    },
  });
  // The editor edits one annotation; with several selected it steps aside.
  const syncEditor = () => {
    const sel = engine.getIdsWithState('selected');
    if (sel.length === 1) {
      if (editor.targetId !== sel[0]) editor.attach(sel[0] as string);
    } else if (editor.targetId) editor.attach(null);
  };
  syncEditor();
  const offState = engine.on('statechange', (c) => {
    if (c.flags.includes('selected')) syncEditor();
  });
  const offChange = engine.on('change', syncEditor);

  // Shift+drag on empty space: marquee selection (screen-space rectangle).
  const marquee = new Graphics();
  engine.layers.screen.addChild(marquee);
  let box: { start: Point; end: Point } | null = null;

  let lastHover: string | null = null;
  on('pointermove', (e) => {
    if (box) {
      e.preventNavigation();
      box.end = e.screen;
      const [x0, y0] = box.start;
      const [x1, y1] = box.end;
      marquee
        .clear()
        .rect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0))
        .fill({ color: 0x4c8dff, alpha: 0.12 })
        .stroke({ color: 0x4c8dff, width: 1 });
      engine.requestRender();
      return;
    }
    if ((e.original as PointerEvent).buttons) return;
    const hit = engine.hitTest(e.image)[0]?.id ?? null;
    if (hit !== lastHover) {
      lastHover = hit;
      engine.setExclusiveState('hovered', hit ? [hit] : []);
    }
    engine.viewport.mountElement.style.cursor = hit ? 'move' : 'default';
  });
  on('pointerdown', (e) => {
    const pe = e.original as PointerEvent;
    if (pe.button !== 0) return;
    const hit = engine.hitTest(e.image)[0];
    if (pe.shiftKey) {
      e.preventNavigation();
      if (hit) engine.setState(hit.id, { selected: !engine.getState(hit.id).selected });
      else box = { start: e.screen, end: e.screen };
      return;
    }
    engine.setExclusiveState('selected', hit ? [hit.id] : []);
    syncEditor();
    // Select and drag in one gesture. A locked label stays put, and so does the view.
    if (hit && engine.getState(hit.id).locked) e.preventNavigation();
    else if (hit) editor.startMove(e);
  });
  on('pointercancel', () => {
    if (!box) return;
    box = null;
    marquee.clear();
    engine.requestRender();
  });
  on('pointerup', () => {
    if (!box) return;
    const [x0, y0] = box.start;
    const [x1, y1] = box.end;
    box = null;
    marquee.clear();
    engine.requestRender();
    const lx = Math.min(x0, x1);
    const hx = Math.max(x0, x1);
    const ly = Math.min(y0, y1);
    const hy = Math.max(y0, y1);
    if (hx - lx < 3 && hy - ly < 3) return;
    // Image-space bounding box of the (possibly rotated) screen rectangle, then exact test on screen.
    const corners = [
      engine.screenToImage([lx, ly]),
      engine.screenToImage([hx, ly]),
      engine.screenToImage([hx, hy]),
      engine.screenToImage([lx, hy]),
    ];
    const xs = corners.map((c) => c[0]);
    const ys = corners.map((c) => c[1]);
    const rect = {
      x: Math.min(...xs),
      y: Math.min(...ys),
      width: Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys),
    };
    const inside = (p: Point) => {
      const [sx, sy] = engine.imageToScreen(p);
      return sx >= lx && sx <= hx && sy >= ly && sy <= hy;
    };
    const picked = engine.query(rect).filter((a) => {
      const b = engine.getBounds(a.id);
      if (!b || engine.getState(a.id).hidden) return false;
      // Fully enclosed: all four bound corners inside the marquee.
      return [
        [b.x, b.y],
        [b.x + b.width, b.y],
        [b.x + b.width, b.y + b.height],
        [b.x, b.y + b.height],
      ].every((p) => inside(p as unknown as Point));
    });
    const sel = new Set([...engine.getIdsWithState('selected'), ...picked.map((a) => a.id)]);
    engine.setExclusiveState('selected', [...sel]);
  });
  const onKey = (e: KeyboardEvent) => {
    if (focusOwnsKey(e)) return;
    if (e.key === 'Escape') {
      if (editor.isDragging) editor.cancel();
      else engine.setExclusiveState('selected', []);
      return;
    }
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const dir = arrows[e.key];
    if (dir) {
      // One screen px per press (10 with Shift), whatever the zoom.
      e.preventDefault();
      // Masks move in whole pixels, so never less than one.
      const sel = engine.get(editor.targetId ?? '');
      const px = sel?.shape.type === 'mask' ? Math.max(1, engine.pixelSize) : engine.pixelSize;
      const step = px * (e.shiftKey ? 10 : 1);
      editor.nudge(dir[0] * step, dir[1] * step);
      return;
    }
    if (e.key !== 'Delete' && e.key !== 'Backspace') return;
    history.group(() => {
      for (const id of unlocked(engine, engine.getIdsWithState('selected'))) {
        const a = engine.get(id);
        if (!a) continue;
        engine.remove(id);
        history.push({ kind: 'remove', a });
      }
    });
  };
  window.addEventListener('keydown', onKey);
  return () => {
    window.removeEventListener('keydown', onKey);
    offState();
    offChange();
    marquee.destroy();
    editor.destroy();
    engine.setExclusiveState('hovered', []);
  };
}
