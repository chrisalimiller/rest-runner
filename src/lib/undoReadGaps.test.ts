// Orders found by the second review of the shell and dialogs pull request in which Undo, used before the keychain
// was read, gives a blank secret back. They fail until `review2-pr5/suggested-fixes.patch` or another fix is applied.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EnvironmentCopy } from "./environmentSync";
import { onSecretsHydrated, type Environment } from "./environments";
import { deleteEnvironment, deleteVariable, type UndoableDelete } from "./envUndo";
import { configureSecretStore, createFakeBackend, initSecretStore, resetSecretStoreForTests, retry, setBackend, whenFlushed, type FakeBackend } from "./secretStore";

const KEY = "rest-runner.environments";
const secrets = { dev: { tok: "synthetic-dev" }, prod: { tok: "synthetic-prod" } };
const env = (id: string): Environment => ({ id, name: id, color: "none", isProduction: false, vars: [{ id: "tok", key: "token", value: "", enabled: true, secret: true }] });
let full = false;
let keychain: FakeBackend;

beforeEach(() => {
  full = false;
  const disk = new Map([[KEY, JSON.stringify([env("dev"), env("prod")])]]);
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => disk.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full) throw new DOMException("full", "QuotaExceededError");
      disk.set(k, v);
    },
  });
  resetSecretStoreForTests();
  keychain = createFakeBackend();
  for (const [id, vars] of Object.entries(secrets)) keychain.data.set(id, JSON.stringify(vars));
  setBackend(keychain);
  configureSecretStore({ retryDelaysMs: [], repumpDelaysMs: [5], timeoutMs: 20 });
});
afterEach(() => vi.unstubAllGlobals());

/** The list one section shows, kept as `useEnvironments` keeps it. */
function section() {
  const copy = new EnvironmentCopy();
  let list = copy.read();
  const store = (next: Environment[]) => void (list = copy.write(next).list);
  onSecretsHydrated(() => store(copy.hydrate(list)));
  return {
    list: () => list,
    store,
    undo: (deleted: UndoableDelete) => store(deleted.undo(list) ?? list),
    token: () => list.find((e) => e.id === "dev")?.vars.find((v) => v.id === "tok")?.value,
  };
}
const inKeychain = () => Object.fromEntries([...keychain.data].map(([id, json]) => [id, JSON.parse(json)]));

for (const [what, remove] of [
  ["an environment", (list: Environment[]) => deleteEnvironment(list, "dev")!],
  ["a variable", (list: Environment[]) => deleteVariable(list, "dev", "tok")!],
] as const)
  it(`Undo of ${what} while storage is full and the keychain is unread keeps the secret`, async () => {
    keychain.failReads = true;
    await initSecretStore();
    const requests = section();
    const deleted = remove(requests.list());
    requests.store(deleted.environments);
    full = true;
    requests.undo(deleted);
    keychain.failReads = false;
    await retry();
    await whenFlushed();
    full = false;
    requests.store(requests.list());
    await whenFlushed();
    expect(requests.token(), "on screen").toBe("synthetic-dev");
    expect(inKeychain()).toEqual(secrets);
  });

it.each([false, true])("Undo of an environment during an incomplete keychain index read keeps the secret (storage full: %s)", async (storageFull) => {
  keychain.failReads = true;
  await initSecretStore();
  const requests = section();
  const deleted = deleteEnvironment(requests.list(), "dev")!;
  requests.store(deleted.environments);
  keychain.failReads = false;
  let answer = () => {};
  const asked = new Promise<void>((go) => {
    keychain.listEnvs = () => {
      go();
      return new Promise((done) => (answer = () => done(["prod"])));
    };
  });
  const reading = retry();
  await asked;
  full = storageFull;
  requests.undo(deleted);
  answer();
  await reading;
  await whenFlushed();
  expect(requests.token(), "on screen").toBe("synthetic-dev");
  expect(inKeychain()).toEqual(secrets);
});

it.each(["environment", "variable"] as const)("repeated %s deletes and restores during a partial read keep the secret", async (what) => {
  keychain.failReads = true;
  await initSecretStore();
  const requests = section();
  const remove = () => what === "environment"
    ? deleteEnvironment(requests.list(), "dev")!
    : deleteVariable(requests.list(), "dev", "tok")!;
  const first = remove();
  requests.store(first.environments);
  keychain.failReads = false;
  let answer = () => {};
  const asked = new Promise<void>((go) => {
    keychain.listEnvs = () => {
      go();
      return new Promise((done) => (answer = () => done(["prod"])));
    };
  });
  const reading = retry();
  await asked;
  full = true;
  requests.undo(first);
  const second = remove();
  requests.store(second.environments);
  requests.undo(second);
  answer();
  await reading;
  await whenFlushed();
  expect(requests.token(), "on screen").toBe("synthetic-dev");
  expect(inKeychain()).toEqual(secrets);
});
