// What still got past masking after the first round of fixes. Made-up secrets only.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_BATCH_OPTIONS } from "./batch";
import { loadCertificates, resetCertificateCache, saveCertificates } from "./certificates";
import { certificatesForExport, importCertificates } from "./certificatesFile";
import { newRequest } from "./defaults";
import { result } from "./idb";
import { forgetSecretsForTests, redactRunForStorage, SecretFinder, withEncodedForms } from "./redactStorage";
import { rebuildImage } from "./imageClean";
import { bytesUnlessText, lossyText } from "./responseBody";
import { buildRun } from "./run";
import { csvListings, saveRun } from "./runStore";
import { csvRecord } from "./runs/record";
import { addRunColumn, closeRunsForTests, readRun, RunWriter, scrubRuns } from "./runs/runStore";
import { ALL_STORES, META, PIECES, RUNS, RUNS_DB } from "./runs/trim";
import { createFakeBackend, initSecretStore, resetSecretStoreForTests, setBackend, setSecrets } from "./secretStore";
import { BYTES_NOT_KEPT, maskSecrets, SECRET_MASK } from "./secrets";
import { installFakeIndexedDb } from "./tools/fakeIndexedDbHelper";
import { getLookup, saveLookup } from "./tools/lookupStore";
import { toToolSnapshot } from "./tools/snapshot";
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
  resetCertificateCache();
  forgetSecretsForTests();
  vi.unstubAllGlobals();
});

async function desktop(stored: Record<string, Record<string, string>> = {}): Promise<void> {
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  const backend = createFakeBackend();
  for (const [env, vars] of Object.entries(stored)) backend.data.set(env, JSON.stringify(vars));
  setBackend(backend);
  await initSecretStore();
}

/** Everything in the runs database, as text, with the bytes of bodies read in every way. */
async function dump(): Promise<string> {
  const db = await result(indexedDB.open(RUNS_DB));
  let out = "";
  for (const store of ALL_STORES) {
    const rows = await result(db.transaction(store).objectStore(store).getAll() as IDBRequest<{ json?: Uint8Array }[]>);
    for (const row of rows) out += (row.json ? new TextDecoder().decode(row.json) : JSON.stringify(row)) + "\n";
  }
  db.close();
  return readable(out);
}
const readable = (text: string) =>
  [text, ...(text.match(/[A-Za-z0-9+/]{16,}={0,2}/g) ?? []).map((m) => {
    const bytes = Buffer.from(m, "base64");
    return [bytes.toString("latin1"), bytes.toString("utf8"), bytes.toString("utf16le"), bytes.subarray(1).toString("utf16le"), Buffer.from(bytes.subarray(0, bytes.length & ~1)).swap16().toString("utf16le")].join("\n");
  })].join("\n").replaceAll("\u0000", "").replaceAll("\\u0000", "");

const answer = (body: string, extra: Partial<ResponseResult> = {}): ResponseResult => ({ status: 200, statusText: "OK", headers: [["content-type", "text/plain"]], body, sizeBytes: body.length, durationMs: 1, ...extra });
const request = { ...newRequest(), url: "https://api.test/me", auth: { type: "bearer" as const, token: "{{tok}}" } };
const outcome = (value: string, body: string): SendOutcome => ({
  ok: true, sentAt: new Date().toISOString(),
  request: { method: "GET", url: request.url, headers: [["Authorization", `Bearer ${value}`]], body: "" },
  response: answer(body),
});
const csv = (id: string, rows: readonly SendOutcome[]) =>
  buildRun({
    id, request, csvName: "p.csv", columns: ["row"], totalRows: rows.length, options: DEFAULT_BATCH_OPTIONS, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), end: "completed", missingPlaceholders: [],
    results: rows.map((sent, index) => ({ index, vars: { row: String(index) }, failed: false, sent: true, outcome: sent })),
  });

// ---- Images ----

const bytes = (...parts: (string | number[] | Buffer)[]) => Buffer.concat(parts.map((p) => (typeof p === "string" ? Buffer.from(p, "latin1") : Buffer.from(p))));
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const l32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const chunk = (type: string, data: Buffer) => bytes(u32(data.length), type, data, u32(0));
const png = (extra: Buffer[] = [], idat = Buffer.from([0x78, 0x9c, 1, 2]), tail = Buffer.alloc(0)) =>
  bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], chunk("IHDR", bytes(u32(1), u32(1), [8, 6, 0, 0, 0])), ...extra, chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0)), tail);
