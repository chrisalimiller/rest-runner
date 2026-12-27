import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { newRequest } from "../../defaults";
import { installFakeIndexedDb } from "../../tools/fakeIndexedDbHelper";
import { getLookup, listLookups } from "../../tools/lookupStore";
import { sampleTool } from "../../tools/sample";
import { pendingRows, toolSessions } from "../../tools/session";
import type { Tool } from "../../tools/types";
import type { PreparedRequest, RequestDef, SendOutcome } from "../../types";
import { resetRunsForTests, stop, watch } from "../registry";
import { closeRunsForTests, listRunPage, readRun } from "../runStore";
import { startRun } from "../startRun";
import { lookupItem, lookupJob } from "./lookup";

const server = vi.hoisted(() => ({ calls: [] as string[], hold: "", release: () => {} }));
vi.mock("../../http", async (original) => ({
  ...(await original<object>()),
  sendRequest: async (request: PreparedRequest, signal?: AbortSignal): Promise<SendOutcome> => {
    const { pathname } = new URL(request.url);
    server.calls.push(pathname);
    if (server.hold === pathname)
      await new Promise<void>((resolve) => {
        server.release = resolve;
        signal?.addEventListener("abort", () => resolve());
      });
    const sentAt = new Date().toISOString();
    if (signal?.aborted) return { ok: false, request, sentAt, error: "Request cancelled", kind: "cancelled", durationMs: 1 };
    const body = JSON.stringify(pathname === "/devices" ? { devices: [{ id: "1", model: "One" }, { id: "2", model: "Two" }] } : {});
    return { ok: true, request, sentAt, response: { status: 200, statusText: "OK", headers: [["content-type", "application/json"]], body, sizeBytes: body.length, durationMs: 1 } };
  },
}));

const requests = new Map<string, RequestDef>(["devices", "one", "two"].map((name) => [name, { ...newRequest(), id: name, name, url: `https://api.test/${name}` }]));
const call = (id: string) => ({ id, name: id, requestId: id, write: false, mappings: {} });
/** A tool with the calls "one" and "two", which need nothing. */
const toolOf = (over: Partial<Tool> = {}): Tool => ({ ...sampleTool(), id: `t${Math.random()}`, inputs: [], calls: [call("one"), call("two")] as never, blocks: [], ...over });
const lookUp = (tool: Tool) => startRun(lookupJob(tool, { envVars: {}, environment: null, environmentId: null, environmentName: undefined }, { findRequest: (id) => requests.get(id) as never }), { ask: false });
const over = (tool: Tool) => vi.waitFor(() => expect(watch(lookupItem(tool.id))?.running).toBeFalsy(), { timeout: 4000 });

beforeAll(installFakeIndexedDb);
beforeEach(() => {
  server.calls = [];
  server.hold = "";
});
afterEach(async () => {
  resetRunsForTests();
  await closeRunsForTests();
  await new Promise((resolve) => (indexedDB.deleteDatabase("rest-runner-runs").onsuccess = resolve));
});

it("saves a lookup under the id of its run, and sends each call once", async () => {
  const tool = toolOf();
  lookUp(tool);
  lookUp(tool);
  const { id } = watch(lookupItem(tool.id))!;
  await over(tool);
  await vi.waitFor(async () => expect((await listLookups(tool.id)).map((r) => [r.id, r.results.length, r.stopped, r.broken])).toEqual([[id, 2, false, undefined]]));
  expect(server.calls.sort()).toEqual(["/one", "/two"]);
  expect(toolSessions.get(tool.id).getState().recordId).toBe(id);
});

it("shows a lookup that the app cut off with the answers that were in", async () => {
  server.hold = "/two";
  const tool = toolOf();
  lookUp(tool);
  const { id } = watch(lookupItem(tool.id))!;
  await vi.waitFor(async () => expect((await readRun(id))?.items).toHaveLength(1), { timeout: 5000 });
  expect(await listLookups(tool.id)).toEqual([]);
  await closeRunsForTests();
  expect(await getLookup(id)).toMatchObject({ broken: "The app closed during this run. The last results may be missing.", results: [{ callId: "one" }] });
  expect(await listLookups(tool.id)).toHaveLength(1);
});

it("waits for a choice, is not started twice meanwhile, and Stop ends it", async () => {
  const pick = { ...call("devices"), pickRow: { listPath: "$.devices", labelPath: "$.model" } };
  const tool = toolOf({ calls: [pick] as never, blocks: [{ id: "b", type: "table", callId: "devices" }] as never });
  lookUp(tool);
  const session = toolSessions.get(tool.id);
  await vi.waitFor(() => expect(pendingRows(session.getState(), "devices")).toHaveLength(2));
  const run = watch(lookupItem(tool.id))!;
  lookUp(tool);
  expect(watch(lookupItem(tool.id))!.id).toBe(run.id);
  stop(run.id);
  await over(tool);
  expect(session.getState()).toMatchObject({ running: false, stopped: true, pending: [] });
  expect(server.calls).toEqual(["/devices"]);
});

it("stores nothing for a tool that keeps nothing", async () => {
  const tool = toolOf();
  tool.settings = { ...tool.settings, keepHistory: false };
  lookUp(tool);
  await over(tool);
  expect(server.calls).toHaveLength(2);
  expect(toolSessions.get(tool.id).getState().recordId).toBeNull();
  await new Promise((r) => setTimeout(r, 50));
  expect(await listRunPage()).toEqual([]);
});

it("stores nothing for a lookup that can not start, and frees the tool", async () => {
  const tool = toolOf({ calls: [{ ...call("one"), mappings: { a: { call: { callId: "two", path: "$" } } } }, { ...call("two"), mappings: { a: { call: { callId: "one", path: "$" } } } }] as never });
  requests.set("one", { ...requests.get("one")!, url: "https://api.test/one/{{a}}" });
  requests.set("two", { ...requests.get("two")!, url: "https://api.test/two/{{a}}" });
  lookUp(tool);
  await over(tool);
  expect(server.calls).toEqual([]);
  expect(await listRunPage()).toEqual([]);
  expect(toolSessions.get(tool.id).getState().error).toMatch(/^Look up can't start/);
});

it("keeps the original environment values when the finished lookup replaces its pieces", async () => {
  const tool = toolOf();
  const environment = { id: "local", name: "Local", vars: [
    { id: "v", key: "region", value: "east", enabled: true },
    { id: "s", key: "private", value: "made-up", enabled: true, secret: true },
  ] };
  startRun(lookupJob(tool, { envVars: { region: "east" }, environment, environmentId: "local", environmentName: "Local" }, { findRequest: (id) => requests.get(id) ?? null }), { ask: false });
  await vi.waitFor(async () => expect((await listRunPage())[0]?.summary.state.at).toBe("ended"));
  expect((await listRunPage())[0].summary.environment).toMatchObject({ environmentId: "local", values: { region: "east" }, withheld: ["private"] });
});
