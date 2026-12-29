import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { newRequest } from "../../defaults";
import { forgetSecretsForTests } from "../../redactStorage";
import { createFakeBackend, initSecretStore, resetSecretStoreForTests, setBackend, setSecrets } from "../../secretStore";
import { clearSends, getSend, listSends, listSendsOf, moveHistory } from "../../sendStore";
import { executeScript } from "../../testing/sandbox";
import { installFakeIndexedDb } from "../../tools/fakeIndexedDbHelper";
import type { HistoryEntry, PreparedRequest, RequestDef, SendOutcome } from "../../types";
import { resetRunsForTests, stop, unsettled, watch } from "../registry";
import { clearRuns, closeRunsForTests, listRunPage, scrubRuns, trimRuns } from "../runStore";
import { startRun } from "../startRun";
import { sendItem, sendJob, type SendAnswer } from "./send";

const server = vi.hoisted(() => ({ calls: [] as string[], hold: false, body: "{}", release: () => {} }));
vi.mock("../../http", async (original) => ({
  ...(await original<object>()),
  sendRequest: async (request: PreparedRequest, signal?: AbortSignal): Promise<SendOutcome> => {
    server.calls.push(request.url);
    if (server.hold)
      await new Promise<void>((resolve) => {
        server.release = resolve;
        signal?.addEventListener("abort", () => resolve());
      });
    const sentAt = new Date().toISOString();
    if (signal?.aborted) return { ok: false, request, sentAt, error: "Request cancelled", kind: "cancelled", durationMs: 1 };
    return { ok: true, request, sentAt, response: { status: 200, statusText: "OK", headers: [], body: server.body, sizeBytes: server.body.length, durationMs: 1 } };
  },
}));

class InlineWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  postMessage({ code, ctx, timeoutMs }: { code: string; ctx: never; timeoutMs: number }) {
    void Promise.resolve(executeScript(code, ctx, timeoutMs)).then((output) => this.onmessage?.({ data: { output } }));
  }
  terminate() {}
}

const def = (over: Partial<RequestDef> = {}): RequestDef => ({ ...newRequest(), id: "r", name: "Made up", url: "https://api.test/{{path}}", ...over });
const answers: SendAnswer[] = [];
const send = (tab: string, request: RequestDef, vars = {}) =>
  new Promise<boolean>((resolve) => startRun(sendJob(tab, request, null, { vars: () => vars, onAnswer: (a) => answers.push(a), onSaved: (_e, ok) => resolve(ok) }), { ask: false, onBusy: () => resolve(false) }));
const old = (id: string, days: number): HistoryEntry => ({ id, method: "GET", url: "https://api.test/old", status: 200, sentAt: new Date(Date.now() - days * 86_400_000).toISOString(), def: def() });

let stored: Map<string, string>;
beforeAll(installFakeIndexedDb);
beforeEach(() => {
  stored = new Map();
  vi.stubGlobal("Worker", InlineWorker);
  vi.stubGlobal("localStorage", { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) });
  Object.assign(server, { calls: [], hold: false, body: "{}" });
  answers.length = 0;
});
afterEach(async () => {
  resetRunsForTests();
  await closeRunsForTests();
  await new Promise((resolve) => (indexedDB.deleteDatabase("rest-runner-runs").onsuccess = resolve));
});

it("keeps the request as typed, the answer cut to 32 KB, and lists it without the answer", async () => {
  server.body = "x".repeat(40_000);
  expect(await send("t1", def(), { path: "a" })).toBe(true);
  expect(server.calls).toEqual(["https://api.test/a"]);
  const [row] = await listSendsOf("r");
  expect(row).toMatchObject({ listed: true, status: 200, url: "https://api.test/a", def: { url: "https://api.test/{{path}}" } });
  expect(row.response).toBeUndefined();
  const whole = (await getSend(row.id))!;
  expect(whole).toEqual(answers[0].entry);
  expect(whole.response!.body).toHaveLength(32 * 1024);
  await vi.waitFor(() => expect(watch(sendItem("t1"))).toBeUndefined());
});

