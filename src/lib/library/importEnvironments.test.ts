import { beforeEach, describe, expect, it, vi } from "vitest";
import { ENVIRONMENTS_KEY, loadEnvironments, saveEnvironments, type Environment } from "../environments";
import { commitImport } from "../importCommit";
import { defaultChoice, scanText, type Resolution } from "../importFlow";
import { configureSecretStore, createFakeBackend, initSecretStore, resetSecretStoreForTests, retry, setBackend, whenFlushed, type FakeBackend } from "../secretStore";
import { newSuite } from "../testing/suites";
import { libraryStore } from "./libraryStore";

const data = new Map<string, string>();
let refused: string[] = [];
let written: string[] = [];
let keychain: FakeBackend;

const env = (id: string, name: string, token: string, host = "mine"): Environment => ({
  id, name, color: "none", isProduction: false,
  vars: [{ id: `${id}-tok`, key: "token", value: token, enabled: true, secret: true }, { id: `${id}-host`, key: "host", value: host, enabled: true }],
});
const dev = env("dev", "Dev", "tok-mine");
const UNREAD = "the system keychain could not be read";
const choices = (environments: Environment[], resolution: Resolution | null = null) =>
  scanText("workspace.json", JSON.stringify({ app: "rest-runner", version: 4, collections: [], environments, suites: [{ ...newSuite("Theirs"), id: "theirs" }], flows: [] }), "1").items.map((item) => ({ ...defaultChoice(item), resolution: item.kind === "environment" ? resolution : null }));
const shown = () => loadEnvironments().map((e) => [e.name, ...e.vars.map((v) => v.value)]);
const secretsOf = (id: string) => JSON.parse(keychain.data.get(id) ?? "{}") as Record<string, string>;

/** Starts the app again: nothing in memory, and the keychain read or locked. */
async function restart(locked: boolean) {
  await whenFlushed();
  resetSecretStoreForTests();
  setBackend(keychain);
  configureSecretStore({ retryDelaysMs: [], timeoutMs: 20 });
  keychain.failReads = locked;
  await initSecretStore();
}
const unlock = async () => {
  keychain.failReads = false;
  await retry();
  await whenFlushed();
};

beforeEach(async () => {
  data.clear();
  refused = [];
  keychain = createFakeBackend();
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k) ?? null,
    removeItem: (k: string) => void data.delete(k),
    setItem: (k: string, v: string) => {
      if (refused.includes(k)) throw new Error("full");
      written.push(k);
      data.set(k, v);
    },
  });
  await restart(false);
  saveEnvironments([dev]);
  libraryStore.update((now) => ({ projects: now.projects, collections: [], suites: [], flows: [], tools: [] }));
  await whenFlushed();
  written = [];
});

