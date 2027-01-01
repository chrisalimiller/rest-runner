// Secrets that once got past masking into the run database, an export or a workspace file. Made-up secrets only.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_BATCH_OPTIONS } from "./batch";
import { newRequest } from "./defaults";
import { loadCertificates, resetCertificateCache, saveCertificates } from "./certificates";
import { certificatesForExport, importCertificates } from "./certificatesFile";
import { result } from "./idb";
import { forgetSecretsForTests, SecretFinder } from "./redactStorage";
import { bytesUnlessText, lossyText } from "./responseBody";
import { buildRun } from "./run";
import { csvListings, saveRun } from "./runStore";
import { buildRunExports } from "./runs/export";
import { csvRecord, lookupRecord } from "./runs/record";
import { addRunColumn, closeRunsForTests, readRun, RunWriter, scrubRuns } from "./runs/runStore";
import { ALL_STORES, RUNS_DB } from "./runs/trim";
import { createFakeBackend, initSecretStore, resetSecretStoreForTests, setBackend, setSecrets } from "./secretStore";
import { encodedForms, storedSecrets } from "./secrets";
import { installFakeIndexedDb } from "./tools/fakeIndexedDbHelper";
import { getLookup, lookupListings, saveLookup, trimLookup } from "./tools/lookupStore";
import { newTool } from "./tools/tools";
import type { LookupRecord } from "./tools/types";
import type { ResponseResult, SendOutcome } from "./types";

beforeAll(async () => {
  await installFakeIndexedDb();
});
beforeEach(() => {
  const local = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v), removeItem: (k: string) => void local.delete(k) });
});
afterEach(async () => {
  await closeRunsForTests();
  await new Promise((resolve) => (indexedDB.deleteDatabase(RUNS_DB).onsuccess = resolve));
  resetSecretStoreForTests();
  forgetSecretsForTests();
  vi.unstubAllGlobals();
});

/** The desktop app with a keychain that holds `stored`. */
async function desktop(stored: Record<string, Record<string, string>> = {}): Promise<void> {
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  const backend = createFakeBackend();
  for (const [env, vars] of Object.entries(stored)) backend.data.set(env, JSON.stringify(vars));
  setBackend(backend);
  await initSecretStore();
}

/** Everything in the runs database, as text. */
async function dump(): Promise<string> {
  const db = await result(indexedDB.open(RUNS_DB));
  let out = "";
  for (const store of ALL_STORES) {
    const rows = await result(db.transaction(store).objectStore(store).getAll() as IDBRequest<{ json?: Uint8Array }[]>);
    for (const row of rows) out += (row.json ? new TextDecoder().decode(row.json) : JSON.stringify(row)) + "\n";
  }
  db.close();
  return out;
}

/** The text with every base64-looking part of it decoded after it. */
const withDecoded = (text: string) => [text, ...(text.match(/[A-Za-z0-9+/]{16,}={0,2}/g) ?? []).map((m) => Buffer.from(m, "base64").toString("latin1"))].join("\n");

const answer = (body: string, extra: Partial<ResponseResult> = {}): ResponseResult => ({ status: 200, statusText: "OK", headers: [["content-type", "text/plain"]], body, sizeBytes: body.length, durationMs: 1, ...extra });