it("keeps Basic auth placeholders and masks the resolved header in the answer", async () => {
  const value = crypto.randomUUID();
  const echo = btoa("sample:" + value);
  server.body = "Basic " + echo;
  const auth = { type: "basic" as const, username: "sample", password: "{{pass}}" };
  expect(await send("t1", def({ auth }), { pass: value })).toBe(true);
  const saved = await getSend(answers[0].entry.id);
  expect(saved!.def.auth).toEqual(auth);
  expect(saved!.response!.body.includes(echo)).toBe(false);
});

it("keeps query API key placeholders and masks a custom query param echoed in the answer", async () => {
  const value = crypto.randomUUID();
  server.body = JSON.stringify({ echoed: value });
  const auth = { type: "apikey" as const, key: "app_id", value: "{{key}}", addTo: "query" as const };
  expect(await send("t1", def({ auth }), { key: value })).toBe(true);
  const saved = await getSend(answers[0].entry.id);
  expect(saved!.def.auth).toEqual(auth);
  expect(saved!.url.includes(value)).toBe(false);
  expect(saved!.response!.body.includes(value)).toBe(false);
});

it("sends once for each tab at a time, and Cancel ends only that one", async () => {
  server.hold = true;
  const first = send("t1", def({ url: "https://api.test/one" }));
  expect(await send("t1", def({ url: "https://api.test/again" }))).toBe(false);
  const second = send("t2", def({ url: "https://api.test/two" }));
  await vi.waitFor(() => expect(server.calls).toEqual(["https://api.test/one", "https://api.test/two"]));
  expect(unsettled()).toHaveLength(2);
  stop(watch(sendItem("t1"))!.id);
  await first;
  expect(answers[0].outcome).toMatchObject({ ok: false, kind: "cancelled" });
  expect(watch(sendItem("t2"))?.running).toBe(true);
  server.release();
  await second;
  expect(answers[1].outcome.ok).toBe(true);
});

it("moves the old history over, and its 30 days begin then", async () => {
  stored.set("rest-runner.history", JSON.stringify([old("new", 1), old("old", 40)]));
  await moveHistory();
  expect(stored.has("rest-runner.history")).toBe(false);
  await trimRuns();
  expect((await listSends()).map((h) => h.id)).toEqual(["new", "old"]);
});

it("moves later sends even if an old duration is invalid", async () => {
  stored.set("rest-runner.history", JSON.stringify([{ ...old("new", 1), durationMs: "bad" }, old("old", 2)]));
  await moveHistory();
  expect((await listSends()).map((h) => h.id)).toEqual(["new", "old"]);
  expect((await getSend("new"))?.durationMs).toBeUndefined();
});

it("keeps the order of three sends with the same timestamp", async () => {
  const first = old("a", 1);
  stored.set("rest-runner.history", JSON.stringify([first, { ...first, id: "b" }, { ...first, id: "c" }]));
  await moveHistory();
  expect((await listSends()).map((h) => h.id)).toEqual(["a", "b", "c"]);
});

it("hides cleared sends until commit, and Undo brings them back without rewriting", async () => {
  stored.set("rest-runner.history", JSON.stringify([old("old", 40)]));
  await moveHistory();
  await send("t1", def());
  const before = await listSends();
  const cleared = await clearSends();
  expect(cleared.count).toBe(2);
  expect(await listRunPage()).toEqual([]);
  await cleared.undo();
  await trimRuns();
  expect(await listSends()).toEqual(before);
  const again = await clearSends();
  await again.commit();
  expect(await listRunPage()).toEqual([]);
});

const listed = async () => (await listSends()).map((h) => h.id);

