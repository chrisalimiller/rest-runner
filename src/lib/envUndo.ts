import { removeVar, restoreVar } from "./envVars";
import type { Environment } from "./environments";
import { holdSecrets, keepSecrets, type HeldSecrets } from "./secretStore";
import type { KeyValue } from "./types";

/** A delete in the Environments dialog, held until its Undo is used or runs out. In memory only. */
export interface UndoableDelete {
  environments: Environment[];
  /** The list with the deleted thing back, or null when it could not be put back into it and the Undo stays. */
  undo: (current: Environment[]) => Environment[] | null;
  /** The Undo is gone: forget what was kept for it. */
  expire: () => void;
}

/** Deleted environments that can still come back, so that an older variable Undo has somewhere to put its row. */
const deletedEnvs = new Map<string, { env: Environment }>();

/** A secret deleted before the keychain was read is blank in its row: fill it from what the first load kept. */
const withSecret = (row: KeyValue, held: HeldSecrets): KeyValue =>
  row.secret && row.value === "" && held.get(row.id) !== "" ? { ...row, value: held.get(row.id) } : row;

export function deleteEnvironment(envs: readonly Environment[], envId: string): UndoableDelete | null {
  const index = envs.findIndex((e) => e.id === envId);
  if (index === -1) return null;
  const entry = { env: envs[index] };
  deletedEnvs.set(envId, entry);
  const secrets = holdSecrets(envId);
  const expire = () => {
    if (deletedEnvs.get(envId) === entry) deletedEnvs.delete(envId);
    secrets.release();
  };
  return {
    environments: envs.filter((e) => e.id !== envId),
    expire,
    undo: (current) => {
      const env = { ...entry.env, vars: entry.env.vars.map((v) => withSecret(v, secrets)) };
      expire();
      if (current.some((e) => e.id === envId)) return current;
      keepSecrets(envId, env.vars.filter((v) => v.secret).map((v) => v.id));
      return [...current.slice(0, index), env, ...current.slice(index)];
    },
  };
}

export function deleteVariable(envs: readonly Environment[], envId: string, rowId: string): UndoableDelete | null {
  const out = removeVar(envs, envId, rowId);
  if (!out) return null;
  const secrets = holdSecrets(envId, rowId);
  return {
    environments: out.environments,
    expire: secrets.release,
    undo: (current) => {
      const removed = { ...out.removed, row: withSecret(out.removed.row, secrets) };
      if (current.some((e) => e.id === envId)) {
        secrets.release();
        if (removed.row.secret) keepSecrets(envId, [rowId]);
        return restoreVar(current, removed);
      }
      // Its environment was deleted too. The row goes into the copy that Undo would bring back, and this one stays.
      const entry = deletedEnvs.get(envId);
      if (entry) entry.env = restoreVar([entry.env], removed)[0];
      return null;
    },
  };
}