describe("environments around an import and its Undo", () => {
  it("go back to what they were where the import merged into one, also when it was edited since", async () => {
    saveEnvironments([dev, env("qa", "QA", "tok-qa")]);
    const done = await commitImport(choices([env("x", "Dev", "tok-imported", "theirs")], "merge"));
    const [merged, qa] = loadEnvironments();
    saveEnvironments([qa, {
      ...merged,
      name: "Renamed",
      vars: [...merged.vars.map((v) => v.secret ? { ...v, value: "tok-later" } : v), { id: "extra", key: "extra", value: "later", enabled: true }],
    }]);
    expect(done.undo()).toBe(true);
    await whenFlushed();
    expect(shown()).toEqual([["QA", "tok-qa", "mine"], ["Dev", "tok-mine", "mine"]]);
    expect(secretsOf("dev")).toEqual({ "dev-tok": "tok-mine" });
  });

  it("are not written when the import changes none, and one added since stays", async () => {
    const done = await commitImport(choices([]));
    expect(written).not.toContain(ENVIRONMENTS_KEY);
    saveEnvironments([...loadEnvironments(), env("new", "Added since", "tok-new")]);
    written = [];
    expect(done.undo()).toBe(true);
    expect(written).not.toContain(ENVIRONMENTS_KEY);
    expect(shown()).toEqual([["Dev", "tok-mine", "mine"], ["Added since", "tok-new", "mine"]]);
    expect(libraryStore.get().suites).toEqual([]);
  });

  it("go back only where the import changed them", async () => {
    saveEnvironments([dev, env("qa", "QA", "tok-qa"), env("old", "Old", "tok-old")]);
    const done = await commitImport(choices([env("x", "Dev", "tok-imported", "theirs"), env("y", "Theirs", "tok-theirs")], "merge"));
    expect(shown().map((e) => e[0])).toEqual(["Dev", "QA", "Old", "Theirs"]);
    expect(shown()[0]).toEqual(["Dev", "tok-imported", "theirs"]);
    // Since then: QA has a new token, Old is deleted and one is added.
    saveEnvironments([...loadEnvironments().filter((e) => e.id !== "old").map((e) => (e.id === "qa" ? env("qa", "QA", "tok-qa-2") : e)), env("new", "Added since", "tok-new")]);
    expect(done.undo()).toBe(true);
    expect(shown()).toEqual([["Dev", "tok-mine", "mine"], ["QA", "tok-qa-2", "mine"], ["Added since", "tok-new", "mine"]]);
    await whenFlushed();
    expect(secretsOf("dev")).toEqual({ "dev-tok": "tok-mine" });
    expect([...keychain.data.keys()].sort()).toEqual(["dev", "new", "qa"]);
  });

  it("keep an imported environment that was edited since", async () => {
    const done = await commitImport(choices([env("y", "Theirs", "")]));
    saveEnvironments(loadEnvironments().map((e) => (e.name === "Theirs" ? { ...e, vars: e.vars.map((v) => (v.secret ? { ...v, value: "tok-typed" } : v)) } : e)));
    expect(done.undo()).toBe(true);
    expect(shown()).toEqual([["Dev", "tok-mine", "mine"], ["Theirs", "tok-typed", "mine"]]);
  });

  it("leave everything imported when storage refuses their Undo, and can be undone later", async () => {
    const done = await commitImport(choices([env("x", "Dev", "tok-imported", "theirs")], "merge"));
    refused = [ENVIRONMENTS_KEY];
    expect(done.undo()).toBe(false);
    expect(shown()).toEqual([["Dev", "tok-imported", "theirs"]]);
    expect(libraryStore.get().suites.map((s) => s.name)).toEqual(["Theirs"]);
    await whenFlushed();
    expect(secretsOf("dev")).toEqual({ "dev-tok": "tok-imported" });
    refused = [];
    expect(done.undo()).toBe(true);
    expect(shown()).toEqual([["Dev", "tok-mine", "mine"]]);
    expect(libraryStore.get().suites).toEqual([]);
  });

  it("leave the secrets the keychain already had for an imported environment when storage refuses it", async () => {
    keychain.data.set("restored", JSON.stringify({ "restored-tok": "tok-backup", other: "tok-other" }));
    await restart(false);
    refused = [ENVIRONMENTS_KEY];
    await expect(commitImport(choices([env("restored", "Restored", "tok-imported")]))).rejects.toThrow("local storage is full");
    await whenFlushed();
    expect(secretsOf("restored")).toEqual({ "restored-tok": "tok-backup", other: "tok-other" });
  });

  it("restores an orphaned keychain item after a refused Undo is retried", async () => {
    keychain.data.set("restored", JSON.stringify({ "restored-tok": "tok-backup", other: "tok-other" }));
    await restart(false);
    const done = await commitImport(choices([env("restored", "Restored", "tok-imported")]));
    await whenFlushed();
    expect(secretsOf("restored")["restored-tok"]).toBe("tok-imported");
    refused = [ENVIRONMENTS_KEY];
    expect(done.undo()).toBe(false);
    await whenFlushed();
    expect(secretsOf("restored")["restored-tok"]).toBe("tok-imported");
    refused = [];
    expect(done.undo()).toBe(true);
    await whenFlushed();
    expect(loadEnvironments().some((e) => e.id === "restored")).toBe(false);
    expect(secretsOf("restored")).toEqual({ "restored-tok": "tok-backup", other: "tok-other" });
  });

  it("keeps later edits to an imported environment instead of restoring its orphaned item", async () => {
    keychain.data.set("restored", JSON.stringify({ "restored-tok": "tok-backup" }));
    await restart(false);
    const done = await commitImport(choices([env("restored", "Restored", "tok-imported")]));
    saveEnvironments(loadEnvironments().map((e) => e.id === "restored" ? env("restored", "Restored", "tok-later") : e));
    expect(done.undo()).toBe(true);
    await whenFlushed();
    expect(secretsOf("restored")).toEqual({ "restored-tok": "tok-later" });
  });

  it("are left as they were on disk, letter for letter, when storage refuses the import", async () => {
    const old = '[ { "id": "dev", "name": "Dev", "vars": [] } ]';
    data.set(ENVIRONMENTS_KEY, old);
    let calls = 0;
    const setItem = localStorage.setItem.bind(localStorage);
    vi.spyOn(localStorage, "setItem").mockImplementation((k, v) => {
      if (k === ENVIRONMENTS_KEY && calls++ === 0) throw new Error("full");
      setItem(k, v);
    });
    await expect(commitImport(choices([env("y", "Theirs", "")]))).rejects.toThrow("local storage is full");
    expect(data.get(ENVIRONMENTS_KEY)).toBe(old);
  });

  it("leave no imported secret in the keychain when storage refuses them", async () => {
    refused = [ENVIRONMENTS_KEY];
    await expect(commitImport(choices([env("x", "Dev", "tok-imported"), env("y", "Theirs", "tok-theirs")], "merge"))).rejects.toThrow("local storage is full");
    await whenFlushed();
    expect([...keychain.data]).toEqual([["dev", JSON.stringify({ "dev-tok": "tok-mine" })]]);
  });
});

