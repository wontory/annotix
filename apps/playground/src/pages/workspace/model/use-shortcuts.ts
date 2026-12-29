import { translateShape } from '@annotix/core';
import type { Annotation } from '@annotix/core';
import type { Annotix } from '@annotix/pixi';
import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

import { CLASSES, toggleLock } from '@/entities/annotation';
import type { ToolId } from '@/features/annotate';
import { selectAdjacent } from '@/features/select-adjacent';
import { focusOwnsKey } from '@/shared/lib';
import type { History } from '@/shared/lib';
import { TOOLS } from '@/widgets/tool-panel';

export interface ShortcutHandlers {
  setTool: (tool: ToolId) => void;
  toggleHelp: () => void;
  closeHelp: () => void;
  resizeBrush: (delta: number) => void;
  /** Number keys: pick a class (and relabel the selection). */
  pickClass: (classId: string) => void;
}

/** The app's keyboard shortcuts (owned by the app, not the library). */
export function useShortcuts(
  engineRef: RefObject<Annotix | undefined>,
  history: History | undefined,
  on: ShortcutHandlers,
): void {
  const clipboard = useRef<Annotation[]>([]);
  const handlers = useRef(on);
  useEffect(() => {
    handlers.current = on;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (focusOwnsKey(event)) return;
      const actions = handlers.current;
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (mod && key === 'z') {
        event.preventDefault();
        if (event.shiftKey) history?.redo();
        else history?.undo();
        return;
      }
      if (mod && key === 'y') return history?.redo();
      const engine = engineRef.current;
      if (mod && key === 'c' && engine) {
        // Masks reference pixel data; this example copies vector shapes only.
        clipboard.current = engine
          .getIdsWithState('selected')
          .map((id) => engine.get(id))
          .filter(
            (annotation): annotation is Annotation =>
              annotation !== undefined && annotation.shape.type !== 'mask',
          );
        return;
      }
      if (mod && key === 'v' && engine && clipboard.current.length > 0) {
        const distance = 20 * engine.pixelSize;
        const pasted = clipboard.current.map((annotation) => ({
          ...annotation,
          id: `paste-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
          shape: translateShape(annotation.shape, distance, distance),
        }));
        engine.add(pasted);
        history?.group(() => {
          for (const a of pasted) history.push({ kind: 'add', annotation: a });
        });
        engine.setExclusiveState(
          'selected',
          pasted.map((a) => a.id),
        );
        clipboard.current = pasted; // paste again → cascades
        return;
      }
      if (mod && (event.key === ']' || event.key === '[') && engine) {
        event.preventDefault();
        const ids = engine.getIdsWithState('selected');
        const changes = event.key === ']' ? engine.bringToFront(ids) : engine.sendToBack(ids);
        history?.group(() => {
          for (const change of changes) history.push({ kind: 'change', ...change });
        });
        return;
      }
      // Tab walks the labels, unless focus is on a control (keep normal tab order there).
      if (
        event.key === 'Tab' &&
        engine &&
        !event.ctrlKey &&
        !event.altKey &&
        (event.target === document.body ||
          (event.target instanceof Element && event.target.closest('[data-stage]')))
      ) {
        event.preventDefault();
        selectAdjacent(engine, event.shiftKey ? -1 : 1);
        return;
      }
      if (mod || event.altKey) return;
      if (event.key === '?') return actions.toggleHelp();
      if (event.key === 'Escape') actions.closeHelp();
      if (event.key === '0' && engine)
        return engine.fitBounds({ x: 0, y: 0, ...engine.viewport.imageSize });
      const match = TOOLS.find((item) => item.key === key);
      if (match) actions.setTool(match.id);
      if (key === 'l' && engine) toggleLock(engine, engine.getIdsWithState('selected'));
      if (key === 'f' && engine) engine.focus(engine.getIdsWithState('selected'));
      if (event.key === '[') actions.resizeBrush(-4);
      if (event.key === ']') actions.resizeBrush(4);
      const digit = Number(event.key);
      const classId = digit >= 1 && digit <= CLASSES.length ? CLASSES[digit - 1]?.id : undefined;
      if (classId) actions.pickClass(classId);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [engineRef, history]);
}
