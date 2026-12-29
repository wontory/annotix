import { isShapeType } from '@annotix/core';
import type { MaskData, Point } from '@annotix/core';
import { createEditor, keepInside } from '@annotix/edit';
import type { Annotix, AnnotixPointerEvent } from '@annotix/pixi';
import { Graphics } from 'pixi.js';

import { unlocked } from '@/entities/annotation';
import { focusOwnsKey } from '@/shared/lib';
import type { History } from '@/shared/lib';

/**
 * Select tool: click, Shift+click or Shift+drag to select, then move, resize and edit with the
 * handles. The arrow keys nudge the selection and Delete removes it.
 */
export function setupSelect(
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
    if (id && more.length === 0) {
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
    const selected = new Set([
      ...engine.getIdsWithState('selected'),
      ...picked.map((annotation) => annotation.id),
    ]);
    engine.setExclusiveState('selected', [...selected]);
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
      const target = engine.get(editor.targetId ?? '');
      const px = target?.shape.type === 'mask' ? Math.max(1, engine.pixelSize) : engine.pixelSize;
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
