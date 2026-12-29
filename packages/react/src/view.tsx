import type { Annotation, ViewportAdapter } from '@annotix/core';
import { createAnnotix } from '@annotix/pixi';
import type { Annotix, AnnotixOptions, StyleFunction } from '@annotix/pixi';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';

import { EngineContext } from './context';
import { useIsomorphicLayoutEffect } from './use-isomorphic-layout-effect';

export interface AnnotixViewProps {
  /**
   * Builds the viewport inside the given element. Called once per mount.
   * e.g. `(element) => createImageViewport({ element, source: url })`.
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

/** Creates an engine in its own element and gives it to `children` through context. */
export function AnnotixView({
  createViewport,
  options,
  annotations,
  annotationStyle,
  onReady,
  onError,
  className,
  style,
  children,
}: AnnotixViewProps): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<Annotix>();
  const latest = useRef({ createViewport, options, onReady, onError });
  // Latest props for the async setup, without restarting it on every render.
  useIsomorphicLayoutEffect(() => {
    latest.current = { createViewport, options, onReady, onError };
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
      } catch (error) {
        if (!cancelled) (latest.current.onError ?? console.error)(error);
      }
    })();
    return () => {
      cancelled = true;
      created?.destroy();
      setEngine(undefined);
    };
  }, []);

  useAnnotationSync(engine, annotations);

  useEffect(() => {
    if (engine && annotationStyle) engine.setStyle(annotationStyle);
  }, [engine, annotationStyle]);

  return (
    <div
      ref={ref}
      className={className}
      style={{ position: 'relative', overflow: 'hidden', ...style }}
    >
      <EngineContext.Provider value={engine ?? null}>
        {engine ? children : null}
      </EngineContext.Provider>
    </div>
  );
}

function useAnnotationSync(
  engine: Annotix | undefined,
  list: readonly Annotation[] | undefined,
): void {
  const previous = useRef<Map<string, Annotation> | null>(null);
  useEffect(() => {
    if (!engine || !list) return;
    const next = new Map<string, Annotation>();
    for (const annotation of list) next.set(annotation.id, annotation);
    const old = previous.current;
    previous.current = next;
    if (!old) {
      engine.setAnnotations(list);
      return;
    }
    const removed: string[] = [];
    for (const id of old.keys()) if (!next.has(id)) removed.push(id);
    if (removed.length > 0) engine.remove(removed);
    const added: Annotation[] = [];
    const changed: Annotation[] = [];
    for (const [id, annotation] of next) {
      const item = old.get(id);
      if (!item) added.push(annotation);
      else if (item !== annotation) changed.push(annotation);
    }
    if (added.length > 0) engine.add(added);
    if (changed.length > 0) engine.update(changed);
  }, [engine, list]);
  useEffect(() => {
    if (!engine) previous.current = null;
  }, [engine]);
}