const segment = (marker: number, data: Buffer) => bytes([0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 0xff], data);
const jpeg = (extra: Buffer[], tail = "") => bytes([0xff, 0xd8], ...extra, segment(0xdb, Buffer.alloc(65)), segment(0xc0, Buffer.from([8, 0, 1, 0, 1, 1, 1, 0x11, 0])), segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), [0x12, 0x34, 0xff, 0xd9], tail);
const gif = (extra: Buffer[], tail = "") => bytes("GIF89a", [1, 0, 1, 0, 0x80, 0, 0], [0, 0, 0, 255, 255, 255], ...extra, [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0], [2, 2, 0x44, 0x01, 0], [0x3b], tail);
const comment = (text: string) => bytes([0x21, 0xfe, text.length], text, [0]);
const riffChunk = (type: string, data: Buffer) => bytes(type, l32(data.length), data, data.length & 1 ? [0] : []);
const webp = (extra: Buffer[], tail = "") => {
  const body = bytes("WEBP", riffChunk("VP8 ", Buffer.from([1, 2, 3, 4])), ...extra);
  return bytes("RIFF", l32(body.length), body, tail);
};

const SECRET = "made-up-secret-Q7x9";
const image = (file: Buffer, type = "image/png"): ResponseResult => {
  const data = new Uint8Array(file);
  return answer(lossyText(data), { headers: [["content-type", type]], ...bytesUnlessText(data, type) });
};
const lookup = (id: string, response: ResponseResult, sent?: SendOutcome): LookupRecord => ({
  id, toolId: "t1", toolName: "T", startedAt: new Date().toISOString(), inputs: {}, stopped: false,
  results: [
    { callId: "a", name: "A", state: "done", status: 200, response, request: sent?.request },
    { callId: "b", name: "B", state: "done", status: 200, each: [{ index: 0, state: "done", status: 200, response }] },
  ],
});
const tool = { ...newTool("T"), id: "t1", calls: [{ id: "a", name: "A", requestId: "r", write: false, mappings: {} }], blocks: [{ id: "i", type: "image" as const, title: "", callId: "a", row: 0, fields: [] }] };
const page = (record: LookupRecord) => toToolSnapshot({ tool, results: Object.fromEntries(record.results.map((r) => [r.callId, r])), inputs: {}, findRequest: () => null, history: async () => [] });
const kept = async (id: string) => (await getLookup(id))!.results[0].response!;

