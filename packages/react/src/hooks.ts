import { AnnotixError } from '@annotix/core';
import type { Annotix, AnnotixEvents } from '@annotix/pixi';
import { useContext, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';

import { EngineContext } from './context';
import { useIsomorphicLayoutEffect } from './use-isomorphic-layout-effect';

/** The engine of the closest `<AnnotixView>`. Only available to its children. */
export function useAnnotix(): Annotix {
  const engine = useContext(EngineContext);
  if (!engine)
    throw new AnnotixError('INVALID_STATE', 'useAnnotix must be used inside <AnnotixView>.');
  return engine;
}

/** Subscribes to an engine event; the handler may change every render. */
export function useAnnotixEvent<K extends keyof AnnotixEvents>(
  engine: Annotix | undefined,
  type: K,
  handler: (event: AnnotixEvents[K]) => void,
): void {
  const latest = useRef(handler);
  useIsomorphicLayoutEffect(() => {
    latest.current = handler;
  });
  useEffect(() => {
    if (!engine) return;
    return engine.on(type, (event) => latest.current(event));
  }, [engine, type]);
}

interface FlagStore {
  getSnapshot: () => readonly string[];
  subscribe: (listener: () => void) => () => void;
}

/** The ids carrying a flag as an external store; the array changes only when the ids do. */
function createFlagStore(engine: Annotix | undefined, flag: string): FlagStore {
  let ids: readonly string[] = [];
  let stale = true;
  return {
    getSnapshot: () => {
      if (!engine || !stale) return ids;
      stale = false;
      const next = engine.getIdsWithState(flag);
      if (ids.length !== next.length || ids.some((id, i) => id !== next[i])) ids = next;
      return ids;
    },
    subscribe: (listener) => {
      if (!engine) return () => {};
      const update = () => {
        stale = true;
        listener();
      };
      // The flag may have changed between the render and this subscription.
      stale = true;
      const offState = engine.on('statechange', (change) => {
        if (change.flags.includes(flag)) update();
      });
      // Removing a selected annotation drops it from the selection too.
      const offChange = engine.on('change', (change) => {
        if (change.type === 'remove' || change.type === 'reset') update();
      });
      return () => {
        offState();
        offChange();
      };
    },
  };
}

/**
 * Ids carrying a state flag, as React state. Default `'selected'`. Updates only when that flag
 * changes, so panels showing the selection re-render rarely.
 */
export function useAnnotixSelection(
  engine: Annotix | undefined,
  flag = 'selected',
): readonly string[] {
  const store = useMemo(() => createFlagStore(engine, flag), [engine, flag]);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
