import type { Annotation } from '@annotix/core';
import type { Annotix } from '@annotix/pixi';
import { type RefObject, useEffect, useRef } from 'react';

import { CLASSES, toggleLock } from '@/entities/annotation';
import type { ToolId } from '@/features/annotate';
import { selectAdjacent } from '@/features/select-adjacent';
import { focusOwnsKey, type History } from '@/shared/lib';
import { TOOLS } from '@/widgets/tool-panel';

import { offsetShape } from '../lib/offset-shape';

export interface ShortcutHandlers {
  setTool: (t: ToolId) => void;
  toggleHelp: () => void;
  closeHelp: () => void;
  resizeBrush: (delta: number) => void;
  /** Number keys: pick a class (and relabel the selection). */
  pickClass: (classId: string) => void;
}

/** The app's keyboard shortcuts (owned by the app, not the library). */
export function useShortcuts(
  engineRef: RefObject<Annotix | null>,
  history: History | null,
  on: ShortcutHandlers,
): void {
  const clipboard = useRef<Annotation[]>([]);
  const handlers = useRef(on);
  useEffect(() => {
    handlers.current = on;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (focusOwnsKey(e)) return;
      const h = handlers.current;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) history?.redo();
        else history?.undo();
        return;
      }
      if (mod && key === 'y') return history?.redo();
      const en = engineRef.current;
      if (mod && key === 'c' && en) {
        // Masks reference pixel data; this example copies vector shapes only.
        clipboard.current = en
          .getIdsWithState('selected')
          .map((id) => en.get(id))
          .filter((a): a is Annotation => !!a && a.shape.type !== 'mask');
        return;
      }
      if (mod && key === 'v' && en && clipboard.current.length) {
        const d = 20 * en.pixelSize;
        const pasted = clipboard.current.map((a) => ({
          ...a,
          id: `paste-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
          shape: offsetShape(a.shape, d, d),
        }));
        en.add(pasted);
        history?.group(() => {
          for (const a of pasted) history.push({ kind: 'add', a });
        });
        en.setExclusiveState(
          'selected',
          pasted.map((a) => a.id),
        );
        clipboard.current = pasted; // paste again → cascades
        return;
      }
      if (mod && (e.key === ']' || e.key === '[') && en) {
        e.preventDefault();
        const ids = en.getIdsWithState('selected');
        const changes = e.key === ']' ? en.bringToFront(ids) : en.sendToBack(ids);
        history?.group(() => {
          for (const c of changes) history.push({ kind: 'change', ...c });
        });
        return;
      }
      // Tab walks the labels, unless focus is on a control (keep normal tab order there).
      if (
        e.key === 'Tab' &&
        en &&
        !e.ctrlKey &&
        !e.altKey &&
        (e.target === document.body || (e.target as HTMLElement).closest?.('.stage'))
      ) {
        e.preventDefault();
        selectAdjacent(en, e.shiftKey ? -1 : 1);
        return;
      }
      if (mod || e.altKey) return;
      if (e.key === '?') return h.toggleHelp();
      if (e.key === 'Escape') h.closeHelp();
      if (e.key === '0' && en) return en.fitBounds({ x: 0, y: 0, ...en.viewport.imageSize });
      const t = TOOLS.find((x) => x.key === key);
      if (t) h.setTool(t.id);
      if (key === 'l' && en) toggleLock(en, en.getIdsWithState('selected'));
      if (key === 'f' && en) en.focus(en.getIdsWithState('selected'));
      if (e.key === '[') h.resizeBrush(-4);
      if (e.key === ']') h.resizeBrush(4);
      const n = Number(e.key);
      const cls = n >= 1 && n <= CLASSES.length ? CLASSES[n - 1]?.id : undefined;
      if (cls) h.pickClass(cls);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [engineRef, history]);
}