describe("image bytes", () => {
  const value = `token ${SECRET}`;
  it.each([
    ["PNG text", "image/png", png([chunk("tEXt", Buffer.from(value))]), png()],
    ["PNG compressed text and EXIF", "image/png", png([chunk("zTXt", Buffer.from(value)), chunk("eXIf", Buffer.from(value))]), png()],
    ["PNG trailing data", "image/png", png([], undefined, Buffer.from(value)), png()],
    ["JPEG comment, EXIF and XMP", "image/jpeg", jpeg([segment(0xfe, Buffer.from(value)), segment(0xe1, Buffer.from(`Exif\0\0${value}`)), segment(0xe1, Buffer.from(`http://ns.adobe.com/xap/1.0/\0${value}`))], value), jpeg([])],
    ["GIF comment", "image/gif", gif([comment(value)], value), gif([])],
    ["WebP EXIF", "image/webp", webp([riffChunk("EXIF", Buffer.from(value))], value), webp([])],
  ])("are rebuilt from what draws the picture: %s", async (_name, type, file, clean) => {
    await desktop();
    await saveLookup(lookup("l", image(file, type)));
    expect(Buffer.from((await kept("l")).bodyBase64!, "base64").toString("latin1")).not.toContain(SECRET);
    expect(Buffer.from((await kept("l")).bodyBase64!, "base64").length).toBeLessThanOrEqual(clean.length);
    expect(await dump()).not.toContain(SECRET);
  });

  it.each(["utf16le", "utf16be", "utf8", "latin1"] as const)("are dropped when what draws the picture holds a secret in %s", async (encoding) => {
    await desktop({ env: { tok: SECRET } });
    for (const pad of [0, 1]) {
      const text = encoding === "utf16be" ? Buffer.from(SECRET, "utf16le").swap16() : Buffer.from(SECRET, encoding);
      await saveLookup(lookup(`l${pad}`, image(png([], bytes(Buffer.alloc(pad), text)))));
      expect((await kept(`l${pad}`)).bodyBase64).toBeUndefined();
    }
    expect(await dump()).not.toContain(SECRET);
  });

  // Only reading two bytes as one character shows a secret outside Latin-1.
  it.each(["utf16le", "utf16be"] as const)("are dropped, and no other bytes are kept as text, when they hold a secret outside Latin-1 in %s", async (encoding) => {
    const value = "made-up-ключ-Q7x9";
    await desktop({ env: { tok: value } });
    const text = Buffer.from(value, "utf16le");
    if (encoding === "utf16be") text.swap16();
    await saveLookup(lookup("l", image(png([], text))));
    expect((await kept("l")).bodyBase64).toBeUndefined();
    const other = redactRunForStorage({ response: image(bytes([0xff, 0xfd], text), "application/octet-stream") }, [value]);
    expect(other.response).toMatchObject({ body: BYTES_NOT_KEPT });
    expect(other.response.bodyBase64).toBeUndefined();
  });

  it.each([
    ["a broken file", "image/png", bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], `tEXt ${SECRET}`)],
    ["a kind that is not rebuilt", "image/bmp", bytes("BM", Buffer.from(SECRET, "utf16le"))],
    ["a file of another kind", "application/octet-stream", bytes([0, 0xff], Buffer.from(SECRET, "utf16le"))],
  ])("are not kept from %s, before anything is known about the secret", async (_name, type, file) => {
    await desktop();
    await saveLookup(lookup("l", image(file, type)));
    expect((await kept("l")).bodyBase64).toBeUndefined();
    setSecrets("env", { tok: SECRET });
    await scrubRuns();
    expect(await dump()).not.toContain(SECRET);
  });

  // CSV and suite runs and sends keep the text of an answer, not its bytes.
  it("are not kept as the text they decode to", async () => {
    await desktop();
    for (const type of ["image/png", "application/octet-stream"]) {
      const response = image(png([chunk("tEXt", Buffer.from(value))]), type);
      delete response.bodyBase64;
      await saveRun(csv(type.replace("/", "-"), [{ ...(outcome("x", "") as SendOutcome & { ok: true }), response }]));
    }
    expect(await dump()).not.toContain(SECRET);
  });

  it("are not exported from a live lookup with a credential it sent", async () => {
    await desktop();
    const record = lookup("l", image(png([], Buffer.from(SECRET))), outcome(SECRET, ""));
    const html = await page(record);
    expect(readable(html)).not.toContain(SECRET);
    await saveLookup(record);
    expect(await dump()).not.toContain(SECRET);
  });

  it("saved before this version are rebuilt once after the upgrade, also when no secret is known", async () => {
    await desktop();
    const old = png([chunk("tEXt", Buffer.from(value))]);
    await saveLookup(lookup("l", image(png())));
    // As the version before wrote it: the file as it came, and no note of the masking rules.
    const db = await result(indexedDB.open(RUNS_DB));
    const tx = db.transaction([PIECES, RUNS, META], "readwrite");
    const pieces = await result(tx.objectStore(PIECES).getAll() as IDBRequest<{ seq: number; json: Uint8Array }[]>);
    for (const piece of pieces) {
      const json = new TextDecoder().decode(piece.json).replace(/"bodyBase64":"[^"]*"/g, `"bodyBase64":"${old.toString("base64")}"`);
      tx.objectStore(PIECES).put({ ...piece, json: new TextEncoder().encode(json) });
    }
    tx.objectStore(META).delete("mask-rules");
    await new Promise((resolve) => (tx.oncomplete = resolve));
    db.close();
    await closeRunsForTests();
    expect(await dump()).toContain(SECRET);
    expect(await scrubRuns()).toBe(1);
    expect(await dump()).not.toContain(SECRET);
    expect((await kept("l")).bodyBase64).toBeDefined();
    expect(await scrubRuns()).toBe(0);
  });

  it("can still be read when the disk has no room to note the upgrade", async () => {
    await desktop();
    await saveLookup(lookup("l", image(png())));
    const db = await result(indexedDB.open(RUNS_DB));
    const tx = db.transaction(META, "readwrite");
    tx.objectStore(META).delete("mask-rules");
    await new Promise((resolve) => (tx.oncomplete = resolve));
    db.close();
    await closeRunsForTests();
    const put = IDBObjectStore.prototype.put;
    const full = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.name === META) throw new DOMException("full", "QuotaExceededError");
      return put.apply(this, args);
    });
    try {
      expect((await kept("l")).bodyBase64).toBeDefined();
    } finally {
      full.mockRestore();
    }
  });
});

