import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadEnvironments, saveEnvironments, type Environment } from "./environments";
import { removeVar, restoreVar } from "./envVars";
import { configureSecretStore, createFakeBackend, initSecretStore, resetSecretStoreForTests, retry, setBackend, whenFlushed, type FakeBackend } from "./secretStore";

const SECRET = "synthetic-token";
const data = new Map<string, string>();
const written: string[] = [];
let keychain: FakeBackend;

const environment: Environment = {
  id: "dev",
  name: "Dev",
  color: "none",
  isProduction: false,
  vars: [
    { id: "host", key: "host", value: "api.example.test", enabled: true },
    { id: "tok", key: "token", value: SECRET, enabled: true, secret: true },
    { id: "size", key: "pageSize", value: "25", enabled: true },
    { id: "blank", key: "", value: "", enabled: true },
  ],
};

beforeEach(() => {
  data.clear();
  written.length = 0;
  resetSecretStoreForTests();
  keychain = createFakeBackend();
  setBackend(keychain);
  configureSecretStore({ retryDelaysMs: [], timeoutMs: 1000 });
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      written.push(v);
      data.set(k, v);
    },
  });
});

/** Deletes the secret variable, saves, undoes, saves. */
function deleteAndUndo() {
  const list = loadEnvironments();
  const out = removeVar(list, "dev", "tok")!;
  saveEnvironments(out.environments);
  const back = restoreVar(out.environments, out.removed);
  saveEnvironments(back);
  return back;
}

describe("Undo of a deleted secret variable", () => {
  it("puts the value back in the keychain and never in local storage", async () => {
    await initSecretStore();
    saveEnvironments([environment]);
    await whenFlushed();
    written.length = 0;

    const back = deleteAndUndo();
    await whenFlushed();

    expect(back[0].vars.map((v) => v.id)).toEqual(["host", "tok", "size", "blank"]);
    expect(JSON.parse(keychain.data.get("dev")!)).toEqual({ tok: SECRET });
    expect(written.join()).not.toContain(SECRET);
  });

  it("keeps the stored value when the keychain has not been read yet", async () => {
    keychain.data.set("dev", JSON.stringify({ tok: SECRET }));
    data.set("rest-runner.environments", JSON.stringify([{ ...environment, vars: environment.vars.map((v) => (v.secret ? { ...v, value: "" } : v)) }]));
    keychain.failReads = true;
    await initSecretStore();

    deleteAndUndo();
    keychain.failReads = false;
    await retry();
    await whenFlushed();

    expect(JSON.parse(keychain.data.get("dev")!)).toEqual({ tok: SECRET });
    expect(loadEnvironments()[0].vars[1].value).toBe(SECRET);
  });
});
