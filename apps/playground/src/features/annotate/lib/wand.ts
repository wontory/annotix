import {
  type Annotation,
  clipShapeToRect,
  type PolygonShape,
  polygonDifference,
  polygonUnion,
  shapeToRings,
} from '@annotix/core';
import type { Annotix, AnnotixPointerEvent } from '@annotix/pixi';
import { Graphics } from 'pixi.js';
import type { History } from '@/shared/lib';
import { type WandSnap, wandRegion } from './wand-region';
import type { WandReply, WandRequest } from './wand.worker';

export interface WandOptions {
  classId: string;
  color: number;
  /** 0–100: how far a colour may be from the clicked one (max channel difference, %). */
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
    fn: (e: AnnotixPointerEvent) => void,
  ) => void,
): () => void {
  const preview = new Graphics();
  engine.layers.screen.addChild(preview);
  const client = new WandClient();
  /** The capture's generation, or 0 when the view changed since. */
  let gen = 0;
  const capture = () => {
    if (gen) return gen;
    const c = engine.snapshot({ annotations: false });
    const ctx = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
    const k = c.width / engine.viewport.getSize().width;
    gen = client.setSnap({
      data: ctx.getImageData(0, 0, c.width, c.height).data,
      w: c.width,
      h: c.height,
      k,
    });
    return gen;
  };
  // The capture is stale once the view or the image filter changes.
  const offView = engine.on('viewchange', () => {
    gen = 0;
    preview.clear();
  });

  /** Region at a CSS px point as polygons in CSS px, or null if the view changed meanwhile. */
  const regionAt = async (sx: number, sy: number): Promise<number[][][] | null> => {
    const g = capture();
    const polys = await client.region(g, sx, sy, (opt.tolerance() / 100) * 255);
    return g === gen ? polys : null;
  };

  const toImage = (rings: number[][]): number[][] =>
    rings.map((r) => {
      const out = new Array<number>(r.length);
      for (let i = 0; i < r.length; i += 2) {
        const [ix, iy] = engine.screenToImage([r[i] as number, r[i + 1] as number]);
        out[i] = ix;
        out[i + 1] = iy;
      }
      return out;
    });

  // One preview request in flight at a time; moves meanwhile only update the next point.
  let pending: [number, number] | null = null;
  let busy = false;
  let alive = true;
  const nextPreview = async () => {
    if (busy || !pending) return;
    const [sx, sy] = pending;
    pending = null;
    busy = true;
    const polys = await regionAt(sx, sy);
    busy = false;
    if (!alive) return;
    if (polys) {
      preview.clear();
      for (const poly of polys) for (const r of poly) preview.poly(r, true);
      preview.fill({ color: opt.color, alpha: 0.25 }).stroke({ color: 0xffffff, width: 1.5 });
      engine.requestRender();
    }
    void nextPreview();
  };
  on('pointermove', (e) => {
    if ((e.original as PointerEvent).buttons) return;
    pending = [e.screen[0], e.screen[1]];
    void nextPreview();
  });

  on('pointerdown', (e) => {
    const pe = e.original as PointerEvent;
    if (pe.button !== 0) return;
    e.preventNavigation();
    void regionAt(e.screen[0], e.screen[1]).then((region) => {
      if (alive && region?.length) commit(region.map(toImage), pe);
    });
  });

  const commit = (polys: number[][][], pe: PointerEvent) => {
    // Shift adds to the selected polygon, Alt cuts it away; otherwise a new label.
    const [selId] = engine.getIdsWithState('selected');
    const sel = selId ? engine.get(selId) : undefined;
    const target =
      sel && (pe.shiftKey || pe.altKey) && !engine.getState(sel.id).locked
        ? shapeToRings(sel.shape)
        : null;
    let parts: number[][][] = polys;
    if (target && sel) {
      parts = pe.altKey ? polygonDifference(target, ...polys) : polygonUnion(target, ...polys);
    }
    const shapes = parts.flatMap((rings) => {
      const s: PolygonShape = { type: 'polygon', rings };
      if (!opt.keepInImage) return [s];
      return clipShapeToRect(s, { x: 0, y: 0, ...engine.viewport.imageSize });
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
        history.push({ kind: 'remove', a: sel });
      }
      engine.add(made);
      for (const a of made) history.push({ kind: 'add', a });
    });
    engine.setExclusiveState(
      'selected',
      made.map((a) => a.id),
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
  private worker: Worker | null = null;
  private local: WandSnap | null = null;
  private gen = 0;
  private nextId = 0;
  private waiting = new Map<number, (polys: number[][][] | null) => void>();

  constructor() {
    try {
      this.worker = new Worker(new URL('./wand.worker.ts', import.meta.url), { type: 'module' });
      this.worker.addEventListener('message', (e: MessageEvent<WandReply>) => {
        this.waiting.get(e.data.id)?.(e.data.polys);
        this.waiting.delete(e.data.id);
      });
    } catch {
      this.worker = null;
    }
  }

  /** Hands over a capture (its pixels move to the worker). Returns its generation. */
  setSnap(s: WandSnap): number {
    const gen = ++this.gen;
    if (!this.worker) this.local = s;
    else {
      const m: WandRequest = { type: 'snap', gen, ...s };
      this.worker.postMessage(m, [s.data.buffer]);
    }
    return gen;
  }

  region(gen: number, x: number, y: number, tol: number): Promise<number[][][] | null> {
    if (!this.worker)
      return Promise.resolve(
        this.local && gen === this.gen ? wandRegion(this.local, x, y, tol) : null,
      );
    const id = ++this.nextId;
    const m: WandRequest = { type: 'region', id, gen, x, y, tol };
    this.worker.postMessage(m, []);
    return new Promise((resolve) => this.waiting.set(id, resolve));
  }

  destroy(): void {
    this.worker?.terminate();
    for (const resolve of this.waiting.values()) resolve(null);
    this.waiting.clear();
  }
}
