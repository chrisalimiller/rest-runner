import { useCallback, useEffect, useRef, useState } from "react";
import { onSecretsHydrated, type Environment } from "../lib/environments";
import { EnvironmentCopy } from "../lib/environmentSync";
import { recordEnvironmentSave, storePendingEnvironments } from "../lib/pendingWrites";

export type EnvironmentsChange = Environment[] | ((current: Environment[]) => Environment[]);

/** A section's list of environments. Writes go through its `EnvironmentCopy`, so a stale list undoes nothing. */
export function useEnvironments() {
  const [copy] = useState(() => new EnvironmentCopy());
  const [environments, setState] = useState<Environment[]>(() => copy.read());
  // Updated at once, so a second write in the same tick builds on the first.
  const current = useRef(environments);

  const setEnvironments = useCallback((change: EnvironmentsChange) => {
    const next = typeof change === "function" ? change(current.current) : change;
    current.current = next;
    setState(next);
  }, []);
  const readEnvironments = useCallback(() => setEnvironments(copy.read()), [copy, setEnvironments]);
  /** Applies the change and writes it. Returns false when storage refused. */
  const storeEnvironments = useCallback(
    (change: EnvironmentsChange = (list) => list) => {
      setEnvironments(change);
      const { saved, list } = copy.write(current.current);
      setEnvironments(list);
      recordEnvironmentSave(saved);
      return saved;
    },
    [copy, setEnvironments],
  );
  const prepareRunEnvironments = (): Environment[] | null => {
    const pendingSaved = storePendingEnvironments();
    const saved = !copy.hasEdits(current.current) || storeEnvironments();
    if (!pendingSaved || !saved) return null;
    const fresh = copy.read();
    setEnvironments(fresh);
    return fresh;
  };

  // The keychain can finish loading (or be retried) after first render: fill in secrets without losing edits.
  useEffect(() => onSecretsHydrated(() => setEnvironments((list) => copy.hydrate(list))), [copy, setEnvironments]);

  return { environments, setEnvironments, readEnvironments, storeEnvironments, prepareRunEnvironments };
}
