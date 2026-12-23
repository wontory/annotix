import type { Annotation, MaskData, MaskPatch } from '@annotix/core';
import type { Annotix } from '@annotix/pixi';

/**
 * Undo/redo lives in the app, not in annotix. This is one simple way to do it.
 */
export type HistoryEntry =
  | { kind: 'add'; a: Annotation }
  | { kind: 'remove'; a: Annotation }
  | { kind: 'change'; before: Annotation; after: Annotation }
  | { kind: 'mask'; mask: MaskData; patch: MaskPatch }
  | { kind: 'group'; entries: HistoryEntry[] };

export class History {
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  private open: HistoryEntry[] | null = null;
  /**
   * `onRestore` runs for every annotation an undo or redo writes back, for whatever the app keeps
   * next to it (here: the colour of a relabelled mask).
   */
  constructor(
    private engine: Annotix,
    private onRestore?: (a: Annotation) => void,
  ) {}

  push(e: HistoryEntry): void {
    if (this.open) {
      this.open.push(e);
      return;
    }
    this.undoStack.push(e);
    this.redoStack.length = 0;
    if (this.undoStack.length > 200) this.undoStack.shift();
  }

  /** Everything pushed inside `fn` undoes and redoes as one step. */
  group(fn: () => void): void {
    if (this.open) {
      fn();
      return;
    }
    const entries: HistoryEntry[] = [];
    this.open = entries;
    try {
      fn();
    } finally {
      this.open = null;
    }
    if (entries.length === 1) this.push(entries[0] as HistoryEntry);
    else if (entries.length) this.push({ kind: 'group', entries });
  }

  undo(): void {
    const e = this.undoStack.pop();
    if (!e) return;
    this.apply(e, 'undo');
    this.redoStack.push(e);
  }

  redo(): void {
    const e = this.redoStack.pop();
    if (!e) return;
    this.apply(e, 'redo');
    this.undoStack.push(e);
  }

  private apply(e: HistoryEntry, dir: 'undo' | 'redo'): void {
    const en = this.engine;
    switch (e.kind) {
      case 'add':
        if (dir === 'undo') en.remove(e.a.id);
        else en.add(e.a);
        break;
      case 'remove':
        if (dir === 'undo') en.add(e.a);
        else en.remove(e.a.id);
        break;
      case 'change': {
        const a = dir === 'undo' ? e.before : e.after;
        en.update(a);
        this.onRestore?.(a);
        break;
      }
      case 'mask':
        e.mask.applyPatch(e.patch, dir);
        break;
      case 'group': {
        const list = dir === 'undo' ? [...e.entries].reverse() : e.entries;
        for (const x of list) this.apply(x, dir);
        break;
      }
    }
  }
}
