// oxlint-disable-next-line typescript/no-explicit-any -- event maps are user-defined
export type EventMap = Record<string, any>;

interface Handler {
  // A method, so that handlers of any payload fit: `on` and `emit` pair them up by event.
  fn(payload: unknown): void;
  priority: number;
}

/** Typed event emitter; listeners with a higher priority run first. */
export class Emitter<E extends EventMap> {
  private handlers = new Map<keyof E, Handler[]>();

  /** Higher `priority` runs first; equal priorities run in subscription order. */
  on<K extends keyof E>(event: K, handler: (payload: E[K]) => void, priority = 0): () => void {
    let list = this.handlers.get(event);
    if (!list) {
      list = [];
      this.handlers.set(event, list);
    }
    const entry: Handler = { fn: handler, priority };
    const i = list.findIndex((x) => x.priority < priority);
    if (i < 0) list.push(entry);
    else list.splice(i, 0, entry);
    return () => this.off(event, handler);
  }

  off<K extends keyof E>(event: K, handler: (payload: E[K]) => void): void {
    const list = this.handlers.get(event);
    if (!list) return;
    const i = list.findIndex((x) => x.fn === handler);
    if (i >= 0) list.splice(i, 1);
  }

  /** Calls handlers in priority order; stops early once `stopped()` returns true. */
  emit<K extends keyof E>(event: K, payload: E[K], stopped?: () => boolean): void {
    const list = this.handlers.get(event);
    if (!list) return;
    for (const entry of Array.from(list)) {
      entry.fn(payload);
      if (stopped?.()) return;
    }
  }

  has(event: keyof E): boolean {
    return (this.handlers.get(event)?.length ?? 0) > 0;
  }

  clear(): void {
    this.handlers.clear();
  }
}
