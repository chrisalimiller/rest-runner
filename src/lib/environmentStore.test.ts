import { beforeEach, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: () => { throw new DOMException("full", "QuotaExceededError"); },
    removeItem: () => {},
  });
});

it("refuses to prepare a run when an environment edit cannot be saved", async () => {
  const { prepareRunEnvironments, setEnvironments } = await import("./environmentStore");
  setEnvironments([{ id: "dev", name: "Dev", vars: [], color: "none", isProduction: false }]);
  expect(prepareRunEnvironments()).toBeNull();
});

it("refuses a run when a pending environment save is refused", async () => {
  const { prepareRunEnvironments } = await import("./environmentStore");
  const { setPendingWrites, recordEnvironmentSave } = await import("./pendingWrites");
  setPendingWrites(() => { recordEnvironmentSave(false); return false; });
  try { expect(prepareRunEnvironments()).toBeNull(); }
  finally { setPendingWrites(null); }
});
