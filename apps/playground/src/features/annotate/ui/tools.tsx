import { isShapeType, MaskData } from '@annotix/core';
import type { Annotation, BBoxShape, EllipseShape, MaskRecorder, Point } from '@annotix/core';
import type { AnnotixPointerEvent } from '@annotix/pixi';
import { useAnnotix } from '@annotix/react';
import { Graphics } from 'pixi.js';
import { useEffect, useRef } from 'react';

import { classColor } from '@/entities/annotation';
import { focusOwnsKey } from '@/shared/lib';
import type { History } from '@/shared/lib';

import { setupMeasure } from '../lib/measure';
import { setupSelect } from '../lib/select';
import { setupWand } from '../lib/wand';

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

export interface ToolsProps {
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
 * hitTest, the overlay layer for drafts and MaskData painting.
 */
export function Tools({
  tool,
  classId,
  brushSize,
  history,
  masks,
  keepInImage,
  wandTolerance,
}: ToolsProps) {
  const engine = useAnnotix();
  // Read at click time, so moving the slider does not rebuild the tool.
  const tolerance = useRef(wandTolerance);
  useEffect(() => {
    tolerance.current = wandTolerance;
  }, [wandTolerance]);

  useEffect(() => {
    const draft = new Graphics();
    engine.layers.overlay.addChild(draft);
    const cursor = new Graphics();
    engine.layers.screen.addChild(cursor);
    const cleanups: (() => void)[] = [];
    const on = <
      K extends 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel' | 'dblclick',
    >(
      type: K,
      fn: (event: AnnotixPointerEvent) => void,
    ) => cleanups.push(engine.on(type, fn));
    const color = classColor(classId);
    const px = () => engine.pixelSize;
    const redraw = () => engine.requestRender();
    const element = engine.viewport.mountElement;
    const { width: imageWidth, height: imageHeight } = engine.viewport.imageSize;
    const clampPoint = (point: Point): Point =>
      keepInImage
        ? [
            Math.min(imageWidth, Math.max(0, point[0])),
            Math.min(imageHeight, Math.max(0, point[1])),
          ]
        : point;
    // oxlint-disable-next-line react/immutability -- the engine's DOM element, not React state
    element.style.cursor = tool === 'pan' ? '' : tool === 'select' ? 'default' : 'crosshair';

    if (tool === 'select') cleanups.push(setupSelect(engine, history, masks, on, keepInImage));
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
        start = clampPoint(event.image);
      });
      on('pointermove', (event) => {
        if (!start) return;
        event.preventNavigation();
        shape = make(start, clampPoint(event.image), event.original.shiftKey);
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
        if (points.length === 0) return redraw();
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
        const [x, y] = clampPoint(event.image);
        if (points.length >= 6) {
          const [sx, sy] = engine.imageToScreen([points[0] ?? 0, points[1] ?? 0]);
          if (Math.hypot(sx - event.screen[0], sy - event.screen[1]) < 8) return finish();
        }
        points.push(x, y);
        paint();
      });
      on('pointermove', (event) => {
        hover = clampPoint(event.image);
        if (points.length > 0) paint();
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
      cleanups.push(() => window.removeEventListener('keydown', onKey));
    }

    if (tool === 'measure') cleanups.push(setupMeasure(engine, on));
    if (tool === 'wand')
      cleanups.push(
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
      cleanups.push(() => window.removeEventListener('keydown', onKey));
    }

    return () => {
      for (const off of cleanups) off();
      draft.destroy();
      cursor.destroy();
      redraw();
    };
  }, [engine, tool, classId, brushSize, history, masks, keepInImage]);

  return null;
}
