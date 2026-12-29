import type { Annotix } from '@annotix/pixi';

/**
 * Locking is just a state flag the app checks before editing: Annotix draws and selects
 * locked labels like any other, and `@annotix/edit` stays off them via `editable`.
 */
export const isLocked = (engine: Annotix, id: string) => engine.getState(id).locked === true;

/** The ids that may be edited. */
export const unlocked = (engine: Annotix, ids: readonly string[]) =>
  ids.filter((id) => !isLocked(engine, id));

/** Lock the selection, or unlock it if all of it is locked already. */
export function toggleLock(engine: Annotix, ids: readonly string[]): void {
  if (!ids.length) return;
  const lock = ids.some((id) => !isLocked(engine, id));
  engine.setState([...ids], { locked: lock });
}