describe("an image that holds a secret", () => {
  const secret = "made-up-secret-Q7x9";
  function image(text: string, encoding: "utf8" | "latin1" = "utf8"): ResponseResult {
    const bytes = new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`tEXtComment ${text} end`, encoding)]));
    return answer(lossyText(bytes), { headers: [["content-type", "image/png"]], ...bytesUnlessText(bytes, "image/png") });
  }
  const lookup = (id: string, response: ResponseResult): LookupRecord => ({
    id, toolId: "t1", toolName: "T", startedAt: new Date().toISOString(), inputs: {}, stopped: false,
    results: [
      { callId: "a", name: "A", state: "done", status: 200, response },
      { callId: "b", name: "B", state: "done", status: 200, each: [{ index: 0, state: "done", status: 200, response }] },
    ],
  });
  const tool = { ...newTool("T"), id: "t1", calls: [{ id: "a", name: "A", requestId: "r", write: false, mappings: {} }], blocks: [{ id: "i", type: "image" as const, title: "", callId: "a", row: 0 }] };
  async function exported(id: string): Promise<string> {
    const saved = (await readRun(id))!;
    const out = await Promise.all(buildRunExports(saved, { tools: [tool], collections: [] } as never, storedSecrets()).map((o) => o.run()));
    return out.map((o) => o.content).join("\n");
  }

  it.each([
    ["a keychain secret", secret, "utf8"],
    ["a keychain secret in Latin-1", "made-up-sécret-Q7x9", "latin1"],
  ] as const)("is not stored or exported as bytes: %s", async (_name, value, encoding) => {
    await desktop({ env: { tok: value } });
    await saveLookup(lookup("l", image(`token=${value}`, encoding)));
    const back = (await getLookup("l"))!;
    for (const response of [back.results[0].response!, back.results[1].each![0].response!]) expect(response.bodyBase64).toBeUndefined();
    for (const text of [await dump(), await exported("l")]) {
      expect(withDecoded(text)).not.toContain(value);
      expect(withDecoded(text)).not.toContain(Buffer.from(value, encoding).toString("latin1"));
    }
  });

  it("is kept as it is when it holds none", async () => {
    await desktop({ env: { tok: secret } });
    // A whole picture of one pixel, with nothing in it but what draws it.
    const bytes = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
    const picture = answer(lossyText(bytes), { headers: [["content-type", "image/png"]], ...bytesUnlessText(bytes, "image/png") });
    await saveLookup(lookup("l", picture));
    const back = (await getLookup("l"))!;
    expect(back.results[0].response!.bodyBase64).toBe(picture.bodyBase64);
    expect(back.results[1].each![0].response!.bodyBase64).toBe(picture.bodyBase64);
  });

  it("loses its bytes when the secret is added after the save", async () => {
    await desktop();
    await saveLookup(lookup("l", image(`token=${secret}`)));
    setSecrets("env", { tok: secret });
    await scrubRuns();
    expect(withDecoded(await dump())).not.toContain(secret);
  });

  it("loses its bytes when a later part of the run shows it to be a credential", async () => {
    await desktop();
    const record = lookup("l", image(`token=${secret}`));
    const writer = new RunWriter(lookupRecord(record).head, { unit: "calls", passed: 0, failed: 0, planned: 2 }, { listings: lookupListings });
    // As a running lookup gives its items: trimmed, so an image is only its bytes.
    const [first] = lookupRecord(trimLookup(record)).items;
    writer.add(first, { unit: "calls", passed: 1, failed: 0, planned: 2 });
    await writer.finish(lookupRecord(record).head, { at: "running" });
    const sent = { method: "GET", url: "https://api.test/", headers: [["Authorization", `Bearer ${secret}`]], body: "" };
    writer.add({ key: "later", item: { callId: "z", name: "Z", state: "done", status: 200, request: sent } as never }, { unit: "calls", passed: 2, failed: 0, planned: 2 });
    await writer.finish(lookupRecord(record).head);
    expect(withDecoded(await dump())).not.toContain(secret);
  });
});

