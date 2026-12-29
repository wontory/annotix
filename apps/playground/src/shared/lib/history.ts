import type { Annotation, MaskData, MaskPatch } from '@annotix/core';
import type { Annotix } from '@annotix/pixi';

/**
 * Undo/redo lives in the app, not in Annotix. This is one simple way to do it.
 */
export type HistoryEntry =
  | { kind: 'add'; annotation: Annotation }
  | { kind: 'remove'; annotation: Annotation }
  | { kind: 'change'; before: Annotation; after: Annotation }
  | { kind: 'mask'; mask: MaskData; patch: MaskPatch }
  | { kind: 'group'; entries: HistoryEntry[] };

export class History {
  private readonly undoStack: HistoryEntry[] = [];
  private readonly redoStack: HistoryEntry[] = [];
  private open: HistoryEntry[] | undefined;
  /**
   * `onRestore` runs for every annotation an undo or redo writes back, for whatever the app keeps
   * next to it (here: the color of a relabeled mask).
   */
  constructor(
    private readonly engine: Annotix,
    private readonly onRestore?: (annotation: Annotation) => void,
  ) {}

  push(entry: HistoryEntry): void {
    if (this.open) {
      this.open.push(entry);
      return;
    }
    this.undoStack.push(entry);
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
      this.open = undefined;
    }
    const [only] = entries;
    if (only && entries.length === 1) this.push(only);
    else if (only) this.push({ kind: 'group', entries });
  }

  undo(): void {
    const entry = this.undoStack.pop();
    if (!entry) return;
    this.apply(entry, 'undo');
    this.redoStack.push(entry);
  }

  redo(): void {
    const entry = this.redoStack.pop();
    if (!entry) return;
    this.apply(entry, 'redo');
    this.undoStack.push(entry);
  }

  private apply(entry: HistoryEntry, direction: 'undo' | 'redo'): void {
    const engine = this.engine;
    switch (entry.kind) {
      case 'add':
        if (direction === 'undo') engine.remove(entry.annotation.id);
        else engine.add(entry.annotation);
        break;
      case 'remove':
        if (direction === 'undo') engine.add(entry.annotation);
        else engine.remove(entry.annotation.id);
        break;
      case 'change': {
        const annotation = direction === 'undo' ? entry.before : entry.after;
        engine.update(annotation);
        this.onRestore?.(annotation);
        break;
      }
      case 'mask':
        entry.mask.applyPatch(entry.patch, direction);
        break;
      case 'group': {
        const list = direction === 'undo' ? [...entry.entries].reverse() : entry.entries;
        for (const child of list) this.apply(child, direction);
        break;
      }
    }
  }
}
