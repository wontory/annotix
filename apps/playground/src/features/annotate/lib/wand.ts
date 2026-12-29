import { clipShapeToRect, polygonDifference, polygonUnion, shapeToRings } from '@annotix/core';
import type { Annotation, PolygonShape } from '@annotix/core';
import type { Annotix, AnnotixPointerEvent } from '@annotix/pixi';
import { Graphics } from 'pixi.js';

import { context2d } from '@/shared/lib';
import type { History } from '@/shared/lib';

import { wandRegion } from './wand-region';
import type { WandSnap } from './wand-region';
import type { WandReply, WandRequest } from './wand.worker';

export interface WandOptions {
  classId: string;
  color: number;
  /** 0–100: how far a color may be from the clicked one (max channel difference, %). */
  tolerance: () => number;
  keepInImage: boolean;
  newId: () => string;
}

/**
 * Magic wand, built on public API only: the view is captured with `engine.snapshot` (image
 * only, as displayed, filters included), flood-filled from the clicked pixel, and the region is
 * traced with `bitmapToPolygons` and mapped to image px with `screenToImage`, so it works in
 * rotated and flipped views too. Detail follows the zoom: zoom in for finer edges.
 *
 * Fill and tracing run in a worker (the capture is sent once per view), so hovering never
 * holds up a frame; the preview shows the latest answer.
 */
export function setupWand(
  engine: Annotix,
  history: History,
  opt: WandOptions,
  on: (
    type: 'pointerdown' | 'pointermove' | 'pointerup',
    fn: (event: AnnotixPointerEvent) => void,
  ) => void,
): () => void {
  const preview = new Graphics();
  engine.layers.screen.addChild(preview);
  const client = new WandClient();
  /** The capture's generation, or 0 when the view changed since. */
  let gen = 0;
  const capture = () => {
    if (gen) return gen;
    const canvas = engine.snapshot({ annotations: false });
    const ctx = context2d(canvas, { willReadFrequently: true });
    const k = canvas.width / engine.viewport.getSize().width;
    gen = client.setSnap({
      data: ctx.getImageData(0, 0, canvas.width, canvas.height).data,
      width: canvas.width,
      height: canvas.height,
      scale: k,
    });
    return gen;
  };
  // The capture is stale once the view or the image filter changes.
  const offView = engine.on('viewchange', () => {
    gen = 0;
    preview.clear();
  });

  /** Region at a CSS px point as polygons in CSS px, or undefined if the view changed meanwhile. */
  const regionAt = async (sx: number, sy: number): Promise<number[][][] | undefined> => {
    const captured = capture();
    const polys = await client.region(captured, sx, sy, (opt.tolerance() / 100) * 255);
    return captured === gen ? polys : undefined;
  };

  const toImage = (rings: number[][]): number[][] =>
    rings.map((ring) => {
      const out = new Array<number>(ring.length);
      for (let i = 0; i < ring.length; i += 2) {
        const [ix, iy] = engine.screenToImage([ring[i] ?? 0, ring[i + 1] ?? 0]);
        out[i] = ix;
        out[i + 1] = iy;
      }
      return out;
    });

  // One preview request in flight at a time; moves meanwhile only update the next point.
  let pending: [number, number] | undefined;
  let busy = false;
  let alive = true;
  const nextPreview = async () => {
    if (busy || !pending) return;
    const [sx, sy] = pending;
    pending = undefined;
    busy = true;
    const polys = await regionAt(sx, sy);
    busy = false;
    if (!alive) return;
    if (polys) {
      preview.clear();
      for (const poly of polys) for (const ring of poly) preview.poly(ring, true);
      preview.fill({ color: opt.color, alpha: 0.25 }).stroke({ color: 0xffffff, width: 1.5 });
      engine.requestRender();
    }
    void nextPreview();
  };
  on('pointermove', (event) => {
    if (event.original.buttons) return;
    pending = [event.screen[0], event.screen[1]];
    void nextPreview();
  });

  on('pointerdown', (event) => {
    const input = event.original;
    if (input.button !== 0) return;
    event.preventNavigation();
    void regionAt(event.screen[0], event.screen[1]).then((region) => {
      if (alive && region?.length) commit(region.map(toImage), input);
    });
  });

  const commit = (polys: number[][][], event: AnnotixPointerEvent['original']) => {
    // Shift adds to the selected polygon, Alt cuts it away; otherwise a new label.
    const [selId] = engine.getIdsWithState('selected');
    const sel = selId ? engine.get(selId) : undefined;
    const target =
      sel && (event.shiftKey || event.altKey) && !engine.getState(sel.id).locked
        ? shapeToRings(sel.shape)
        : undefined;
    let parts: number[][][] = polys;
    if (target && sel) {
      parts = event.altKey ? polygonDifference(target, ...polys) : polygonUnion(target, ...polys);
    }
    const shapes = parts.flatMap((rings) => {
      const shape: PolygonShape = { type: 'polygon', rings };
      if (!opt.keepInImage) return [shape];
      return clipShapeToRect(shape, { x: 0, y: 0, ...engine.viewport.imageSize });
    });
    const made: Annotation[] = shapes.map((shape, i) => ({
      id: i === 0 && sel && target ? sel.id : opt.newId(),
      classId: sel && target ? sel.classId : opt.classId,
      zIndex: sel && target ? sel.zIndex : undefined,
      shape,
    }));
    history.group(() => {
      if (sel && target) {
        engine.remove(sel.id);
        history.push({ kind: 'remove', annotation: sel });
      }
      engine.add(made);
      for (const annotation of made) history.push({ kind: 'add', annotation });
    });
    engine.setExclusiveState(
      'selected',
      made.map((annotation) => annotation.id),
    );
    preview.clear();
    engine.requestRender();
  };

  return () => {
    alive = false;
    offView();
    client.destroy();
    preview.destroy();
  };
}

/** Talks to the wand worker; computes in place where workers are unavailable. */
class WandClient {
  private worker: Worker | undefined;
  private local: WandSnap | undefined;
  private gen = 0;
  private nextId = 0;
  private waiting = new Map<number, (polys: number[][][] | undefined) => void>();

  constructor() {
    try {
      this.worker = new Worker(new URL('./wand.worker.ts', import.meta.url), { type: 'module' });
      this.worker.addEventListener('message', (event: MessageEvent<WandReply>) => {
        this.waiting.get(event.data.id)?.(event.data.polys);
        this.waiting.delete(event.data.id);
      });
    } catch {
      this.worker = undefined;
    }
  }

  /** Hands over a capture (its pixels move to the worker). Returns its generation. */
  setSnap(snap: WandSnap): number {
    const gen = ++this.gen;
    if (!this.worker) this.local = snap;
    else {
      const request: WandRequest = { type: 'snap', gen, ...snap };
      this.worker.postMessage(request, [snap.data.buffer]);
    }
    return gen;
  }

  region(gen: number, x: number, y: number, tolerance: number): Promise<number[][][] | undefined> {
    if (!this.worker)
      return Promise.resolve(
        this.local && gen === this.gen ? wandRegion(this.local, x, y, tolerance) : undefined,
      );
    const id = ++this.nextId;
    const request: WandRequest = { type: 'region', id, gen, x, y, tol: tolerance };
    this.worker.postMessage(request, []);
    return new Promise((resolve) => this.waiting.set(id, resolve));
  }

  destroy(): void {
    this.worker?.terminate();
    for (const resolve of this.waiting.values()) resolve(undefined);
    this.waiting.clear();
  }
}