describe("while the keychain has not been read", () => {
  it("keeps a previously stored secret when a refused import reuses its environment ID", async () => {
    keychain.data.set("restored", JSON.stringify({ "restored-tok": "tok-backup" }));
    await restart(true);
    refused = [ENVIRONMENTS_KEY];
    await expect(commitImport(choices([env("restored", "Restored", "tok-imported")]))).rejects.toThrow(UNREAD);
    await expect(commitImport(choices([env("restored", "Restored", "")]))).rejects.toThrow("local storage is full");
    await unlock();
    expect(secretsOf("restored")).toEqual({ "restored-tok": "tok-backup" });
  });

  it("reads it when the user has unlocked it, without a restart", async () => {
    await restart(true);
    keychain.failReads = false;
    const done = await commitImport(choices([env("x", "Dev", "tok-imported")], "merge"));
    expect(shown()).toEqual([["Dev", "tok-imported", "mine"]]);
    expect(done.undo()).toBe(true);
    await whenFlushed();
    expect(secretsOf("dev")).toEqual({ "dev-tok": "tok-mine" });
  });

  it("waits for it, so a failed import cannot replace a secret", async () => {
    await whenFlushed();
    resetSecretStoreForTests();
    setBackend(keychain);
    void initSecretStore();
    refused = [ENVIRONMENTS_KEY];
    await expect(commitImport(choices([env("x", "Dev", "tok-imported")], "merge"))).rejects.toThrow("local storage is full");
    await whenFlushed();
    expect(secretsOf("dev")).toEqual({ "dev-tok": "tok-mine" });
  });

  it.each<[Resolution, Environment]>([
    ["merge", env("x", "Dev", "tok-imported")],
    ["replace", env("x", "Dev", "tok-imported")],
    ["replace", { ...env("x", "Dev", ""), vars: [] }],
    ["keep-both", env("x", "Dev", "tok-imported")],
  ])("refuses to %s when that writes or removes a secret, and changes nothing", async (resolution, incoming) => {
    await restart(true);
    await expect(commitImport(choices([incoming], resolution))).rejects.toThrow(UNREAD);
    expect(written).toEqual([]);
    expect(libraryStore.get().suites).toEqual([]);
    await unlock();
    expect(shown()).toEqual([["Dev", "tok-mine", "mine"]]);
    expect(secretsOf("dev")).toEqual({ "dev-tok": "tok-mine" });
  });

  const others = () => choices([env("x", "Dev", "", "theirs"), env("y", "Theirs", "")], "merge");

  it("keeps the original secret when Undo runs during an in-flight keychain read", async () => {
    await whenFlushed();
    resetSecretStoreForTests();
    const readEnv = keychain.readEnv;
    let finishRead!: () => void;
    const pendingRead = new Promise<void>((resolve) => { finishRead = resolve; });
    setBackend({ ...keychain, readEnv: async (id) => {
      await pendingRead;
      return readEnv(id);
    } });
    configureSecretStore({ timeoutMs: 1 });
    const done = await commitImport(others());
    expect(done.undo()).toBe(true);
    finishRead();
    await retry();
    await whenFlushed();
    expect(shown()).toEqual([["Dev", "tok-mine", "mine"]]);
    expect(secretsOf("dev")).toEqual({ "dev-tok": "tok-mine" });
    expect(keychain.data.has("y")).toBe(false);
  });

  it.each(["before", "after"])("Undo keeps every secret, with the keychain read %s it", async (when) => {
    saveEnvironments([dev, env("qa", "QA", "tok-qa")]);
    await restart(true);
    const done = await commitImport(others());
    if (when === "before") await unlock();
    expect(done.undo()).toBe(true);
    if (when === "after") await unlock();
    await whenFlushed();
    expect(shown()).toEqual([["Dev", "tok-mine", "mine"], ["QA", "tok-qa", "mine"]]);
    expect(secretsOf("dev")).toEqual({ "dev-tok": "tok-mine" });
    expect(secretsOf("qa")).toEqual({ "qa-tok": "tok-qa" });
    expect(keychain.data.has("y")).toBe(false);
  });

  it("Undo brings back the secret of an environment that was deleted since", async () => {
    await restart(true);
    const done = await commitImport(others());
    saveEnvironments(loadEnvironments().filter((e) => e.name !== "Dev"));
    await unlock();
    expect(keychain.data.has("dev")).toBe(false);
    expect(done.undo()).toBe(true);
    await whenFlushed();
    expect(shown()).toEqual([["Dev", "tok-mine", "mine"]]);
    expect(secretsOf("dev")).toEqual({ "dev-tok": "tok-mine" });
  });
});

