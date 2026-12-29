import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COLLECTIONS_KEY, requestNode } from "./collections";
import { newRequest } from "./defaults";
import { ENVIRONMENTS_KEY } from "./environments";
import { FLOWS_KEY, newEdge, newFlow, newNode } from "./flows/flows";
import type { RunRequestNode } from "./flows/types";
import { commitImport } from "./importCommit";
import { defaultChoice, resolutionsFor, scanText, type Resolution } from "./importFlow";
import {
  buildRecoveryExport,
  hasActiveRecovery,
  IMPORT_RECOVERY_DB,
  IMPORT_RECOVERY_STORE,
  isImportRecoveryError,
  recoverImportJournal,
  redactEnvironmentsText,
  resetImportJournalCache,
} from "./importJournal";
import { createLibraryStore, libraryStore, type LibraryState } from "./library/libraryStore";
import { newSuite, newTestCase, SUITES_KEY } from "./testing/suites";
import { installFakeIndexedDb } from "./tools/fakeIndexedDbHelper";
import { newCall, newTool } from "./tools/tools";
import { toWorkspaceFile } from "./workspace";

function makeFixture(body: string, suiteName: string, reqId = "r"): LibraryState {
  const req = {
    ...newRequest(),
    id: reqId,
    name: reqId,
    url: "https://example.test/read",
    method: "POST" as const,
    bodyMode: "text" as const,
    body,
  };
  const { request: _req, sourceRequestId: _src, ...rest } = newTestCase(req);
  void _req;
  void _src;
  const suite = {
    ...newSuite(suiteName),
    id: "suite",
    cases: [{ ...rest, id: "case", request: { kind: "linked" as const, requestId: reqId, overrides: {} } }],
  };
  const flow = { ...newFlow("Flow"), id: "flow" };
  const step = { ...(newNode("run-request") as RunRequestNode), requestId: reqId };
  flow.edges = [newEdge(flow.nodes[0].id, "next", step.id)];
  flow.nodes.push(step);
  return {
    projects: [{ id: "p", name: "My project" }],
    collections: [{ id: "a", name: "API", items: [requestNode(req)] }],
    suites: [suite],
    flows: [flow],
    tools: [{ ...newTool("Tool"), id: "tool", calls: [newCall(reqId, "Read")] }],
  };
}

function makeChoices(state: LibraryState, mode: Resolution = "replace") {
  const text = toWorkspaceFile(state.collections, [], state);
  return scanText("workspace.json", text, "ws").items.map((item) => ({
    ...defaultChoice(item),
    resolution: resolutionsFor(item.kind).includes(mode) ? mode : ("replace" as const),
  }));
}

async function readActiveJournal(): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IMPORT_RECOVERY_DB);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IMPORT_RECOVERY_STORE)) {
        db.close();
        resolve(undefined);
        return;
      }
      const get = db.transaction(IMPORT_RECOVERY_STORE, "readonly").objectStore(IMPORT_RECOVERY_STORE).get("active");
      get.onsuccess = () => {
        db.close();
        resolve(get.result);
      };
      get.onerror = () => {
        db.close();
        reject(get.error);
      };
    };
  });
}

