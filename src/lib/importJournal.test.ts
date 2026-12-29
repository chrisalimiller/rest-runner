import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COLLECTIONS_KEY } from "./collections";
import { ENVIRONMENTS_KEY } from "./environments";
import { commitImport } from "./importCommit";
import { defaultChoice, resolutionsFor, scanText, type Resolution } from "./importFlow";
import { newRequest } from "./defaults";
import { newEdge, newFlow, newNode } from "./flows/flows";
import type { RunRequestNode } from "./flows/types";
import { createLibraryStore, libraryStore, type LibraryState } from "./library/libraryStore";
import { newSuite, newTestCase } from "./testing/suites";
import { newCall, newTool } from "./tools/tools";
import { toWorkspaceFile } from "./workspace";
import { requestNode } from "./collections";
import { SUITES_KEY } from "./testing/suites";
import { FLOWS_KEY } from "./flows/flows";
import { installFakeIndexedDb } from "./tools/fakeIndexedDbHelper";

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

describe("import recovery: failed import + failed rollback", () => {
  const data = new Map<string, string>();
  const refused = new Set<string>();
  let refuseCount = 0;

  beforeEach(async () => {
    await installFakeIndexedDb();
    data.clear();
    refused.clear();
    refuseCount = 0;
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => data.get(key) ?? null,
      removeItem: (key: string) => void data.delete(key),
      setItem: (key: string, value: string) => {
        if (refused.has(key)) {
          refuseCount += 1;
          throw new Error("QuotaExceededError");
        }
        data.set(key, value);
      },
    });
    libraryStore.update(() => makeFixture("before", "Suite before"));
    data.set(ENVIRONMENTS_KEY, JSON.stringify([{ id: "e1", name: "Dev", vars: [{ id: "v1", key: "token", value: "top-secret-value", enabled: true, secret: true }] }]));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("does not leave partial imported state on disk after restart when flow write and suite rollback both refuse", async () => {
    const incoming = makeFixture("incoming", "Unexpected suite");
    // Write 1: suites (succeeds). Write 2: flows (refused). Rollback writes suites (refused too).
    let suitesWrites = 0;
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => data.get(key) ?? null,
      removeItem: (key: string) => void data.delete(key),
      setItem: (key: string, value: string) => {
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
      },
    });

    await expect(commitImport(makeChoices(incoming))).rejects.toThrow();
    expect(refuseCount).toBeGreaterThanOrEqual(2);

    // Simulate app restart with storage still full or just reopened:
    // Reopening the library store must NOT silently serve "Unexpected suite" paired with old body "before".
    const reopened = createLibraryStore().get();
    expect(reopened.suites.map((s) => s.name)).toEqual(["Suite before"]);
    expect(JSON.parse(data.get(COLLECTIONS_KEY) ?? "[]")).toHaveLength(1);
  });
});