it("review: Undo preserves an unindexed orphan", async () => {
  keychain.data.set("restored", JSON.stringify({ "restored-tok": "synthetic-backup" }));
  keychain.listEnvs = async () => ["dev"];
  await restart(false);
  const done = await commitImport(choices([env("restored", "Restored", "synthetic-import")]));
  expect(done.undo()).toBe(true);
  await whenFlushed();
  expect(secretsOf("restored")).toEqual({ "restored-tok": "synthetic-backup" });
});

it("refuses an import when an incoming keychain item cannot be read, then permits retry", async () => {
  keychain.data.set("restored", JSON.stringify({ "restored-tok": "synthetic-backup" }));
  keychain.listEnvs = async () => ["dev"];
  await restart(false);
  keychain.failReads = true;
  await expect(commitImport(choices([env("restored", "Restored", "synthetic-import")]))).rejects.toThrow(UNREAD);
  expect(loadEnvironments().map((e) => e.id)).toEqual(["dev"]);
  expect(secretsOf("restored")).toEqual({ "restored-tok": "synthetic-backup" });
  keychain.failReads = false;
  const done = await commitImport(choices([env("restored", "Restored", "synthetic-import")]));
  refused = [ENVIRONMENTS_KEY];
  expect(done.undo()).toBe(false);
  refused = [];
  expect(done.undo()).toBe(true);
  await whenFlushed();
  expect(secretsOf("restored")).toEqual({ "restored-tok": "synthetic-backup" });
});

it("keeps later edits to an imported environment with an unindexed orphan", async () => {
  keychain.data.set("restored", JSON.stringify({ "restored-tok": "synthetic-backup" }));
  keychain.listEnvs = async () => ["dev"];
  await restart(false);
  const done = await commitImport(choices([env("restored", "Restored", "synthetic-import")]));
  saveEnvironments(loadEnvironments().map((e) => e.id === "restored" ? env("restored", "Restored", "synthetic-later") : e));
  expect(done.undo()).toBe(true);
  await whenFlushed();
  expect(secretsOf("restored")).toEqual({ "restored-tok": "synthetic-later" });
});

