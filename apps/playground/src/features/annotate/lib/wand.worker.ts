import { type WandSnap, wandRegion } from './wand-region';

/** Messages to the wand worker. */
export type WandRequest =
  | ({ type: 'snap'; gen: number } & WandSnap)
  | { type: 'region'; id: number; gen: number; x: number; y: number; tol: number };

/** Its replies: polygons, or null when the capture asked about is gone. */
export interface WandReply {
  id: number;
  polys: number[][][] | null;
}

const scope = self as unknown as {
  addEventListener(type: 'message', fn: (e: MessageEvent<WandRequest>) => void): void;
  postMessage(m: WandReply, transfer: Transferable[]): void;
};

let snap: (WandSnap & { gen: number }) | null = null;

scope.addEventListener('message', (e) => {
  const m = e.data;
  if (m.type === 'snap') {
    snap = m;
    return;
  }
  const polys = snap && snap.gen === m.gen ? wandRegion(snap, m.x, m.y, m.tol) : null;
  scope.postMessage({ id: m.id, polys }, []);
});
