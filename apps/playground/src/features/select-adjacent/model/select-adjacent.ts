import type { Annotix } from '@annotix/pixi';

/**
 * Selects the next or previous label on screen (Tab / Shift+Tab) in reading order (top, then left),
 * wrapping around. One linear pass over the labels in view, no sort, so it stays cheap when
 * zoomed out over many thousands of labels. Pans (never zooms) to keep the pick on screen.
 */
export function selectAdjacent(engine: Annotix, direction: 1 | -1): string | undefined {
  const current = engine.getIdsWithState('selected')[0];
  const rect = current ? engine.getBounds(current) : undefined;
  // Key: [y, x, id]. Compare lexicographically.
  const comparePosition = (
    ay: number,
    ax: number,
    aid: string,
    by: number,
    bx: number,
    bid: string,
  ) => ay - by || ax - bx || (aid < bid ? -1 : aid > bid ? 1 : 0);
  let best: { id: string; x: number; y: number } | undefined;
  let wrap: { id: string; x: number; y: number } | undefined;
  for (const annotation of engine.query(engine.getVisibleBounds())) {
    if (annotation.id === current || !engine.isVisible(annotation.id)) continue;
    const bounds = engine.getBounds(annotation.id);
    if (!bounds) continue;
    const ahead =
      current && rect
        ? comparePosition(bounds.y, bounds.x, annotation.id, rect.y, rect.x, current) * direction >
          0
        : true;
    if (ahead) {
      if (
        !best ||
        comparePosition(bounds.y, bounds.x, annotation.id, best.y, best.x, best.id) * direction < 0
      )
        best = { id: annotation.id, x: bounds.x, y: bounds.y };
    } else if (
      !wrap ||
      comparePosition(bounds.y, bounds.x, annotation.id, wrap.y, wrap.x, wrap.id) * direction < 0
    ) {
      wrap = { id: annotation.id, x: bounds.x, y: bounds.y };
    }
  }
  const pick = best ?? wrap;
  if (!pick) return undefined;
  engine.setExclusiveState('selected', [pick.id]);
  engine.reveal(pick.id);
  return pick.id;
}