it.each(["before", "after"])("preserves an unindexed orphan when Undo is %s unlocking the keychain", async (when) => {
  keychain.data.set("restored", JSON.stringify({ "restored-tok": "synthetic-backup" }));
  keychain.listEnvs = async () => ["dev"];
  await restart(true);
  const done = await commitImport(choices([env("restored", "Restored", "")]));
  if (when === "after") await unlock();
  expect(done.undo()).toBe(true);
  if (when === "before") await unlock();
  await whenFlushed();
  expect(secretsOf("restored")).toEqual({ "restored-tok": "synthetic-backup" });
});

it("review: preserves workspace edits made while incoming keychain read waits", async () => {
  let release!: () => void;
  let started!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  const entered = new Promise<void>((resolve) => { started = resolve; });
  const read = keychain.readEnv.bind(keychain);
  keychain.readEnv = async (id) => { if (id === "restored") { started(); await waiting; } return read(id); };
  configureSecretStore({ timeoutMs: 2000 });
  const importing = commitImport(choices([env("restored", "Restored", "synthetic-import")]));
  await entered;
  saveEnvironments([...loadEnvironments(), env("concurrent", "Concurrent", "synthetic-later")]);
  release();
  const done = await importing;
  expect(loadEnvironments().map((e) => e.id)).toContain("concurrent");
  expect(done.undo()).toBe(true);
  expect(loadEnvironments().map((e) => e.id)).toEqual(["dev", "concurrent"]);
});

it("refuses a new name clash introduced while an incoming read waits", async () => {
  let release!: () => void;
  let started!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  const entered = new Promise<void>((resolve) => { started = resolve; });
  const read = keychain.readEnv.bind(keychain);
  keychain.readEnv = async (id) => { if (id === "restored") { started(); await waiting; } return read(id); };
  configureSecretStore({ timeoutMs: 2000 });
  const importing = commitImport(choices([env("restored", "Restored", "synthetic-import")]));
  await entered;
  saveEnvironments([...loadEnvironments(), env("concurrent", "Restored", "synthetic-later")]);
  release();
  await expect(importing).rejects.toThrow("Resolve every name clash");
  expect(loadEnvironments().map((e) => e.id)).toEqual(["dev", "concurrent"]);
  expect(libraryStore.get().suites).toEqual([]);
});

it("review: rejects a timed out incoming read without altering stored data", async () => {
  keychain.data.set("restored", JSON.stringify({ "restored-tok": "synthetic-backup" }));
  keychain.listEnvs = async () => ["dev"];
  await restart(false);
  const read = keychain.readEnv.bind(keychain);
  keychain.readEnv = async (id) => id === "restored" ? new Promise<string | null>(() => {}) : read(id);
  await expect(commitImport(choices([env("restored", "Restored", "synthetic-import")]))).rejects.toThrow(UNREAD);
  expect(loadEnvironments().map((e) => e.id)).toEqual(["dev"]);
  expect(secretsOf("restored")).toEqual({ "restored-tok": "synthetic-backup" });
});

it("review: a later incoming read failure leaves every orphan intact and permits retry", async () => {
  keychain.data.set("first", JSON.stringify({ "first-tok": "synthetic-first" }));
  keychain.data.set("second", JSON.stringify({ "second-tok": "synthetic-second" }));
  keychain.listEnvs = async () => ["dev"];
  await restart(false);
  const read = keychain.readEnv.bind(keychain);
  keychain.readEnv = async (id) => { if (id === "second") throw new Error("denied"); return read(id); };
  const incoming = choices([env("first", "First", "synthetic-import-first"), env("second", "Second", "synthetic-import-second")]);
  await expect(commitImport(incoming)).rejects.toThrow(UNREAD);
  await whenFlushed();
  expect(loadEnvironments().map((e) => e.id)).toEqual(["dev"]);
  expect(secretsOf("first")).toEqual({ "first-tok": "synthetic-first" });
  expect(secretsOf("second")).toEqual({ "second-tok": "synthetic-second" });
  keychain.readEnv = read;
  const done = await commitImport(incoming);
  expect(done.undo()).toBe(true);
  await whenFlushed();
  expect(secretsOf("first")).toEqual({ "first-tok": "synthetic-first" });
  expect(secretsOf("second")).toEqual({ "second-tok": "synthetic-second" });
});
