import { wandRegion } from './wand-region';
import type { WandSnap } from './wand-region';

/** Messages to the wand worker. */
export type WandRequest =
  | ({ type: 'snap'; generation: number } & WandSnap)
  | { type: 'region'; id: number; generation: number; x: number; y: number; tolerance: number };

/** Its replies: polygons, or undefined when the capture asked about is gone. */
export interface WandReply {
  id: number;
  polygons: number[][][] | undefined;
}

let snap: (WandSnap & { generation: number }) | undefined;

addEventListener('message', (event: MessageEvent<WandRequest>) => {
  const message = event.data;
  if (message.type === 'snap') {
    snap = message;
    return;
  }
  const polygons =
    snap && snap.generation === message.generation
      ? wandRegion(snap, message.x, message.y, message.tolerance)
      : undefined;
  const reply: WandReply = { id: message.id, polygons };
  postMessage(reply);
});