/** An EXIF segment as a camera writes one: the orientation among other tags, here a comment, a GPS block and a thumbnail. */
function exif(order: "II" | "MM", orientation: number, type = 3, count = 1): Buffer {
  const le = order === "II";
  const u16 = (n: number) => { const b = Buffer.alloc(2); b[le ? "writeUInt16LE" : "writeUInt16BE"](n); return b; };
  const word = le ? l32 : u32;
  const entry = (tag: number, kind: number, n: number, value: Buffer) => bytes(u16(tag), u16(kind), word(n), value, Buffer.alloc(4 - value.length));
  const note = Buffer.from("made-up camera note 7731\0");
  const extra = 8 + 2 + 3 * 12 + 4;
  return segment(0xe1, bytes("Exif\0\0", order, u16(42), word(8), u16(3),
    entry(0x010e, 2, note.length, word(extra)), entry(0x0112, type, count, u16(orientation)), entry(0x8825, 4, 1, word(extra + note.length)), word(0),
    note, "made-up GPS 51.5N", [0xff, 0xd8], "made-up thumbnail", [0xff, 0xd9]));
}
/** All that is left of it: one tag. */
const turned = (orientation: number) => segment(0xe1, bytes("Exif\0\0MM", [0, 42], u32(8), [0, 1], [1, 0x12, 0, 3], u32(1), [0, orientation, 0, 0], u32(0)));

describe("the rotation of a rebuilt JPEG", () => {
  const rebuilt = (file: Buffer) => Buffer.from(rebuildImage(new Uint8Array(file))!);

  it.each(["II", "MM"] as const)("is kept from %s EXIF, and nothing else of it", (order) => {
    for (let orientation = 1; orientation <= 8; orientation++) {
      const once = rebuilt(jpeg([exif(order, orientation)]));
      expect(once).toEqual(jpeg([turned(orientation)]));
      expect(rebuilt(once)).toEqual(once);
    }
  });

  it("is taken from the first segment that has one", () => {
    expect(rebuilt(jpeg([segment(0xe1, Buffer.from("http://ns.adobe.com/xap/1.0/\0x")), exif("MM", 6), exif("II", 3)]))).toEqual(jpeg([turned(6)]));
  });

  const whole = exif("MM", 6).subarray(4);
  const altered = (at: number, value: number) => { const b = Buffer.from(whole); b[at] = value; return segment(0xe1, b); };
  it.each([
    ["the value 0", exif("MM", 0)],
    ["the value 9", exif("II", 9)],
    ["a value of another type", exif("MM", 6, 4)],
    ["more than one value", exif("MM", 6, 3, 2)],
    ["an unknown byte order", segment(0xe1, Buffer.from(exif("II", 6).subarray(4).toString("latin1").replace("II", "XX"), "latin1"))],
    ["a wrong TIFF mark", altered(9, 43)],
    ["a directory outside the segment", altered(10, 0xff)],
    ["more entries than there are", segment(0xe1, whole.subarray(0, 20))],
    ["a segment cut short", segment(0xe1, whole.subarray(0, 10))],
  ])("is not kept from EXIF with %s", (_name, extra) => {
    expect(rebuilt(jpeg([extra]))).toEqual(jpeg([]));
  });
});

// ---- Rows ----

const token = (i: number) => `made-up/token+${String(i).padStart(4, "0")}=zz`;

