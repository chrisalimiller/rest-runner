/**
 * Each section holds its own list of environments. A write never puts that whole list over storage: it applies
 * what changed in the section since it last read or stored them, by id, to what is stored now.
 */
import { loadEnvironments, mergeHydrated, saveEnvironments, type Environment } from "./environments";

const sortKeys = (_key: string, value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value;
const same = (a: unknown, b: unknown) => JSON.stringify(a, sortKeys) === JSON.stringify(b, sortKeys);

/** Field by field: what changed here wins, everything else is as stored. */
function mergeFields<T extends object>(base: T, mine: T, stored: T): T {
  const out = { ...stored } as Record<string, unknown>;
  for (const key of new Set([...Object.keys(base), ...Object.keys(mine)])) {
    const now = (mine as Record<string, unknown>)[key];
    if (!same(now, (base as Record<string, unknown>)[key])) out[key] = now;
  }
  return out as T;
}

/** Additions and removals by id. Something edited here stays even if it was removed from storage. */
function mergeById<T extends { id: string }>(base: readonly T[], mine: readonly T[], stored: readonly T[], both: (base: T, mine: T, stored: T) => T): T[] {
  if (same(base, stored)) return mine as T[];
  const before = new Map(base.map((x) => [x.id, x]));
  const here = new Map(mine.map((x) => [x.id, x]));
  const out: T[] = [];
  for (const theirs of stored) {
    const was = before.get(theirs.id);
    const now = here.get(theirs.id);
    if (now) out.push(was ? both(was, now, theirs) : now);
    else if (!was) out.push(theirs);
  }
  // What only this section has goes back in after the same neighbour.
  const there = new Set(stored.map((x) => x.id));
  mine.forEach((now, i) => {
    const was = before.get(now.id);
    if (there.has(now.id) || (was && same(was, now))) return;
    let at = 0;
    for (let j = i - 1; j >= 0 && at === 0; j--) at = out.findIndex((x) => x.id === mine[j].id) + 1;
    out.splice(at, 0, now);
  });
  return out;
}

export function mergeEnvironments(base: readonly Environment[], mine: readonly Environment[], stored: readonly Environment[]): Environment[] {
  return mergeById(base, mine, stored, (b, m, s) => ({ ...mergeFields(b, m, s), vars: mergeById(b.vars, m.vars, s.vars, mergeFields) }));
}

/**
 * The keychain takes a secret even when local storage refuses the rest. Such a value is still waiting to be
 * stored, so the base keeps the old one and the edit stays this section's.
 */
function keepSecretsPending(stored: Environment[], base: readonly Environment[], mine: readonly Environment[]): Environment[] {
  return stored.map((env) => ({
    ...env,
    vars: env.vars.map((v) => {
      const was = base.find((e) => e.id === env.id)?.vars.find((x) => x.id === v.id);
      const now = mine.find((e) => e.id === env.id)?.vars.find((x) => x.id === v.id);
      return v.secret && was && now && now.value !== was.value ? { ...v, value: was.value } : v;
    }),
  }));
}

/** What one section last read or stored. */
export class EnvironmentCopy {
  private base: Environment[] = [];

  read(): Environment[] {
    this.base = loadEnvironments();
    return this.base;
  }

  /** The keychain has been read: fill in blank secrets, in the list on screen and in the base alike. */
  hydrate(mine: Environment[]): Environment[] {
    const fresh = loadEnvironments();
    this.base = mergeHydrated(this.base, fresh);
    return mergeHydrated(mine, fresh);
  }

  /** Applies this section's changes to storage. `list` is what to show, whether or not storage took it. */
  write(mine: Environment[]): { saved: boolean; list: Environment[] } {
    const stored = loadEnvironments();
    const merged = mergeEnvironments(this.base, mine, stored);
    const list = same(merged, mine) ? mine : merged;
    const saved = saveEnvironments(list);
    this.base = saved ? list : keepSecretsPending(stored, this.base, mine);
    return { saved, list };
  }
}
