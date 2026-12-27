import { useSyncExternalStore } from "react";
import { getEnvironments, prepareRunEnvironments, readEnvironments, setEnvironments, storeEnvironments, subscribeEnvironments } from "../lib/environmentStore";

export type { EnvironmentsChange } from "../lib/environmentStore";

export function useEnvironments() {
  const environments = useSyncExternalStore(subscribeEnvironments, getEnvironments);
  return { environments, setEnvironments, readEnvironments, storeEnvironments, prepareRunEnvironments };
}
