import type { Annotix } from '@annotix/pixi';

/**
 * Locking is just a state flag the app checks before editing: Annotix draws and selects
 * locked labels like any other, and `@annotix/edit` stays off them via `editable`.
 */
export function isLocked(engine: Annotix, id: string): boolean {
  return engine.getState(id).locked === true;
}

/** The ids that may be edited. */
export function unlocked(engine: Annotix, ids: readonly string[]): string[] {
  return ids.filter((id) => !isLocked(engine, id));
}

/** Locks the given labels, or unlocks them if all are locked already. */
export function toggleLock(engine: Annotix, ids: readonly string[]): void {
  if (ids.length === 0) return;
  const lock = ids.some((id) => !isLocked(engine, id));
  engine.setState([...ids], { locked: lock });
}