describe("a credential learned after a part of it was masked", () => {
  const short = "same-prefix-";
  const long = `${short}new-synthetic-tail`;
  const head = "new-synthetic-head";
  const other = `${head}-same-suffix`;

  async function running(id: string) {
    const record = csvRecord(csv(id, [outcome("shorter-one-1234", `first ${long} then ${other}`), outcome(short, ""), outcome("-same-suffix", ""), outcome(long, ""), outcome(other, "")]));
    const counts = { unit: "rows" as const, passed: 0, failed: 0, planned: 5 };
    const writer = new RunWriter(record.head, counts, { listings: csvListings });
    // Each is saved before the next is known.
    for (const item of record.items) {
      writer.add(item, counts);
      await writer.finish(record.head, { at: "running" });
    }
    await writer.finish(record.head);
  }

  it.fails("known limit: overlapping credentials leave fragments readable while the run is written", async () => {
    await desktop();
    await running("c");
    const stored = await dump();
    expect(stored).not.toContain("new-synthetic-tail");
    expect(stored).not.toContain(head);
  });

  // Known limit. The run was saved with a shorter secret masked inside the longer value, and what it was before is gone.
  // Taking any piece beside a mask for the rest of a secret also took ordinary text, so the rest stays readable.
  it.fails("known limit: the rest of a secret added after a part of it was saved as a mask stays readable after a reload", async () => {
    await desktop({ env: { a: short, b: "-same-suffix" } });
    await saveRun(csv("c", [outcome("x", `first ${long} then ${other} and ${head}-same-suffix.`)]));
    await closeRunsForTests();
    setSecrets("env", { a: short, b: "-same-suffix", c: long, d: other });
    await scrubRuns();
    const stored = await dump();
    expect(stored).not.toContain("new-synthetic-tail");
    expect(stored).not.toContain(head);
    expect(JSON.stringify((await readRun("c"))!.items)).toContain(`first ${SECRET_MASK} then ${SECRET_MASK}`);
  });

  // Known limit, also with the app open. An answer that nothing was masked in when it was saved is not held as it was,
  // so once a shorter secret has been masked in it, the longer one that arrives later is not found.
  it.fails("known limit: an answer saved unmasked, then masked in part while the run is written, keeps the rest readable", async () => {
    await desktop();
    const first = outcome("shorter-one-1234", `answer ${long}`);
    const record = csvRecord(csv("c", [{ ...first, request: { ...(first as SendOutcome & { ok: true }).request!, headers: [] } } as SendOutcome, outcome(short, ""), outcome(long, "")]));
    const counts = { unit: "rows" as const, passed: 0, failed: 0, planned: 3 };
    const writer = new RunWriter(record.head, counts, { listings: csvListings });
    for (const item of record.items) {
      writer.add(item, counts);
      await writer.finish(record.head, { at: "running" });
    }
    await writer.finish(record.head);
    expect(await dump()).not.toContain("new-synthetic-tail");
  });

  it("keeps ordinary text beside a mask when a secret ends the same way, through save, reload and the upgrade cleanup", async () => {
    await desktop({ env: { other: "other-secret-invoice.pdf" } });
    const text = `Reference ${SECRET_MASK}invoice.pdf. Done.`;
    const body = async () => ((await readRun("c"))!.items[0] as { outcome: SendOutcome & { ok: true } }).outcome.response.body;
    await saveRun(csv("c", [outcome("shorter-one-1234", text)]));
    expect(await body()).toBe(text);
    // As after an upgrade: no note of the masking rules, so all that was saved is masked again.
    const db = await result(indexedDB.open(RUNS_DB));
    const tx = db.transaction(META, "readwrite");
    tx.objectStore(META).delete("mask-rules");
    await new Promise((resolve) => (tx.oncomplete = resolve));
    db.close();
    await closeRunsForTests();
    expect(await scrubRuns()).toBe(1);
    expect(await body()).toBe(text);
  });

  it("is found in UTF-16 read as text", async () => {
    await desktop();
    await saveRun(csv("c", [outcome(SECRET, [...SECRET].join("\0"))]));
    expect(await dump()).not.toContain(SECRET);
  });

  // Nothing the masking of each secret on its own takes out may be left by the one that looks for all of them.
  it("masks all that a search for each one would", () => {
    const all = ["test", "abc12", "abc12345", "aaaabbbb", "bbbbcccc", "abc12345longtail", "00 =%'&</+>\\", "café👋", "☃==\t\n", "a\u0000b\"c", ...Array.from({ length: 40 }, (_, i) => token(i))];
    const finder = new SecretFinder();
    finder.add(all);
    const expanded = withEncodedForms(all);
    for (const [i, secret] of all.entries()) {
      for (let pad = 0; pad < 20; pad++) {
        // Each way a value can be written, one at a time, so that none is found only because another is there.
        const forms = [secret, encodeURIComponent(secret.replace(/[\uD800-\uDFFF]/gu, "\uFFFD")), JSON.stringify(secret).slice(1, -1), secret.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;"), secret.replaceAll('"', '""')];
        for (const form of forms) {
          const text = `${".".repeat(pad)}${form}:${all[(i + pad * 7) % all.length]}`;
          const found = finder.find(JSON.stringify({ body: text }));
          expect(maskSecrets(text, found), text).toBe(maskSecrets(text, expanded));
        }
      }
    }
  });

  // A secret cut in the middle of a character of two halves, as it stands beside the other half in a text.
  it("finds a secret that begins or ends with half a character", () => {
    const halves = ["last\ud83d", "\udc4bfirst"];
    const finder = new SecretFinder();
    finder.add(halves);
    for (const text of ["last👋next", "hello👋first"]) expect(maskSecrets(text, finder.find(JSON.stringify({ body: text }))), text).toBe(maskSecrets(text, halves));
  });
});

describe("a numeric capture added to a saved run", () => {
  it.each([2, 61])("is masked by a credential of another of %i rows", async (size) => {
    await desktop();
    const rows = Array.from({ length: size }, (_, i) => outcome(i === 0 ? "01234567" : token(i), JSON.stringify({ n: i === 1 ? 1234567 : 0 })));
    await saveRun(csv("c", rows));
    const cells = await addRunColumn("c", { id: "n", label: "N", path: "$.n" }, new Map(rows.map((r, i) => [i, r])));
    expect(cells.get(1)).toMatchObject({ value: SECRET_MASK });
    expect(JSON.stringify((await readRun("c"))!.items[1])).toContain(`"captures":[{"status":"ok","value":"${SECRET_MASK}"`);
  });

  // Known limit. Which credentials the run sent is not kept once the app has closed, so an answer given again for a new
  // column can no longer be matched against them.
  it.fails("known limit: is not masked by a credential of another row after a restart, when no answers are given", async () => {
    await desktop();
    const rows = Array.from({ length: 61 }, (_, i) => outcome(i === 0 ? "01234567" : token(i), JSON.stringify({ n: i === 1 ? 1234567 : 0 })));
    await saveRun(csv("c", rows));
    await closeRunsForTests();
    const cells = await addRunColumn("c", { id: "n", label: "N", path: "$.n" }, new Map());
    expect(cells.get(1)).toMatchObject({ value: SECRET_MASK });
  });
});

// ---- Certificates ----

describe("a certificate field with a value of another type", () => {
  const hidden = "made-up-passphrase-2";
  const nest = { passphrase: hidden };
  const details = { subject: "s", issuer: "i", notBefore: 0, notAfter: 1, sha256: "ab" };

  it("is not kept at import, load or export", async () => {
    const entry = { id: "x", name: "N", enabled: nest, patterns: ["api.test", nest], ca: { count: nest, details: { ...details, subject: nest, notAfter: nest } }, client: { format: nest, separateKey: nest, hasPassphrase: nest, keyUnencrypted: nest, details: nest }, caOnly: nest, needsFile: nest };
    const imported = await importCertificates([{ ...entry, files: { caData: "AAAA" } }], [], async () => ({ ca: { count: 1, details: { ...details, issuer: nest as never } } }));
    expect(JSON.stringify(imported.entries)).not.toContain(hidden);
    expect(JSON.stringify(await certificatesForExport([entry as never].map((e: object) => ({ ...e, needsFile: false }) as never), false))).not.toContain(hidden);
    saveCertificates([entry as never]);
    expect(JSON.stringify(loadCertificates())).not.toContain(hidden);
    resetCertificateCache();
    localStorage.setItem("rest-runner.certificates", JSON.stringify([entry]));
    expect(JSON.stringify(loadCertificates())).not.toContain(hidden);
    expect(loadCertificates()[0].enabled).toBe(false);
  });
});

describe("the scrub while a run is being written", () => {
  const marker = "fixture-cross-row-redaction-532";
  const saved = "fixture-saved-secret-771";

  async function running(rows: readonly SendOutcome[]) {
    const record = csvRecord(csv("active-scrub", rows));
    const counts = { unit: "rows" as const, passed: 0, failed: 0, planned: rows.length };
    const writer = new RunWriter(record.head, counts, { listings: csvListings });
    for (const item of record.items) writer.add(item, counts);
    await writer.finish(record.head, { at: "running" });
  }

  it("leaves nothing readable that was masked before it ran", async () => {
    await desktop({ env: { a: saved } });
    await running([outcome("fixture-other-284", `Echo ${marker} ${btoa(marker)} ${saved}`), outcome(marker, `left\0${marker}\0right`)]);
    const masks = (text: string) => text.split(SECRET_MASK).length - 1;
    const before = await dump();
    expect(before).not.toContain(marker);
    expect(before).not.toContain(saved);
    setSecrets("env", { unrelated: "fixture-unrelated-331" });
    expect(await scrubRuns()).toBe(1);
    const after = await dump();
    expect(after).not.toContain(marker);
    expect(after).not.toContain(btoa(marker));
    expect(after).not.toContain(saved);
    expect(masks(after)).toBeGreaterThanOrEqual(masks(before));
  });
});

describe("NUL separators beside a masked value", () => {
  const credential = "fixture-plain-text-credential";

  it("stay where they are when a saved response is scrubbed", async () => {
    await desktop();
    await saveRun(csv("nul-separated", [outcome("fixture-other-304", `left\0right:${credential}:end\0tail`)]));
    setSecrets("env", { newlyKnown: credential });
    expect(await scrubRuns()).toBe(1);
    const row = (await readRun("nul-separated"))!.items[0] as { outcome: SendOutcome & { ok: true } };
    expect(row.outcome.response.body.split("\0")).toEqual(["left", `right:${SECRET_MASK}:end`, "tail"]);
  });

  it("go only with the span they are inside", () => {
    const wide = [...credential].join("\0");
    expect(maskSecrets(`a\0b ${wide}\0z ${credential}\0${credential}\0end`, [credential])).toBe(`a\0b ${SECRET_MASK}\0z ${SECRET_MASK}\0${SECRET_MASK}\0end`);
  });
});

describe("an EXIF directory without its end", () => {
  it.each(["II", "MM"] as const)("gives no orientation, byte order %s", (order) => {
    const little = order === "II";
    const b16 = (n: number) => (little ? [n, 0] : [0, n]);
    const b32 = (n: number) => (little ? [n, 0, 0, 0] : [0, 0, 0, n]);
    const entry = [...b16(1), ...(little ? [0x12, 1] : [1, 0x12]), ...b16(3), ...b32(1), ...b16(6), 0, 0];
    // The four bytes that say where the next directory is are cut short.
    for (const next of [0, 3]) {
      const data = bytes("Exif\0\0", order, b16(42), b32(8), entry, new Array(next).fill(0));
      expect(Buffer.from(rebuildImage(jpeg([segment(0xe1, data)]))!)).toEqual(jpeg([]));
    }
  });
});

describe("a picture with no width or no height", () => {
  const no = (image: Buffer) => expect(rebuildImage(image)).toBeNull();

  it.each([[0, 1], [1, 0]])("is not kept, %i by %i", (width, height) => {
    const ihdr = chunk("IHDR", bytes(u32(width), u32(height), [8, 6, 0, 0, 0]));
    no(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], ihdr, chunk("IDAT", Buffer.from([0x78, 0x9c, 1, 2])), chunk("IEND", Buffer.alloc(0))));
    no(bytes([0xff, 0xd8], segment(0xdb, Buffer.alloc(65)), segment(0xc0, Buffer.from([8, 0, height, 0, width, 1, 1, 0x11, 0])), segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), [0x12, 0xff, 0xd9]));
    const gifOf = (screen: number[], frame: number[]) => bytes("GIF89a", screen, [0x80, 0, 0], [0, 0, 0, 255, 255, 255], [0x2c, 0, 0, 0, 0], frame, [0], [2, 2, 0x44, 0x01, 0, 0x3b]);
    no(gifOf([width, 0, height, 0], [1, 0, 1, 0]));
    no(gifOf([1, 0, 1, 0], [width, 0, height, 0]));
    const vp8 = riffChunk("VP8 ", Buffer.from([0x10, 0, 0, 0x9d, 0x01, 0x2a, width, 0, height, 0]));
    no(bytes("RIFF", l32(4 + vp8.length), "WEBP", vp8));
  });
});