describe("import recovery: durable journal and restart gate", () => {
  const data = new Map<string, string>();
  const refused = new Set<string>();
  let refuseCount = 0;

  const installStorage = (setItemOverride?: (key: string, value: string) => void) => {
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => data.get(key) ?? null,
      removeItem: (key: string) => void data.delete(key),
      setItem: (key: string, value: string) => {
        if (setItemOverride) {
          setItemOverride(key, value);
          return;
        }
        if (refused.has(key)) {
          refuseCount += 1;
          throw new Error("QuotaExceededError");
        }
        data.set(key, value);
      },
    });
  };

  beforeEach(async () => {
    await installFakeIndexedDb();
    resetImportJournalCache();
    await new Promise<void>((resolve) => {
      const del = indexedDB.deleteDatabase(IMPORT_RECOVERY_DB);
      del.onsuccess = () => resolve();
      del.onerror = () => resolve();
      del.onblocked = () => resolve();
    });
    data.clear();
    refused.clear();
    refuseCount = 0;
    installStorage();
    libraryStore.update(() => makeFixture("before", "Suite before"));
    data.set(
      ENVIRONMENTS_KEY,
      JSON.stringify([
        { id: "e1", name: "Dev", vars: [{ id: "v1", key: "token", value: "top-secret-value", enabled: true, secret: true }] },
      ]),
    );
  });

  afterEach(() => {
    resetImportJournalCache();
    vi.unstubAllGlobals();
  });

  it("recovers across restart when flow write and suite rollback both refuse, and blocks while still full", async () => {
    const incoming = makeFixture("incoming", "Unexpected suite");
    let suitesWrites = 0;
    installStorage((key, value) => {
      if (key === FLOWS_KEY) {
        refuseCount += 1;
        throw new Error("QuotaExceededError");
      }
      if (key === SUITES_KEY) {
        suitesWrites += 1;
        if (suitesWrites >= 2) {
          refuseCount += 1;
          throw new Error("QuotaExceededError");
        }
      }
      data.set(key, value);
    });

    let thrown: unknown;
    try {
      await commitImport(makeChoices(incoming));
    } catch (e) {
      thrown = e;
    }
    expect(isImportRecoveryError(thrown)).toBe(true);
    expect(isImportRecoveryError(thrown) && thrown.rollbackFailed).toBe(true);
    expect(refuseCount).toBeGreaterThanOrEqual(2);
    expect(hasActiveRecovery()).toBe(true);

    // Normal writes are gated while recovery is unresolved.
    const blockedWrite = libraryStore.update((now) => ({ ...now, suites: [] }));
    expect(blockedWrite.stored).toBe(false);
    expect(blockedWrite.blockedByRecovery).toBe(true);

    // Secret plaintext must NEVER appear in the IndexedDB journal or diagnostic export.
    const rawJournal = await readActiveJournal();
    expect(rawJournal).toBeTruthy();
    expect(JSON.stringify(rawJournal)).not.toContain("top-secret-value");
    const exported = buildRecoveryExport(rawJournal as Parameters<typeof buildRecoveryExport>[0]);
    expect(exported).not.toContain("top-secret-value");

    // Simulate restart while storage STILL refuses SUITES_KEY restore -> startup gate stays blocked.
    resetImportJournalCache();
    refused.add(SUITES_KEY);
    installStorage();
    const stillBlocked = await recoverImportJournal();
    expect(stillBlocked.status).toBe("blocked");
    if (stillBlocked.status === "blocked") {
      expect(stillBlocked.failedKeys).toContain(SUITES_KEY);
    }

    // Free space and retry recovery -> replays snapshot, clears journal, and reopening sees exact before state.
    refused.clear();
    const recovered = await recoverImportJournal();
    expect(recovered.status).toBe("recovered");
    expect(hasActiveRecovery()).toBe(false);
    expect(await readActiveJournal()).toBeUndefined();

    const reopened = createLibraryStore().get();
    expect(reopened.suites.map((s) => s.name)).toEqual(["Suite before"]);
    expect(JSON.parse(data.get(COLLECTIONS_KEY) ?? "[]")).toHaveLength(1);
  });

  it("aborts before mutating localStorage when the recovery journal cannot be opened", async () => {
    const beforeSuites = data.get(SUITES_KEY);
    vi.stubGlobal("indexedDB", {
      open: () => {
        const req = {
          onerror: null as null | (() => void),
          onsuccess: null as null | (() => void),
          onupgradeneeded: null as null | (() => void),
          onblocked: null as null | (() => void),
          error: new Error("IndexedDB unavailable"),
        };
        queueMicrotask(() => req.onerror?.());
        return req;
      },
    });
    const incoming = makeFixture("incoming", "Should never land");
    await expect(commitImport(makeChoices(incoming))).rejects.toThrow("recovery journal");
    expect(data.get(SUITES_KEY)).toBe(beforeSuites);
  });

  it("blanks secret values and drops unparseable environments text", () => {
    const redacted = redactEnvironmentsText(
      JSON.stringify([{ id: "e", name: "Prod", vars: [{ id: "1", key: "k", value: "plain", secret: false }, { id: "2", key: "s", value: "hunter2", secret: true }] }]),
    );
    expect(redacted).toContain('"plain"');
    expect(redacted).not.toContain("hunter2");
    expect(redactEnvironmentsText("{not-json")).toBeNull();
    expect(redactEnvironmentsText(null)).toBeNull();
  });

  it("marks recovery active when Undo fails and rolling back the Undo also refuses", async () => {
    const incoming = makeFixture("incoming", "Imported suite");
    const committed = await commitImport(makeChoices(incoming));
    expect(await readActiveJournal()).toBeUndefined();

    // Refuse FLOWS_KEY write during Undo, then refuse SUITES_KEY rollback.
    let suitesWrites = 0;
    installStorage((key, value) => {
      if (key === FLOWS_KEY) throw new Error("QuotaExceededError");
      if (key === SUITES_KEY) {
        suitesWrites += 1;
        if (suitesWrites >= 2) throw new Error("QuotaExceededError");
      }
      data.set(key, value);
    });

    expect(committed.undo()).toBe(false);
    expect(hasActiveRecovery()).toBe(true);
    // Allow async best-effort journal persistence to finish.
    await new Promise((r) => setTimeout(r, 20));
    const entry = await readActiveJournal();
    expect(entry).toBeTruthy();

    // Simulate restart with space freed -> recovers pre-undo state cleanly.
    resetImportJournalCache();
    installStorage();
    const res = await recoverImportJournal();
    expect(res.status).toBe("recovered");
    expect(createLibraryStore().get().suites.map((s) => s.name)).toContain("Imported suite");
  });
});
