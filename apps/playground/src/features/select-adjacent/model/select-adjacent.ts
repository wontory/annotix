import type { Annotix } from '@annotix/pixi';

/**
 * Tab / Shift+Tab: select the next / previous label on screen in reading order (top, then left),
 * wrapping around. One linear pass over what's in view, no sort, so it stays cheap when
 * zoomed out over many thousands of labels. Pans (never zooms) to keep the pick on screen.
 */
export function selectAdjacent(engine: Annotix, dir: 1 | -1): string | null {
  const cur = engine.getIdsWithState('selected')[0];
  const cb = cur ? engine.getBounds(cur) : undefined;
  // Key: [y, x, id]. Compare lexicographically.
  const cmp = (ay: number, ax: number, aid: string, by: number, bx: number, bid: string) =>
    ay - by || ax - bx || (aid < bid ? -1 : aid > bid ? 1 : 0);
  let best: { id: string; x: number; y: number } | null = null;
  let wrap: { id: string; x: number; y: number } | null = null;
  for (const a of engine.query(engine.getVisibleBounds())) {
    if (a.id === cur || !engine.isVisible(a.id)) continue;
    const b = engine.getBounds(a.id);
    if (!b) continue;
    const ahead = cb ? cmp(b.y, b.x, a.id, cb.y, cb.x, cur as string) * dir > 0 : true;
    if (ahead) {
      if (!best || cmp(b.y, b.x, a.id, best.y, best.x, best.id) * dir < 0)
        best = { id: a.id, x: b.x, y: b.y };
    } else if (!wrap || cmp(b.y, b.x, a.id, wrap.y, wrap.x, wrap.id) * dir < 0) {
      wrap = { id: a.id, x: b.x, y: b.y };
    }
  }
  const pick = best ?? wrap;
  if (!pick) return null;
  engine.setExclusiveState('selected', [pick.id]);
  engine.reveal(pick.id);
  return pick.id;
}