describe("more than 50 credentials in one run", () => {
  const COUNT = 60;
  const token = (i: number) => `made-up/token+${String(i).padStart(4, "0")}=zz`;
  const request = { ...newRequest(), url: "https://api.test/me", auth: { type: "bearer" as const, token: "{{tok}}" } };
  const sent = (i: number, body: string): SendOutcome => ({
    ok: true,
    sentAt: new Date().toISOString(),
    request: { method: "GET", url: "https://api.test/me", headers: [["Authorization", `Bearer ${token(i)}`]], body: "" },
    response: answer(body),
  });
  /** Row 2 echoes the token of row 1 as it was sent, the last row echoes row 3's in every encoded form, and row 1 that of a later row. */
  const echo = (i: number) => (i === 0 ? `next session is ${token(3)}` : i === 1 ? `previous session was ${token(0)}` : i === COUNT - 1 ? `older ${encodedForms(token(2)).join(" ")}` : "fine");
  const run = (id: string, count: number) =>
    buildRun({
      id, request, csvName: "p.csv", columns: ["tok"], totalRows: count, options: DEFAULT_BATCH_OPTIONS, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), end: "completed", missingPlaceholders: [],
      results: Array.from({ length: count }, (_, i) => ({ index: i, vars: { tok: token(i) }, failed: false, sent: true, outcome: sent(i, echo(i)) })),
    });
  const leaks = (text: string) => [0, 2, 3].flatMap((i) => [token(i), ...encodedForms(token(i))]).filter((form) => text.includes(form));

  it("masks one echoed into another row, in the store and the exports", async () => {
    await desktop();
    await saveRun(run("c", COUNT));
    expect(leaks(await dump())).toEqual([]);
    const saved = (await readRun("c"))!;
    const out = await Promise.all(buildRunExports(saved, {} as never, storedSecrets()).map((o) => o.run()));
    expect(leaks(out.map((o) => o.content).join("\n"))).toEqual([]);
  });

  it("masks one that a later row shows in an earlier piece of a running run", async () => {
    await desktop();
    const { head, items } = csvRecord(run("c", COUNT));
    const counts = { unit: "rows" as const, passed: 0, failed: 0, planned: COUNT };
    const writer = new RunWriter(head, counts, { listings: csvListings });
    // The echoes are saved first, before the rows that send those tokens.
    for (const i of [1, COUNT - 1]) writer.add(items[i], counts);
    await writer.finish(head, { at: "running" });
    for (const [i, item] of items.entries()) if (i !== 1 && i !== COUNT - 1) writer.add(item, counts);
    await writer.finish(head);
    expect(leaks(await dump())).toEqual([]);
  });

  it("finds a credential wherever it starts, whatever the length of the others", () => {
    for (const length of [4, 8, 19, 40]) {
      const finder = new SecretFinder();
      const values = ["QWERTYUIOPASDFGHJKLZXCVBNMqwertyuiopasdfghjkl".slice(0, length), "0123456789".repeat(5)];
      // The shorter one comes second, as in a run that sends it later.
      finder.add([values[1]]);
      finder.add([values[0]]);
      for (let at = 0; at < 40; at++) {
        for (const value of values) expect(finder.find(JSON.stringify(`${".".repeat(at)}${value}`)), `${length} at ${at}`).toContain(value);
      }
    }
  });

  it("masks one that a column added later picks out", async () => {
    await desktop();
    await saveRun(run("c", COUNT));
    const outcomes = new Map(Array.from({ length: COUNT }, (_, i) => [i, sent(i, JSON.stringify({ last: token((i + 1) % COUNT) }).replaceAll("/", "\\/"))] as const));
    await addRunColumn("c", { id: "r", label: "Last", path: "$.last" }, outcomes);
    const stored = await dump();
    expect(Array.from({ length: COUNT }, (_, i) => token(i)).filter((t) => stored.includes(t))).toEqual([]);
  });
});

describe("a certificate rule with fields the app does not know", () => {
  const passphrase = "made-up-passphrase-1";
  afterEach(() => resetCertificateCache());

  it("keeps none of them in memory or in a workspace export made in the same session", async () => {
    const details = { subject: "made up", issuer: "made up", notBefore: 0, notAfter: 1, sha256: "ab" };
    const file = [{ id: "x", name: "Made up", enabled: true, patterns: ["api.test"], ca: { count: 1, details: { ...details, passphrase }, passphrase }, passphrase, files: { caData: "AAAA" } }];
    const imported = await importCertificates(file, [], async () => ({ ca: { count: 1, details } }));
    saveCertificates(imported.entries);
    expect(loadCertificates()).toHaveLength(1);
    expect(JSON.stringify(loadCertificates())).not.toContain(passphrase);
    expect(JSON.stringify(await certificatesForExport(loadCertificates(), false))).not.toContain(passphrase);
  });
});
