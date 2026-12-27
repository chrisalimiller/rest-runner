/**
 * What an editor remembers about each item while the app is open: the open case, a try that goes on, a notice. It is kept outside
 * React, so it is still there when the item's tab is shown again, and what is late to arrive reaches its own item.
 */
export interface ItemState<T extends object> {
  get(id: string): T;
  set(id: string, change: Partial<T> | ((now: T) => Partial<T>)): void;
  /** Forgets the item. */
  drop(id: string): void;
  subscribe(listener: () => void): () => void;
}

export function createItemState<T extends object>(empty: T): ItemState<T> {
  const items = new Map<string, T>();
  const listeners = new Set<() => void>();
  const changed = () => [...listeners].forEach((l) => l());
  const get = (id: string) => items.get(id) ?? empty;
  return {
    get,
    set(id, change) {
      const now = get(id);
      const patch = typeof change === "function" ? change(now) : change;
      if ((Object.keys(patch) as (keyof T)[]).every((k) => Object.is(now[k], patch[k]))) return;
      items.set(id, { ...now, ...patch });
      changed();
    },
    drop(id) {
      if (items.delete(id)) changed();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
