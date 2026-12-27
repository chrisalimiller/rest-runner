import { onSecretsHydrated, type Environment } from "./environments";
import { EnvironmentCopy } from "./environmentSync";
import { recordEnvironmentSave, storePendingEnvironments } from "./pendingWrites";

/** The one list of environments that every page shows and changes. Writes go through an `EnvironmentCopy`, so they undo nothing that was stored elsewhere. */

export type EnvironmentsChange = Environment[] | ((current: Environment[]) => Environment[]);

const copy = new EnvironmentCopy();
let list: Environment[] | null = null;
const listeners = new Set<() => void>();

/** Read at first use, after `upgradeEnvironmentStorage`. */
export function getEnvironments(): Environment[] {
  if (list === null) {
    list = copy.read();
    // The keychain can finish loading (or be retried) later: fill in secrets without losing edits.
    onSecretsHydrated(() => setEnvironments((now) => copy.hydrate(now)));
  }
  return list;
}

export function subscribeEnvironments(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Changes the list on screen. `storeEnvironments` writes it. */
export function setEnvironments(change: EnvironmentsChange): void {
  const now = getEnvironments();
  const next = typeof change === "function" ? change(now) : change;
  if (next === now) return;
  list = next;
  for (const listener of [...listeners]) listener();
}

/** Applies the change and writes it. Returns false when storage refused; the change then stays here and goes with the next write. */
export function storeEnvironments(change: EnvironmentsChange = (now) => now): boolean {
  setEnvironments(change);
  const { saved, list: merged } = copy.write(getEnvironments());
  setEnvironments(merged);
  recordEnvironmentSave(saved);
  return saved;
}

/** Shows what an import or another part of the app stored. Edits that storage refused are kept, and tried again. */
export function readEnvironments(): void {
  if (copy.hasEdits(getEnvironments())) {
    storeEnvironments();
    return;
  }
  const now = getEnvironments();
  const fresh = copy.read();
  if (JSON.stringify(fresh) !== JSON.stringify(now)) setEnvironments(fresh);
}

/** The environments a run starts with, or null when they could not be stored first. */
export function prepareRunEnvironments(): Environment[] | null {
  const pendingSaved = storePendingEnvironments();
  const saved = !copy.hasEdits(getEnvironments()) || storeEnvironments();
  if (!pendingSaved || !saved) return null;
  readEnvironments();
  return getEnvironments();
}
