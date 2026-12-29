// oxlint-disable-next-line typescript/no-explicit-any -- event maps are user-defined
export type EventMap = Record<string, any>;

interface Registration {
  // A method, so that listeners of any payload fit: `on` and `emit` pair them up by event.
  listener(payload: unknown): void;
  priority: number;
}

/** Typed event emitter; listeners with a higher priority run first. */
export class Emitter<E extends EventMap> {
  private readonly registrations = new Map<keyof E, Registration[]>();

  /**
   * Adds a listener. Higher `priority` runs first; equal priorities run in subscription order.
   * Returns a function that removes this registration only.
   */
  on<K extends keyof E>(event: K, listener: (payload: E[K]) => void, priority = 0): () => void {
    let list = this.registrations.get(event);
    if (!list) {
      list = [];
      this.registrations.set(event, list);
    }
    const entry: Registration = { listener, priority };
    const i = list.findIndex((other) => other.priority < priority);
    if (i < 0) list.push(entry);
    else list.splice(i, 0, entry);
    return () => {
      const at = list.indexOf(entry);
      if (at !== -1) list.splice(at, 1);
    };
  }

  /** Removes the first registration of a listener (the one with the highest priority). */
  off<K extends keyof E>(event: K, listener: (payload: E[K]) => void): void {
    const list = this.registrations.get(event);
    if (!list) return;
    const i = list.findIndex((entry) => entry.listener === listener);
    if (i >= 0) list.splice(i, 1);
  }

  /** Calls listeners in priority order; stops early once `stopped()` returns true. */
  emit<K extends keyof E>(event: K, payload: E[K], stopped?: () => boolean): void {
    const list = this.registrations.get(event);
    if (!list) return;
    for (const entry of Array.from(list)) {
      entry.listener(payload);
      if (stopped?.()) return;
    }
  }

  has(event: keyof E): boolean {
    return (this.registrations.get(event)?.length ?? 0) > 0;
  }

  clear(): void {
    this.registrations.clear();
  }
}
