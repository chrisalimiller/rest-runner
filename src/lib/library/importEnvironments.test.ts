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
  libraryStore.update(() => ({ collections: [], suites: [], flows: [], tools: [] }));
  await whenFlushed();
  written = [];
});

describe("environments around an import and its Undo", () => {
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
    refused = [];
    expect(done.undo()).toBe(true);
    expect(shown()).toEqual([["Dev", "tok-mine", "mine"]]);
    expect(libraryStore.get().suites).toEqual([]);
  });

  it("leave no imported secret in the keychain when storage refuses them", async () => {
    refused = [ENVIRONMENTS_KEY];
    await expect(commitImport(choices([env("x", "Dev", "tok-imported"), env("y", "Theirs", "tok-theirs")], "merge"))).rejects.toThrow("local storage is full");
    await whenFlushed();
    expect([...keychain.data]).toEqual([["dev", JSON.stringify({ "dev-tok": "tok-mine" })]]);
  });
});

describe("while the keychain has not been read", () => {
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

  it.each(["merge", "replace"] as const)("refuses a %s that would lose a secret, and changes nothing", async (resolution) => {
    await restart(true);
    await expect(commitImport(choices([env("x", "Dev", "tok-imported")], resolution))).rejects.toThrow(/the keychain has not been read, and "token" in the environment "Dev"/);
    expect(written).toEqual([]);
    expect(libraryStore.get().suites).toEqual([]);
    await unlock();
    expect(shown()).toEqual([["Dev", "tok-mine", "mine"]]);
    expect(secretsOf("dev")).toEqual({ "dev-tok": "tok-mine" });
  });

  const others = () => choices([env("x", "Dev", "", "theirs"), env("y", "Theirs", "tok-theirs")], "merge");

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
