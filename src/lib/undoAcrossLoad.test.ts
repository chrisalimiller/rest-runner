import { beforeEach, describe, expect, it, vi } from "vitest";
import { EnvironmentCopy } from "./environmentSync";
import { onSecretsHydrated, type Environment } from "./environments";
import { deleteEnvironment, deleteVariable, type UndoableDelete } from "./envUndo";
import { configureSecretStore, createFakeBackend, holdSecrets, initSecretStore, resetSecretStoreForTests, retry, setBackend, status, whenFlushed, type FakeBackend } from "./secretStore";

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

/** As the dialog does it: the same delete, Undo and expiry. */
function offer(s: Section, deleted: UndoableDelete) {
  s.store(deleted.environments);
  return Object.assign(
    () => {
      const next = deleted.undo(s.list());
      if (next) s.store(next);
      return next !== null;
    },
    { expire: deleted.expire },
  );
}
const deletes = {
  "a variable": (s: Section) => offer(s, deleteVariable(s.list(), "dev", "tok")!),
  "an environment": (s: Section) => offer(s, deleteEnvironment(s.list(), "dev")!),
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

const everywhere = () => [...data.values()].join() + [...keychain.data.values()].join();
/** A keychain that cannot be read yet, and a section showing the list without its secret. */
async function unread() {
  keychain.failReads = true;
  await initSecretStore();
  return section();
}
async function read() {
  keychain.failReads = false;
  await retry();
  await whenFlushed();
}

for (const [what, del] of Object.entries(deletes)) {
  describe(`Deleting ${what} before the keychain is read`, () => {
    it("without Undo takes the secret out of the keychain", async () => {
      const s = await unread();
      const undo = del(s);
      await read();
      undo.expire();
      expect(everywhere()).not.toContain(SECRET);
    });

    it("keeps the secret when Undo comes while the delete is still being written", async () => {
      const s = await unread();
      const undo = del(s);
      keychain.failReads = false;
      await retry();
      undo();
      await whenFlushed();
      expect(inKeychain()).toEqual({ tok: SECRET });
      expect(shown(s)).toBe(SECRET);
    });

    it("keeps the secret through several failed reads", async () => {
      const s = await unread();
      const undo = del(s);
      await retry();
      await retry();
      await read();
      expect(inKeychain()?.tok).toBeUndefined();
      undo();
      await whenFlushed();
      expect(inKeychain()).toEqual({ tok: SECRET });
      expect([...data.values()].join()).not.toContain(SECRET);
    });

    it("and again after its Undo keeps the secret for the second Undo", async () => {
      const s = await unread();
      del(s)();
      const again = del(s);
      await read();
      again();
      await whenFlushed();
      const third = del(s);
      await whenFlushed();
      expect(everywhere()).not.toContain(SECRET);
      third();
      await whenFlushed();
      expect(inKeychain()).toEqual({ tok: SECRET });
      expect(shown(s)).toBe(SECRET);
    });
  });
}

it("forgets the secret once the Undo has run out", async () => {
  await unread();
  const variable = holdSecrets("dev", "tok");
  const env = holdSecrets("dev");
  await read();
  expect([variable.get("tok"), env.get("tok")]).toEqual([SECRET, SECRET]);
  variable.release();
  env.release();
  expect([variable.get("tok"), env.get("tok")]).toEqual(["", ""]);
});

it("keeps nothing for a delete made after the keychain was read", async () => {
  await initSecretStore();
  expect(holdSecrets("dev").get("tok")).toBe("");
});

it("a variable Undo used before its environment's brings both back, and stays on screen until then", async () => {
  const s = await unread();
  const undoVar = deletes["a variable"](s);
  const undoEnv = deletes["an environment"](s);
  await read();
  expect(undoVar()).toBe(false);
  expect(undoEnv()).toBe(true);
  await whenFlushed();
  expect(inKeychain()).toEqual({ tok: SECRET });
  expect(shown(s)).toBe(SECRET);
  expect(undoVar()).toBe(true);
  expect(shown(s)).toBe(SECRET);
});

it("an environment Undo used first leaves the variable's to bring the secret back", async () => {
  const s = await unread();
  const undoVar = deletes["a variable"](s);
  const undoEnv = deletes["an environment"](s);
  await read();
  undoEnv();
  await whenFlushed();
  expect(shown(s)).toBeUndefined();
  expect(everywhere()).not.toContain(SECRET);
  expect(undoVar()).toBe(true);
  await whenFlushed();
  expect(inKeychain()).toEqual({ tok: SECRET });
});

it("a variable's Undo restores nothing once its environment cannot come back", async () => {
  const s = await unread();
  const undoVar = deletes["a variable"](s);
  const undoEnv = deletes["an environment"](s);
  undoEnv.expire();
  await read();
  expect(undoVar()).toBe(false);
  expect(s.list().map((e) => e.id)).toEqual(["other"]);
  expect(everywhere()).not.toContain(SECRET);
});

it("keeps the secrets of two environments apart, though their rows share ids", async () => {
  data.set(KEY, JSON.stringify([stored()[0], { ...stored()[0], id: "copy", name: "Copy" }]));
  keychain.data.set("copy", JSON.stringify({ tok: "synthetic-other" }));
  const s = await unread();
  const first = offer(s, deleteVariable(s.list(), "dev", "tok")!);
  const second = offer(s, deleteEnvironment(s.list(), "copy")!);
  await read();
  second();
  first();
  await whenFlushed();
  expect(inKeychain()).toEqual({ tok: SECRET });
  expect(JSON.parse(keychain.data.get("copy")!)).toEqual({ tok: "synthetic-other" });
});

it("deletes the secrets of an environment the keychain's index does not list", async () => {
  keychain.listEnvs = async () => [];
  const s = await unread();
  deletes["an environment"](s);
  await read();
  expect(everywhere()).not.toContain(SECRET);
});
