import { beforeEach, describe, expect, it, vi } from "vitest";
import { EnvironmentCopy } from "./environmentSync";
import { loadEnvironments, saveEnvironments, type Environment } from "./environments";
import { configureSecretStore, createFakeBackend, initSecretStore, resetSecretStoreForTests, setBackend, whenFlushed } from "./secretStore";

const TOKEN = "synthetic-token";
const LONG = "x".repeat(900);
let full = false;
const data = new Map<string, string>();

const dev = (): Environment => ({
  id: "dev", name: "Dev", color: "none", isProduction: false,
  vars: [{ id: "tok", key: "token", value: TOKEN, enabled: true, secret: true }, { id: "host", key: "host", value: "old", enabled: true }],
});
const edit = (list: Environment[], id: string, change: object) => list.map((e) => ({ ...e, vars: e.vars.map((v) => (v.id === id ? { ...v, ...change } : v)) }));
const token = (list: Environment[]) => list.find((e) => e.id === "dev")?.vars.find((v) => v.id === "tok")?.value;

beforeEach(async () => {
  data.clear();
  full = false;
  resetSecretStoreForTests();
  setBackend(createFakeBackend());
  configureSecretStore({ retryDelaysMs: [], timeoutMs: 1000 });
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  // Like a real quota: only a longer value is refused.
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full && v.length > (data.get(k)?.length ?? 0)) throw new DOMException("full", "QuotaExceededError");
      data.set(k, v);
    },
    removeItem: (k: string) => void data.delete(k),
  });
  await initSecretStore();
  saveEnvironments([dev()]);
  await whenFlushed();
});

/** The keychain takes a change even when local storage then refuses the rest. */
describe("a secret around a refused environment save", () => {
  const section = () => {
    const copy = new EnvironmentCopy();
    let shown = copy.read();
    return {
      get shown() { return shown; },
      write(next: Environment[] = shown) {
        const { saved, list } = copy.write(next);
        shown = list;
        return saved;
      },
    };
  };

  it("survives being unmarked as secret", async () => {
    const s = section();
    full = true;
    expect(s.write(edit(s.shown, "tok", { secret: undefined }))).toBe(false);
    full = false;
    expect(s.write()).toBe(true);
    await whenFlushed();
    expect([token(s.shown), token(loadEnvironments())]).toEqual([TOKEN, TOKEN]);
  });

  it("survives deleting its environment and Undo while another change waits", async () => {
    const s = section();
    full = true;
    s.write([...s.shown, { ...dev(), id: "big", name: "Big", vars: [{ id: "b", key: "b", value: LONG, enabled: true }] }]);
    const before = s.shown;
    s.write(before.filter((e) => e.id !== "dev"));
    s.write(before);
    full = false;
    s.write();
    await whenFlushed();
    expect([token(s.shown), token(loadEnvironments())]).toEqual([TOKEN, TOKEN]);
  });

  it("goes back to the old value when it is typed back while another change waits", async () => {
    const s = section();
    full = true;
    s.write(edit(s.shown, "host", { value: LONG }));
    s.write(edit(s.shown, "tok", { value: "typed-by-mistake" }));
    s.write(edit(s.shown, "tok", { value: TOKEN }));
    full = false;
    s.write();
    await whenFlushed();
    expect([token(s.shown), token(loadEnvironments())]).toEqual([TOKEN, TOKEN]);
  });
});
