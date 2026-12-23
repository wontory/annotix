import type { Annotation, ViewportAdapter } from '@annotix/core';
import { createAnnotix } from '@annotix/pixi';
import type { Annotix, AnnotixOptions, StyleFunction } from '@annotix/pixi';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';

import { EngineContext } from './context';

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
  const [engine, setEngine] = useState<Annotix>();
  const latest = useRef(props);
  // Latest props for the async setup, without restarting it on every render.
  useLayoutEffect(() => {
    latest.current = props;
  });

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let cancelled = false;
    let created: Annotix | undefined;
    (async () => {
      try {
        const viewport = await latest.current.createViewport(element);
        if (cancelled) return viewport.destroy();
        const instance = await createAnnotix({ ...latest.current.options, viewport });
        if (cancelled) return instance.destroy();
        created = instance;
        setEngine(instance);
        latest.current.onReady?.(instance);
      } catch (err) {
        if (!cancelled) (latest.current.onError ?? console.error)(err);
      }
    })();
    return () => {
      cancelled = true;
      created?.destroy();
      setEngine(undefined);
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
      <EngineContext.Provider value={engine ?? null}>
        {engine ? props.children : null}
      </EngineContext.Provider>
    </div>
  );
}

function useAnnotationSync(
  engine: Annotix | undefined,
  list: readonly Annotation[] | undefined,
): void {
  const prev = useRef<Map<string, Annotation> | null>(null);
  useEffect(() => {
    if (!engine || !list) return;
    const next = new Map<string, Annotation>();
    for (const annotation of list) next.set(annotation.id, annotation);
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
    for (const [id, annotation] of next) {
      const item = old.get(id);
      if (!item) added.push(annotation);
      else if (item !== annotation) changed.push(annotation);
    }
    if (added.length) engine.add(added);
    if (changed.length) engine.update(changed);
  }, [engine, list]);
  useEffect(() => {
    if (!engine) prev.current = null;
  }, [engine]);
}