it("clears only what was there: sends that end or start under the notice stay, whatever else is cleared", async () => {
  await send("t1", def());
  server.hold = true;
  const during = send("t2", def());
  await vi.waitFor(() => expect(server.calls).toHaveLength(2));
  const first = await clearSends();
  server.release();
  await during;
  const [second] = await listed();
  expect([first.count, await listed()]).toEqual([1, [second]]);
  // Clear pressed again, and Clear in Settings at the same moment: each send belongs to one of them.
  const [again, settings] = await Promise.all([clearSends(), clearRuns()]);
  expect(again.count + settings.count).toBe(1);
  server.hold = false;
  await send("t3", def());
  await first.commit();
  await again.undo();
  await settings.undo();
  expect(await listed()).toHaveLength(2);
  expect(await listed()).toContain(second);
});

it("keeps a failed commit hidden with its journal active so retry or Undo can finish", async () => {
  await send("t1", def());
  const cleared = await clearSends();
  expect(await listed()).toEqual([]);
  const remove = vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(() => {
    throw new DOMException("refused", "UnknownError");
  });
  await expect(cleared.commit()).rejects.toThrow();
  remove.mockRestore();
  expect(await listed()).toEqual([]);
  await cleared.undo();
  expect(await listed()).toHaveLength(1);
});

it("keeps an answer masked when it is masked again later, and leaves short credentials in it", async () => {
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  setBackend(createFakeBackend());
  await initSecretStore();
  server.body = JSON.stringify({ echo: "made-up-password-1", role: "admin", later: "brand-new-secret" });
  await send("t1", def({ auth: { type: "basic", username: "admin", password: "{{p}}" } as RequestDef["auth"] }), { p: "made-up-password-1" });
  const body = async () => (await getSend(answers[0].entry.id))!.response!.body;
  expect(await body()).toContain('"role":"admin"');
  expect(await body()).not.toContain("made-up-password-1");
  setSecrets("env", { token: "brand-new-secret" });
  expect(await scrubRuns()).toBe(1);
  expect(await body()).not.toMatch(/made-up-password-1|brand-new-secret/);
  expect(await body()).toContain('"role":"admin"');
  resetSecretStoreForTests();
  forgetSecretsForTests();
  vi.stubGlobal("window", undefined);
});

it("keeps what was typed in your own row, and nothing of a column that is not saved", async () => {
  server.body = '{"note":"ab","q":"/?n=ab","about":"about"}';
  const row = { path: "typed", note: "ab", blank: "" };
  const job = (onSaved: () => void) => sendJob("own", def({ url: "https://api.test/{{path}}?note={{note}}" }), null, { vars: () => ({ path: "from a script" }), row, unsaved: ["note", "blank"], onAnswer: (a) => answers.push(a), onSaved });
  await new Promise<void>((resolve) => startRun(job(resolve), { ask: false }));
  expect(server.calls).toEqual(["https://api.test/typed?note=ab"]);
  const kept = (await getSend(answers[0].entry.id))!;
  expect(kept).toMatchObject({ url: "https://api.test/typed?note=••••••", inputs: { path: "typed", blank: "" }, withheld: ["note"] });
  expect(kept.response!.body).toBe('{"note":"••••••","q":"/?n=••••••","about":"about"}');
  const [listed] = await listSendsOf("r");
  expect(listed.inputs).toBeUndefined();
});

it("does not leak an unsaved own-row value through script variable changes", async () => {
  const postScript = 'rr.vars.set("copied", rr.vars.get("note")); rr.vars.set("safe", "keep-me");';
  const row = { path: "typed", note: "q7" };
  const job = (onSaved: () => void) => sendJob("own-script", def({ postScript }), null, { vars: () => ({}), row, unsaved: ["note"], onAnswer: (a) => answers.push(a), onSaved });
  await new Promise<void>((resolve) => startRun(job(resolve), { ask: false }));
  expect(answers[0].changes).toEqual([{ op: "set", name: "safe", value: "keep-me" }]);
  expect(answers[0].vars?.copied).toBe("••••••");
});
