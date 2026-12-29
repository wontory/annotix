import { AnnotixError } from '@annotix/core';
import type { Annotix, AnnotixEvents } from '@annotix/pixi';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { EngineContext } from './context';

/** The engine of the closest `<AnnotixView>`. Only available to its children. */
export function useAnnotix(): Annotix {
  const engine = useContext(EngineContext);
  if (!engine)
    throw new AnnotixError('INVALID_STATE', 'useAnnotix must be used inside <AnnotixView>.');
  return engine;
}

/** Subscribe to an engine event; the handler may change every render. */
export function useAnnotixEvent<K extends keyof AnnotixEvents>(
  engine: Annotix | undefined,
  type: K,
  handler: (event: AnnotixEvents[K]) => void,
): void {
  const latest = useRef(handler);
  useLayoutEffect(() => {
    latest.current = handler;
  });
  useEffect(() => {
    if (!engine) return;
    return engine.on(type, (event) => latest.current(event));
  }, [engine, type]);
}

/**
 * Ids carrying a state flag (default `'selected'`), as React state. Updates only when that
 * flag changes, so panels showing the selection re-render rarely.
 */
export function useAnnotixSelection(
  engine: Annotix | undefined,
  flag = 'selected',
): readonly string[] {
  const [ids, setIds] = useState<readonly string[]>(() => engine?.getIdsWithState(flag) ?? []);
  useEffect(() => {
    if (!engine) return;
    const sync = () =>
      setIds((previous) => {
        const next = engine.getIdsWithState(flag);
        return previous.length === next.length && previous.every((id, i) => id === next[i])
          ? previous
          : next;
      });
    sync();
    const offState = engine.on('statechange', (change) => {
      if (change.flags.includes(flag)) sync();
    });
    // Removing a selected annotation drops it from the selection too.
    const offChange = engine.on('change', (change) => {
      if (change.type === 'remove' || change.type === 'reset') sync();
    });
    return () => {
      offState();
      offChange();
    };
  }, [engine, flag]);
  return ids;
}
