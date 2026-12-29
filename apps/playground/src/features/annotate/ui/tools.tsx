import { isShapeType, MaskData } from '@annotix/core';
import type { Annotation, BBoxShape, EllipseShape, MaskRecorder, Point } from '@annotix/core';
import { createEditor, keepInside } from '@annotix/edit';
import type { Annotix, AnnotixPointerEvent } from '@annotix/pixi';
import { useAnnotix } from '@annotix/react';
import { Graphics } from 'pixi.js';
import { useEffect, useRef } from 'react';

import { css } from '#styled-system/css/index.js';

import { classColor, unlocked } from '@/entities/annotation';
import { focusOwnsKey } from '@/shared/lib';
import type { History } from '@/shared/lib';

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
  /** Magic wand color tolerance, 0–100. */
  wandTolerance: number;
}

let nextId = 1;
const newId = () => `user-${Date.now().toString(36)}-${nextId++}`;

/**
 * Example tools built only on Annotix's public API: pointer events in image px,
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
      fn: (event: AnnotixPointerEvent) => void,
    ) => offs.push(engine.on(type, fn));
    const color = classColor(classId);
    const px = () => engine.pixelSize;
    const redraw = () => engine.requestRender();
    const element = engine.viewport.mountElement;
    const { width: iw, height: ih } = engine.viewport.imageSize;
    const clampPt = (point: Point): Point =>
      keepInImage
        ? [Math.min(iw, Math.max(0, point[0])), Math.min(ih, Math.max(0, point[1]))]
        : point;
    // The engine's DOM element, not React state: setting its cursor from the effect is fine.
    // oxlint-disable-next-line react/immutability
    element.style.cursor = tool === 'pan' ? '' : tool === 'select' ? 'default' : 'crosshair';

    if (tool === 'select') offs.push(setupSelect(engine, history, masks, on, keepInImage));
    if (tool === 'bbox' || tool === 'ellipse') {
      let start: Point | undefined;
      let shape: BBoxShape | EllipseShape | undefined;
      const make = (from: Point, to: Point, square: boolean): BBoxShape | EllipseShape => {
        let width = to[0] - from[0];
        let height = to[1] - from[1];
        if (square) {
          const side = Math.max(Math.abs(width), Math.abs(height));
          width = Math.sign(width || 1) * side;
          height = Math.sign(height || 1) * side;
        }
        if (tool === 'bbox')
          return {
            type: 'bbox',
            x: Math.min(from[0], from[0] + width),
            y: Math.min(from[1], from[1] + height),
            width: Math.abs(width),
            height: Math.abs(height),
          };
        return {
          type: 'ellipse',
          cx: from[0] + width / 2,
          cy: from[1] + height / 2,
          rx: Math.abs(width) / 2,
          ry: Math.abs(height) / 2,
        };
      };
      on('pointerdown', (event) => {
        if (event.original.button !== 0) return;
        event.preventNavigation();
        start = clampPt(event.image);
      });
      on('pointermove', (event) => {
        if (!start) return;
        event.preventNavigation();
        shape = make(start, clampPt(event.image), event.original.shiftKey);
        draft.clear();
        if (shape.type === 'bbox') draft.rect(shape.x, shape.y, shape.width, shape.height);
        else draft.ellipse(shape.cx, shape.cy, shape.rx, shape.ry);
        draft.fill({ color, alpha: 0.15 }).stroke({ color, width: 1.5 * px() });
        redraw();
      });
      on('pointerup', () => {
        if (start && shape) {
          const annotation: Annotation = { id: newId(), classId, shape };
          engine.add(annotation);
          history.push({ kind: 'add', annotation });
        }
        start = undefined;
        shape = undefined;
        draft.clear();
        redraw();
      });
      // A second finger (pinch) cancels the drag: drop the draft.
      on('pointercancel', () => {
        start = undefined;
        shape = undefined;
        draft.clear();
        redraw();
      });
    }

    if (tool === 'polygon') {
      const points: number[] = [];
      let hover: Point | undefined;
      const paint = () => {
        draft.clear();
        if (!points.length) return redraw();
        draft
          .poly(hover ? [...points, hover[0], hover[1]] : points, false)
          .stroke({ color, width: 1.5 * px() });
        for (let i = 0; i < points.length; i += 2)
          draft.circle(points[i] ?? 0, points[i + 1] ?? 0, 3.5 * px()).fill(0xffffff);
        redraw();
      };
      const finish = () => {
        if (points.length >= 6) {
          const annotation: Annotation = {
            id: newId(),
            classId,
            shape: { type: 'polygon', rings: [points.slice()] },
          };
          engine.add(annotation);
          history.push({ kind: 'add', annotation });
        }
        points.length = 0;
        paint();
      };
      on('pointerdown', (event) => {
        if (event.original.button !== 0) return;
        event.preventNavigation();
        const [x, y] = clampPt(event.image);
        if (points.length >= 6) {
          const [sx, sy] = engine.imageToScreen([points[0] ?? 0, points[1] ?? 0]);
          if (Math.hypot(sx - event.screen[0], sy - event.screen[1]) < 8) return finish();
        }
        points.push(x, y);
        paint();
      });
      on('pointermove', (event) => {
        hover = clampPt(event.image);
        if (points.length) paint();
      });
      on('dblclick', (event) => {
        event.preventNavigation();
        points.splice(-2, 2); // the dblclick's second click added a duplicate vertex
        finish();
      });
      const onKey = (event: KeyboardEvent) => {
        if (focusOwnsKey(event)) return;
        if (event.key === 'Enter') finish();
        if (event.key === 'Escape') {
          points.length = 0;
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
      let last: Point | undefined;
      // Radius of the last dab: a segment may skip its start cap only if that cap was this size.
      let lastRadius = 0;
      let recorder: MaskRecorder | undefined;
      let mask: MaskData | undefined;
      // A pen's pressure scales the brush (down to 20%); mouse and touch paint at full size.
      const radiusOf = (event: AnnotixPointerEvent) =>
        (brushSize / 2) * px() * (event.pointerType === 'pen' ? Math.max(0.2, event.pressure) : 1);
      const maskOf = (id: string | undefined) => {
        const shape = id ? engine.get(id)?.shape : undefined;
        return shape && isShapeType(shape, 'mask') ? shape.maskId : undefined;
      };
      on('pointerdown', (event) => {
        if (event.original.button !== 0) return;
        event.preventNavigation();
        // Each brush stroke is its own object; Shift+stroke adds to the selected mask.
        // The eraser works on the selected mask, else the one under the cursor.
        const input = event.original;
        const selectedMask = maskOf(engine.getIdsWithState('selected').find((id) => maskOf(id)));
        let maskId = tool === 'eraser' || input.shiftKey ? selectedMask : undefined;
        if (!maskId && tool === 'eraser')
          maskId = maskOf(
            engine.hitTest(event.image, {
              filter: (annotation) => annotation.shape.type === 'mask',
            })[0]?.id,
          );
        if (maskId) {
          mask = masks.get(maskId);
          recorder = mask?.record();
        } else if (tool === 'brush') {
          // A new mask object, selected so Shift+stroke can extend it.
          const data = new MaskData(engine.viewport.imageSize);
          const id = newId();
          masks.set(id, data);
          engine.addMask(id, data, { color, alpha: 0.45 });
          const annotation: Annotation = { id, classId, shape: { type: 'mask', maskId: id } };
          engine.add(annotation);
          engine.setExclusiveState('selected', [id]);
          history.push({ kind: 'add', annotation });
          mask = data;
        }
        if (!mask) return;
        last = event.image;
        lastRadius = radiusOf(event);
        mask.paintCircle(event.image[0], event.image[1], lastRadius, value);
      });
      on('pointermove', (event) => {
        cursor
          .clear()
          .circle(event.screen[0], event.screen[1], brushSize / 2)
          .stroke({ color: 0xffffff, width: 1, alpha: 0.9 });
        redraw();
        if (!last || !mask) return;
        event.preventNavigation();
        const radius = radiusOf(event);
        // Pens and fast mice report several positions per frame; follow all of them.
        for (const point of event.samples()) {
          mask.paintStroke(last[0], last[1], point[0], point[1], radius, value, {
            continued: radius === lastRadius,
          });
          lastRadius = radius;
          last = point;
        }
      });
      const end = () => {
        if (recorder && mask) history.push({ kind: 'mask', mask, patch: recorder.end() });
        recorder = undefined;
        last = undefined;
        mask = undefined;
      };
      on('pointerup', end);
      // Pinching mid-stroke keeps what was painted so far as one undo step.
      on('pointercancel', end);
      const onKey = (event: KeyboardEvent) => {
        if (focusOwnsKey(event)) return;
        // Deselect: nothing for Shift+stroke to extend.
        if (event.key === 'Enter' || event.key === 'Escape')
          engine.setExclusiveState('selected', []);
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
    fn: (event: AnnotixPointerEvent) => void,
  ) => void,
): () => void {
  const graphics = new Graphics();
  engine.layers.screen.addChild(graphics);
  const label = document.createElement('div');
  label.className = measureLabel;
  label.hidden = true;
  engine.viewport.mountElement.appendChild(label);
  let start: Point | undefined;
  let end: Point | undefined;
  let dragging = false;

  const paint = () => {
    graphics.clear();
    if (!start || !end) {
      label.hidden = true;
      engine.requestRender();
      return;
    }
    const [ax, ay] = engine.imageToScreen(start);
    const [bx, by] = engine.imageToScreen(end);
    // Dark halo under a bright line reads on any image.
    graphics.moveTo(ax, ay).lineTo(bx, by).stroke({ color: 0x000000, width: 4, alpha: 0.5 });
    graphics.moveTo(ax, ay).lineTo(bx, by).stroke({ color: 0xffe066, width: 1.5 });
    const ang = Math.atan2(by - ay, bx - ax) + Math.PI / 2;
    const tickX = Math.cos(ang) * 6;
    const tickY = Math.sin(ang) * 6;
    for (const [x, y] of [
      [ax, ay],
      [bx, by],
    ] as const)
      graphics
        .moveTo(x - tickX, y - tickY)
        .lineTo(x + tickX, y + tickY)
        .stroke({ color: 0xffe066, width: 1.5 });
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const length = Math.hypot(dx, dy);
    const deg = (Math.atan2(-dy, dx) * 180) / Math.PI; // counter-clockwise from +x, like a protractor
    label.textContent = `${formatLength(length)} · Δ${formatLength(Math.abs(dx))} × ${formatLength(Math.abs(dy))} · ${deg.toFixed(1)}°`;
    label.hidden = false;
    label.style.transform = `translate(${Math.round(bx + 12)}px, ${Math.round(by + 12)}px)`;
    engine.requestRender();
  };
  const snap = (from: Point, to: Point, enabled: boolean): Point => {
    if (!enabled) return to;
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const step = Math.PI / 12;
    const angle = Math.round(Math.atan2(dy, dx) / step) * step;
    const length = Math.hypot(dx, dy);
    return [from[0] + Math.cos(angle) * length, from[1] + Math.sin(angle) * length];
  };
  on('pointerdown', (event) => {
    if (event.original.button !== 0) return;
    event.preventNavigation();
    start = event.image;
    end = event.image;
    dragging = true;
    paint();
  });
  on('pointermove', (event) => {
    if (!dragging || !start) return;
    event.preventNavigation();
    end = snap(start, event.image, event.original.shiftKey);
    paint();
  });
  on('pointerup', () => {
    dragging = false;
  });
  on('pointercancel', () => {
    dragging = false;
  });
  const offView = engine.on('viewchange', paint);
  const onKey = (event: KeyboardEvent) => {
    if (focusOwnsKey(event)) return;
    if (event.key !== 'Escape') return;
    start = end = undefined;
    paint();
  };
  window.addEventListener('keydown', onKey);
  return () => {
    window.removeEventListener('keydown', onKey);
    offView();
    graphics.destroy();
    label.remove();
  };
}

const formatLength = (px: number) =>
  px >= 10_000 ? `${(px / 1000).toFixed(1)}k px` : `${px.toFixed(px < 100 ? 1 : 0)} px`;

function setupSelect(
  engine: Annotix,
  history: History,
  masks: Map<string, MaskData>,
  on: (
    type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
    fn: (event: AnnotixPointerEvent) => void,
  ) => void,
  keepInImage = false,
): () => void {
  // Handles, body drag and vertex edits come from @annotix/edit; this tool only decides
  // what is selected and turns finished edits into undo entries.
  const editor = createEditor(engine, {
    // Locked labels can be selected but not changed.
    editable: (annotation, state) => !state.locked,
    constrain: keepInImage ? keepInside({ x: 0, y: 0, ...engine.viewport.imageSize }) : undefined,
    onChange: (change) => {
      if (change.phase !== 'end') return;
      const shape = change.after.shape;
      if (isShapeType(shape, 'mask') && shape.offset) {
        // Mask objects are dragged as a display offset; bake it into the pixels on drop.
        const mask = masks.get(shape.maskId);
        const [dx, dy] = shape.offset;
        const rest = { ...change.after, shape: { type: 'mask', maskId: shape.maskId } };
        if (!mask) return;
        const recorder = mask.record();
        mask.translate(dx, dy);
        engine.update(rest);
        history.push({ kind: 'mask', mask, patch: recorder.end() });
        return;
      }
      history.push({ kind: 'change', before: change.before, after: change.after });
    },
  });
  // The editor edits one annotation; with several selected it steps aside.
  const syncEditor = () => {
    const [id, ...more] = engine.getIdsWithState('selected');
    if (id && !more.length) {
      if (editor.targetId !== id) editor.attach(id);
    } else if (editor.targetId) editor.attach(undefined);
  };
  syncEditor();
  const offState = engine.on('statechange', (change) => {
    if (change.flags.includes('selected')) syncEditor();
  });
  const offChange = engine.on('change', syncEditor);

  // Shift+drag on empty space: marquee selection (screen-space rectangle).
  const marquee = new Graphics();
  engine.layers.screen.addChild(marquee);
  let box: { start: Point; end: Point } | undefined;

  let lastHover: string | undefined;
  on('pointermove', (event) => {
    if (box) {
      event.preventNavigation();
      box.end = event.screen;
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
    if (event.original.buttons) return;
    const hit = engine.hitTest(event.image)[0]?.id;
    if (hit !== lastHover) {
      lastHover = hit;
      engine.setExclusiveState('hovered', hit ? [hit] : []);
    }
    engine.viewport.mountElement.style.cursor = hit ? 'move' : 'default';
  });
  on('pointerdown', (event) => {
    const input = event.original;
    if (input.button !== 0) return;
    const hit = engine.hitTest(event.image)[0];
    if (input.shiftKey) {
      event.preventNavigation();
      if (hit) engine.setState(hit.id, { selected: !engine.getState(hit.id).selected });
      else box = { start: event.screen, end: event.screen };
      return;
    }
    engine.setExclusiveState('selected', hit ? [hit.id] : []);
    syncEditor();
    // Select and drag in one gesture. A locked label stays put, and so does the view.
    if (hit && engine.getState(hit.id).locked) event.preventNavigation();
    else if (hit) editor.startMove(event);
  });
  on('pointercancel', () => {
    if (!box) return;
    box = undefined;
    marquee.clear();
    engine.requestRender();
  });
  on('pointerup', () => {
    if (!box) return;
    const [x0, y0] = box.start;
    const [x1, y1] = box.end;
    box = undefined;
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
    const xs = corners.map((point) => point[0]);
    const ys = corners.map((point) => point[1]);
    const rect = {
      x: Math.min(...xs),
      y: Math.min(...ys),
      width: Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys),
    };
    const inside = (point: Point) => {
      const [sx, sy] = engine.imageToScreen(point);
      return sx >= lx && sx <= hx && sy >= ly && sy <= hy;
    };
    const picked = engine.query(rect).filter((annotation) => {
      const b = engine.getBounds(annotation.id);
      if (!b || engine.getState(annotation.id).hidden) return false;
      // Fully enclosed: all four bound corners inside the marquee.
      const bounds: Point[] = [
        [b.x, b.y],
        [b.x + b.width, b.y],
        [b.x + b.width, b.y + b.height],
        [b.x, b.y + b.height],
      ];
      return bounds.every(inside);
    });
    const sel = new Set([
      ...engine.getIdsWithState('selected'),
      ...picked.map((annotation) => annotation.id),
    ]);
    engine.setExclusiveState('selected', [...sel]);
  });
  const onKey = (event: KeyboardEvent) => {
    if (focusOwnsKey(event)) return;
    if (event.key === 'Escape') {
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
    const direction = arrows[event.key];
    if (direction) {
      // One screen px per press (10 with Shift), whatever the zoom.
      event.preventDefault();
      // Masks move in whole pixels, so never less than one.
      const sel = engine.get(editor.targetId ?? '');
      const px = sel?.shape.type === 'mask' ? Math.max(1, engine.pixelSize) : engine.pixelSize;
      const step = px * (event.shiftKey ? 10 : 1);
      editor.nudge(direction[0] * step, direction[1] * step);
      return;
    }
    if (event.key !== 'Delete' && event.key !== 'Backspace') return;
    history.group(() => {
      for (const id of unlocked(engine, engine.getIdsWithState('selected'))) {
        const annotation = engine.get(id);
        if (!annotation) continue;
        engine.remove(id);
        history.push({ kind: 'remove', annotation });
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
