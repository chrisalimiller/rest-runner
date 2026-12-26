import { beforeEach, describe, expect, it, vi } from "vitest";
import { EnvironmentCopy } from "./environmentSync";
import { onSecretsHydrated, type Environment } from "./environments";
import { removeVar, restoreVar } from "./envVars";
import { configureSecretStore, createFakeBackend, initSecretStore, resetSecretStoreForTests, retry, setBackend, status, whenFlushed, type FakeBackend } from "./secretStore";

// Undo of a deleted secret variable or environment, driven the way the app does it: one section's list, written
// through its EnvironmentCopy, filled in when the keychain is read.
const KEY = "rest-runner.environments";
const SECRET = "synthetic-token";
let data: Map<string, string>;
let keychain: FakeBackend;

const stored = (): Environment[] => [
  { id: "dev", name: "Dev", color: "none", isProduction: false, vars: [
    { id: "host", key: "host", value: "api.example.test", enabled: true },
    { id: "tok", key: "token", value: "", enabled: true, secret: true },
    { id: "blank", key: "", value: "", enabled: true },
  ] },
  { id: "other", name: "Other", color: "none", isProduction: false, vars: [{ id: "x", key: "x", value: "1", enabled: true }] },
];

beforeEach(() => {
  data = new Map([[KEY, JSON.stringify(stored())]]);
  resetSecretStoreForTests();
  keychain = createFakeBackend();
  keychain.data.set("dev", JSON.stringify({ tok: SECRET }));
  setBackend(keychain);
  configureSecretStore({ retryDelaysMs: [], repumpDelaysMs: [5], timeoutMs: 20 });
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) });
});

/** A section's list, as `useEnvironments` keeps it. */
function section() {
  const copy = new EnvironmentCopy();
  let list = copy.read();
  const store = (next: Environment[]) => {
    list = copy.write(next).list;
  };
  onSecretsHydrated(() => {
    list = copy.hydrate(list);
  });
  return { list: () => list, store };
}
type Section = ReturnType<typeof section>;

const deletes: Record<string, (s: Section) => () => void> = {
  "a variable": (s) => {
    const out = removeVar(s.list(), "dev", "tok")!;
    s.store(out.environments);
    return () => s.store(restoreVar(s.list(), out.removed));
  },
  "an environment": (s) => {
    const env = s.list()[0];
    s.store(s.list().slice(1));
    return () => s.store([env, ...s.list()]);
  },
};
const inKeychain = () => JSON.parse(keychain.data.get("dev") ?? "null");
const shown = (s: Section) => s.list().find((e) => e.id === "dev")?.vars.find((v) => v.id === "tok")?.value;

for (const [what, del] of Object.entries(deletes)) {
  describe(`Undo of ${what}`, () => {
    it("before the keychain is read keeps the secret", async () => {
      keychain.failReads = true;
      await initSecretStore();
      const s = section();
      const undo = del(s);
      undo();
      keychain.failReads = false;
      await retry();
      await whenFlushed();
      expect(inKeychain()).toEqual({ tok: SECRET });
      expect(shown(s)).toBe(SECRET);
    });

    it("while the keychain is being read keeps the secret", async () => {
      let release = () => {};
      const read = keychain.readEnv;
      keychain.readEnv = async (id) => {
        await new Promise<void>((r) => (release = r));
        return read(id);
      };
      const started = initSecretStore();
      await new Promise((r) => setTimeout(r, 1)); // reading, and held
      const s = section();
      const undo = del(s);
      undo();
      keychain.readEnv = read;
      release();
      await started;
      await vi.waitFor(() => expect(status()).toBe("ready"));
      await whenFlushed();
      expect(inKeychain()).toEqual({ tok: SECRET });
      expect(shown(s)).toBe(SECRET);
    });

    // Fails until the secret survives a keychain read between the delete and its Undo.
    it("after the keychain was read in between keeps the secret", async () => {
      keychain.failReads = true;
      await initSecretStore();
      const s = section();
      const undo = del(s);
      keychain.failReads = false;
      await retry();
      await whenFlushed();
      undo();
      await whenFlushed();
      expect(shown(s)).toBe(SECRET);
      expect(inKeychain()).toEqual({ tok: SECRET });
    });

    it("while the keychain refuses writes keeps the secret, once it takes them again", async () => {
      await initSecretStore();
      const s = section();
      expect(shown(s)).toBe(SECRET);
      keychain.failWrites = true;
      const undo = del(s);
      await whenFlushed();
      expect(status()).toBe("unsaved");
      undo();
      await whenFlushed();
      expect(shown(s)).toBe(SECRET);
      keychain.failWrites = false;
      await retry();
      await whenFlushed();
      expect(inKeychain()).toEqual({ tok: SECRET });
      expect([...data.values()].join()).not.toContain(SECRET);
    });
  });
}

it("Undo of a variable and then of its environment, both deleted before the read, keeps every secret", async () => {
  keychain.failReads = true;
  await initSecretStore();
  const s = section();
  const undoVar = deletes["a variable"](s);
  const undoEnv = deletes["an environment"](s);
  undoEnv();
  undoVar();
  keychain.failReads = false;
  await retry();
  await whenFlushed();
  expect(inKeychain()).toEqual({ tok: SECRET });
  expect(shown(s)).toBe(SECRET);
});
