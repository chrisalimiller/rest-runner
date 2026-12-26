import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EnvironmentCopy } from "./environmentSync";
import { onSecretsHydrated, type Environment } from "./environments";
import { deleteEnvironment, deleteVariable, type UndoableDelete } from "./envUndo";
import { configureSecretStore, createFakeBackend, initSecretStore, isHydrated, resetSecretStoreForTests, retry, setBackend, whenFlushed, type FakeBackend } from "./secretStore";
import type { KeyValue } from "./types";

// Random orders of delete, Undo, Undo running out, a slow or refusing keychain, Retry, new environments and edits,
// through the code the Environments dialog runs. After each step the list on screen and local storage, and at the end
// the keychain, are compared with what a person expects. SECRETS_RUNS and SECRETS_SEED run more or other orders.
// SECRETS_FULL=1 also lets local storage fill up; that finds orders which lose a secret or leave one behind.
const RUNS = Number(process.env.SECRETS_RUNS ?? 300);
const STEPS = 25;
const KEY = "rest-runner.environments";
const MAX_SHOWN = 4;

const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

interface Notice {
  text: string;
  envId: string;
  /** What the person expects back. */
  env?: Environment;
  row?: KeyValue;
  undo: () => boolean;
  expire: () => void;
}

async function walk(seed: number) {
  const next = random(seed);
  const chance = (p: number) => next() < p;
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)];
  const log: string[] = [];

  const secretsMade: string[] = [];
  const made = (name: string) => {
    const value = `synthetic-${seed}-${name}-${secretsMade.length}`;
    secretsMade.push(value);
    return value;
  };
  const row = (id: string, value: string, secret = false): KeyValue => ({ id, key: id, value, enabled: true, ...(secret ? { secret: true } : {}) });

  /** What the person believes they have. */
  let expected: Environment[] = ["dev", "test", "prod"].map((id) => ({
    id, name: id, color: "none", isProduction: false,
    // Copies of an environment share the ids of their rows.
    vars: [row("host", "api.example.test"), row("tok", made(`${id}-tok`), true), row("key", made(`${id}-key`), true)],
  }));

  const disk = new Map<string, string>();
  let full = false;
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => disk.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full) throw new DOMException("full", "QuotaExceededError");
      disk.set(k, v);
    },
  });
  resetSecretStoreForTests();
  const keychain: FakeBackend = createFakeBackend();
  const indexed = chance(0.8);
  if (!indexed) keychain.listEnvs = async () => [];
  let slow = chance(0.4);
  const waiting: (() => void)[] = [];
  const read = keychain.readEnv;
  keychain.readEnv = async (id) => {
    if (slow) await new Promise<void>((go) => waiting.push(go));
    return read(id);
  };
  const write = keychain.writeEnv;
  keychain.writeEnv = async (id, json) => {
    await new Promise((r) => setTimeout(r, 3));
    return write(id, json);
  };
  const del = keychain.deleteEnv;
  keychain.deleteEnv = async (id) => {
    await new Promise((r) => setTimeout(r, 3));
    return del(id);
  };
  keychain.failReads = chance(0.6);
  setBackend(keychain);
  configureSecretStore({ retryDelaysMs: [5], repumpDelaysMs: [20], timeoutMs: 30 });
  for (const e of expected) keychain.data.set(e.id, JSON.stringify(Object.fromEntries(e.vars.filter((v) => v.secret).map((v) => [v.id, v.value]))));
  disk.set(KEY, JSON.stringify(expected.map((e) => ({ ...e, vars: e.vars.map((v) => (v.secret ? { ...v, value: "" } : v)) }))));

  void initSecretStore();
  await vi.advanceTimersByTimeAsync(40);

  // As `useEnvironments` does it in Requests.
  const copy = new EnvironmentCopy();
  let list = copy.read();
  const stop = onSecretsHydrated(() => {
    list = copy.hydrate(list);
    store();
  });
  function store() {
    list = copy.write(list).list;
  }
  const onChange = (change: Environment[] | ((now: Environment[]) => Environment[])) => {
    list = typeof change === "function" ? change(list) : change;
    store();
  };

  // As ToastProvider does it.
  let notices: Notice[] = [];
  const offer = (text: string, deleted: UndoableDelete, what: Pick<Notice, "envId" | "env" | "row">) => {
    const kept = notices.slice(1 - MAX_SHOWN);
    for (const out of notices.slice(0, notices.length - kept.length)) out.expire();
    notices = [
      ...kept,
      {
        ...what,
        text,
        expire: deleted.expire,
        undo: () => {
          let done = false;
          onChange((now) => {
            const back = deleted.undo(now);
            done = back !== null;
            return back ?? now;
          });
          return done;
        },
      },
    ];
  };
  const drop = (n: Notice) => (notices = notices.filter((x) => x !== n));

  const steps: Record<string, () => void | Promise<void>> = {
    "delete a variable": () => {
      const env = pick(expected.filter((e) => e.vars.length));
      const target = env && pick(env.vars);
      if (!target) return;
      const deleted = deleteVariable(list, env.id, target.id)!;
      onChange(deleted.environments);
      log.push(`delete ${env.id}.${target.id}`);
      offer(`${env.id}.${target.id}`, deleted, { envId: env.id, row: target });
      expected = expected.map((e) => (e === env ? { ...e, vars: e.vars.filter((v) => v !== target) } : e));
    },
    "delete an environment": () => {
      const env = pick(expected);
      if (!env) return;
      const deleted = deleteEnvironment(list, env.id)!;
      onChange(deleted.environments);
      log.push(`delete ${env.id}`);
      offer(env.id, deleted, { envId: env.id, env });
      expected = expected.filter((e) => e !== env);
    },
    undo: () => {
      const n = pick(notices);
      if (!n) return;
      const done = n.undo();
      log.push(`undo ${n.text}: ${done}`);
      if (n.env) {
        expect(done, "an environment's Undo always works").toBe(true);
        drop(n);
        expected = [...expected, n.env];
        return;
      }
      const there = expected.some((e) => e.id === n.envId);
      expect(done, "a variable's Undo works when its environment is there").toBe(there);
      const put = (e: Environment) => (e.vars.some((v) => v.id === n.row!.id) ? e : { ...e, vars: [...e.vars, n.row!] });
      if (there) {
        drop(n);
        expected = expected.map((e) => (e.id === n.envId ? put(e) : e));
      } else for (const other of notices) if (other.env?.id === n.envId) other.env = put(other.env);
    },
    "let an Undo run out": () => {
      const n = pick(notices);
      if (!n) return;
      log.push(`run out ${n.text}`);
      n.expire();
      drop(n);
    },
    retry: () => {
      log.push("retry");
      void retry();
    },
    "keychain reads": () => {
      if (chance(0.5)) {
        keychain.failReads = !keychain.failReads;
        log.push(`reads ${keychain.failReads ? "refused" : "work"}`);
      } else {
        slow = !slow;
        log.push(slow ? "slow" : "answers");
        if (!slow) waiting.splice(0).forEach((go) => go());
      }
    },
    "keychain writes": () => {
      keychain.failWrites = !keychain.failWrites;
      log.push(`writes ${keychain.failWrites ? "refused" : "work"}`);
    },
    storage: () => {
      if (!process.env.SECRETS_FULL) return;
      full = !full;
      log.push(full ? "storage full" : "storage has room");
      if (!full) store();
    },
    "new environment": () => {
      const id = `new${secretsMade.length}`;
      const env: Environment = { id, name: id, color: "none", isProduction: false, vars: [row("tok", made(`${id}-tok`), true)] };
      log.push(`add ${id}`);
      onChange([...list, structuredClone(env)]);
      expected = [...expected, env];
    },
    "edit a secret": () => {
      if (!isHydrated()) return; // the field is read-only until then
      const env = pick(expected.filter((e) => e.vars.some((v) => v.secret)));
      if (!env) return;
      const target = pick(env.vars.filter((v) => v.secret));
      const value = chance(0.2) ? "" : made(`${env.id}-${target.id}-edited`);
      log.push(`edit ${env.id}.${target.id}`);
      const edit = (e: Environment) => (e.id === env.id ? { ...e, vars: e.vars.map((v) => (v.id === target.id ? { ...v, value } : v)) } : e);
      onChange(list.map(edit));
      expected = expected.map(edit);
    },
    wait: async () => {
      const ms = pick([0, 1, 4, 12, 40]);
      log.push(`wait ${ms}`);
      await vi.advanceTimersByTimeAsync(ms);
    },
  };

  const shape = (envs: readonly Environment[], values: boolean) =>
    Object.fromEntries([...envs].sort((a, b) => a.id.localeCompare(b.id)).map((e) => [e.id, Object.fromEntries(e.vars.filter((v) => v.key !== "").sort((a, b) => a.id.localeCompare(b.id)).map((v) => [v.id, v.secret && !values ? "(secret)" : v.value]))]));
  const check = () => {
    const [seen, wanted] = [shape(list, isHydrated()), shape(expected, isHydrated())];
    expect(seen, `on screen ${JSON.stringify(seen)}, expected ${JSON.stringify(wanted)}`).toEqual(wanted);
    const text = [...disk.values()].join();
    expect(secretsMade.filter((s) => text.includes(s)), "secrets in local storage").toEqual([]);
  };

  try {
    const names = Object.keys(steps);
    for (let i = 0; i < STEPS; i++) {
      // Deletes and Undo most of the time.
      await steps[chance(0.55) ? pick(["delete a variable", "delete an environment", "undo", "undo", "wait"]) : pick(names)]();
      check();
    }
    log.push("settle");
    full = false;
    slow = false;
    waiting.splice(0).forEach((go) => go());
    keychain.failReads = keychain.failWrites = false;
    store();
    // A read that was already failing ends first, so this Retry starts a new one.
    await vi.advanceTimersByTimeAsync(50);
    void retry();
    await vi.advanceTimersByTimeAsync(200);
    await whenFlushed();
    check();
    expect(isHydrated()).toBe(true);
    const secretsOf = (e: Environment) => Object.fromEntries(e.vars.filter((v) => v.secret && v.value !== "").map((v) => [v.id, v.value]));
    const kept = Object.fromEntries([...keychain.data].map(([id, json]) => [id, JSON.parse(json)]).filter(([, vars]) => Object.values(vars).some((v) => v !== "")));
    const due = Object.fromEntries(expected.map((e) => [e.id, secretsOf(e)] as const).filter(([, vars]) => Object.keys(vars).length));
    expect(kept, `in the keychain ${JSON.stringify(kept)}, expected ${JSON.stringify(due)}`).toEqual(due);
    expect(shape(JSON.parse(disk.get(KEY)!), false), "in local storage").toEqual(shape(expected, false));
  } catch (e) {
    throw new Error(`seed ${seed}, index ${indexed ? "whole" : "empty"}: ${log.join("; ")}\n${(e as Error).message}`);
  } finally {
    stop();
  }
}

it("no order of deletes, Undo and keychain trouble loses a secret, brings one back or writes it to local storage", async () => {
  const from = Number(process.env.SECRETS_SEED ?? 1);
  const failures: string[] = [];
  for (let seed = from; seed < from + RUNS; seed++) {
    try {
      await walk(seed);
    } catch (e) {
      failures.push((e as Error).message);
    }
  }
  if (failures.length) throw new Error(`${failures.length} of ${RUNS} failed. Shortest:\n${failures.sort((a, b) => a.length - b.length).slice(0, 3).join("\n\n")}`);
}, 600_000);
