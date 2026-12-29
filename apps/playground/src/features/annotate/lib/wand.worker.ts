import { wandRegion } from './wand-region';
import type { WandSnap } from './wand-region';

/** Messages to the wand worker. */
export type WandRequest =
  | ({ type: 'snap'; gen: number } & WandSnap)
  | { type: 'region'; id: number; gen: number; x: number; y: number; tol: number };

/** Its replies: polygons, or undefined when the capture asked about is gone. */
export interface WandReply {
  id: number;
  polys: number[][][] | undefined;
}

let snap: (WandSnap & { gen: number }) | undefined;

addEventListener('message', (event: MessageEvent<WandRequest>) => {
  const message = event.data;
  if (message.type === 'snap') {
    snap = message;
    return;
  }
  const polys =
    snap && snap.gen === message.gen
      ? wandRegion(snap, message.x, message.y, message.tol)
      : undefined;
  const reply: WandReply = { id: message.id, polys };
  postMessage(reply);
});
