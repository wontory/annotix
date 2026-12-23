import type { Annotation, ViewportAdapter } from '@annotix/core';
import {
  type Annotix,
  type AnnotixEvents,
  type AnnotixOptions,
  createAnnotix,
  type StyleFunction,
} from '@annotix/pixi';
import {
  type CSSProperties,
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

const EngineContext = createContext<Annotix | null>(null);

export interface AnnotixViewProps {
  /**
   * Build the viewport inside the given element. Called once per mount.
   * e.g. `(el) => createImageViewport({ element: el, source: url })`.
   */
  createViewport: (element: HTMLDivElement) => ViewportAdapter | Promise<ViewportAdapter>;
  /** Renderer options. Read once at mount. */
  options?: Omit<AnnotixOptions, 'viewport'>;
  /**
   * Controlled annotations. Diffed by object identity per id, so keep unchanged
   * annotations as the same objects (immutable updates) and only changed ones are redrawn.
   */
  annotations?: readonly Annotation[];
  annotationStyle?: StyleFunction;
  onReady?: (engine: Annotix) => void;
  onError?: (error: unknown) => void;
  className?: string;
  style?: CSSProperties;
  /** Rendered inside the engine context, e.g. your tool components using `useAnnotix()`. */
  children?: ReactNode;
}

export function AnnotixView(props: AnnotixViewProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<Annotix | null>(null);
  const latest = useRef(props);
  // Latest props for the async setup, without restarting it on every render.
  useLayoutEffect(() => {
    latest.current = props;
  });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let cancelled = false;
    let created: Annotix | null = null;
    (async () => {
      try {
        const viewport = await latest.current.createViewport(el);
        if (cancelled) return viewport.destroy();
        const e = await createAnnotix({ ...latest.current.options, viewport });
        if (cancelled) return e.destroy();
        created = e;
        setEngine(e);
        latest.current.onReady?.(e);
      } catch (err) {
        if (!cancelled) (latest.current.onError ?? console.error)(err);
      }
    })();
    return () => {
      cancelled = true;
      created?.destroy();
      setEngine(null);
    };
  }, []);

  useAnnotationSync(engine, props.annotations);

  useEffect(() => {
    if (engine && props.annotationStyle) engine.setStyle(props.annotationStyle);
  }, [engine, props.annotationStyle]);

  return (
    <div
      ref={ref}
      className={props.className}
      style={{ position: 'relative', overflow: 'hidden', ...props.style }}
    >
      <EngineContext.Provider value={engine}>
        {engine ? props.children : null}
      </EngineContext.Provider>
    </div>
  );
}

function useAnnotationSync(engine: Annotix | null, list: readonly Annotation[] | undefined): void {
  const prev = useRef<Map<string, Annotation> | null>(null);
  useEffect(() => {
    if (!engine || !list) return;
    const next = new Map<string, Annotation>();
    for (const a of list) next.set(a.id, a);
    const old = prev.current;
    prev.current = next;
    if (!old) {
      engine.setAnnotations(list);
      return;
    }
    const removed: string[] = [];
    for (const id of old.keys()) if (!next.has(id)) removed.push(id);
    if (removed.length) engine.remove(removed);
    const added: Annotation[] = [];
    const changed: Annotation[] = [];
    for (const [id, a] of next) {
      const o = old.get(id);
      if (!o) added.push(a);
      else if (o !== a) changed.push(a);
    }
    if (added.length) engine.add(added);
    if (changed.length) engine.update(changed);
  }, [engine, list]);
  useEffect(() => {
    if (!engine) prev.current = null;
  }, [engine]);
}

/** The engine of the closest `<AnnotixView>`. Only available to its children. */
export function useAnnotix(): Annotix {
  const e = useContext(EngineContext);
  if (!e) throw new Error('annotix: useAnnotix() must be used inside <AnnotixView>');
  return e;
}

/** Subscribe to an engine event; the handler may change every render. */
export function useAnnotixEvent<K extends keyof AnnotixEvents>(
  engine: Annotix | null,
  type: K,
  handler: (e: AnnotixEvents[K]) => void,
): void {
  const h = useRef(handler);
  useLayoutEffect(() => {
    h.current = handler;
  });
  useEffect(() => {
    if (!engine) return;
    return engine.on(type, (e) => h.current(e));
  }, [engine, type]);
}

/**
 * Ids carrying a state flag (default `'selected'`), as React state. Updates only when that
 * flag changes, so panels showing the selection re-render rarely.
 */
export function useAnnotixSelection(engine: Annotix | null, flag = 'selected'): string[] {
  const [ids, setIds] = useState<string[]>(() => engine?.getIdsWithState(flag) ?? []);
  useEffect(() => {
    if (!engine) return;
    const sync = () =>
      setIds((prev) => {
        const next = engine.getIdsWithState(flag);
        return prev.length === next.length && prev.every((id, i) => id === next[i]) ? prev : next;
      });
    sync();
    const offState = engine.on('statechange', (c) => {
      if (c.flags.includes(flag)) sync();
    });
    // Removing a selected annotation drops it from the selection too.
    const offChange = engine.on('change', (c) => {
      if (c.type === 'remove' || c.type === 'reset') sync();
    });
    return () => {
      offState();
      offChange();
    };
  }, [engine, flag]);
  return ids;
}

export { AnnotixMinimap, type AnnotixMinimapProps } from './minimap';
