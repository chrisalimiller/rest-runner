// The rows of a sheet without a screen: src/lib/sheet in a bare page that draws 45 rows as plain text. Made-up data.
// It is built from this worktree, so `--base` measures the same code as without it.
import { fileURLToPath } from "node:url";
import { build, type Rollup } from "vite";
import type { Limits } from "../lib/measure.mjs";
import { expect, test } from "../measure";

const blank = `http://127.0.0.1:${process.env.RR_VERIFY_PORT ?? 47631}/__rr/blank`;
const src = fileURLToPath(new URL("../../src/lib/", import.meta.url)).replaceAll("\\", "/");

/** Runs in the page. `plant` keeps it busy for so long inside the work that is measured, to prove that the limit notices. */
const harness = `
import { DEFAULT_BATCH_OPTIONS } from "${src}batch";
import { newRequest } from "${src}defaults";
import { configureSecretStore, createFakeBackend, initSecretStore, setBackend, setSecrets } from "${src}secretStore";
import { startRun } from "${src}runs/startRun";
import { watch } from "${src}runs/registry";
import { readRows } from "${src}sheet/readRows";
import { resultsOf } from "${src}sheet/results";
import { parseBlock, pasteBlock, replaceRows, rowOf, setCell } from "${src}sheet/sheet";
import { sheetRun } from "${src}sheet/sheetRun";
import { closeSheetsForTests, editSheet, openSheet, sheetsSaved, sheetState, startSheets } from "${src}sheet/sheetStore";
import { filterIds, sortIds } from "${src}sheet/view";

const COLUMNS = Array.from({ length: 20 }, (_, i) => "column " + i);
const value = (r, c) => "value " + ((r * 7919 + c * 31) % 10007) + " of " + c;
const cellsOf = (rows) => Array.from({ length: rows }, (_, r) => COLUMNS.map((_, c) => value(r, c)));
const busy = () => { for (const end = performance.now() + rr.plant; performance.now() < end; ); };
const table = document.createElement("table");
const said = document.createElement("p");
document.body.append(table, said);
let drawn = [];
const draw = (sheet, ids = sheet.order) => {
  ids.slice(0, 45).forEach((id, i) => {
    const row = rowOf(sheet, id);
    if (drawn[i] === row) return;
    const tr = document.createElement("tr");
    for (const cell of row.cells) tr.append(Object.assign(document.createElement("td"), { textContent: cell }));
    if (table.rows[i]) table.rows[i].replaceWith(tr); else table.append(tr);
    drawn[i] = row;
  });
};
const now = () => sheetState("r").sheet;
let turn = 0;
const text = cellsOf(10000).map((r) => r.join("\\t")).join("\\n");
const def = { ...newRequest(), id: "r", name: "Made up", url: "https://api.test/{{column 1}}" };
const csv = (rows) => new File([COLUMNS.join(",") + "\\n", ...Array.from({ length: rows }, (_, r) => COLUMNS.map((_, c) => value(r, c) + " padding").join(",") + "\\n")], "big.csv");
let big;
const steps = {
  edit() {
    const to = "typed " + ++turn;
    editSheet("r", (s) => (busy(), setCell(s, s.order[20], 3, to)));
    draw(now());
  },
  paste() {
    editSheet("r", (s) => (busy(), pasteBlock(s, { row: null, column: 0 }, parseBlock(text))));
    draw(now());
  },
  async open() {
    const sheet = await openSheet("r");
    busy();
    draw(sheet);
  },
  filter() {
    busy();
    draw(now(), filterIds(now(), { columns: { "column 2": "77" }, last: "" }, new Set(), resultsOf("r")));
  },
  sort() {
    busy();
    draw(now(), sortIds(now(), now().order, { column: 4, down: turn++ % 2 === 0 }, resultsOf("r")));
  },
  async file() {
    const read = await readRows(big);
    if (!read.ok) throw new Error(read.reason);
    busy();
    editSheet("r", (s) => replaceRows(s, read.table));
    draw(now());
    await sheetsSaved();
  },
  async run() {
    startRun(sheetRun(now(), "all", resultsOf("r"), { def, env: null, scriptVars: {} }).job, { ask: false });
    busy();
    while (!watch("csv:r").view.savedRunId) await new Promise((r) => setTimeout(r, 20));
  },
};
/** Fast because nothing happened is not fast. */
const proof = {
  edit: () => rowOf(now(), now().order[20]).cells[3] === "typed " + turn,
  paste: () => now().order.length === 10001 && rowOf(now(), now().order[10000]).cells[19] === value(9999, 19),
  open: () => now().order.length === 10000 && table.rows.length === 45,
  filter: () => [...table.rows].every((tr) => tr.cells[2].textContent.includes("77")),
  sort: () => [...table.rows].every((tr, i, all) => !i || Math.sign(new Intl.Collator(undefined, { numeric: true }).compare(tr.cells[4].textContent, all[i - 1].cells[4].textContent)) !== (turn % 2 ? 1 : -1)),
  file: () => now().order.length === 100000,
  run: () => [...resultsOf("r").values()].every((x) => x.status === "200") && resultsOf("r").size === 10000,
};
const settle = async () => {
  await sheetsSaved();
  await new Promise((r) => setTimeout(r, 100));
};
window.rr = {
  plant: 0,
  async fill(rows) {
    configureSecretStore({ timeoutMs: 20, retryDelaysMs: [] });
    setBackend(createFakeBackend());
    await initSecretStore();
    setSecrets("env", Object.fromEntries(Array.from({ length: 20 }, (_, i) => ["s" + i, "made-up-secret-" + String(i).padStart(2, "0") + "-val"])));
    await startSheets();
    editSheet("r", (s) => replaceRows({ ...s, options: DEFAULT_BATCH_OPTIONS }, { columns: COLUMNS, rows: cellsOf(rows), source: null }));
    await settle();
    draw(now());
  },
  async close() {
    await sheetsSaved();
    await closeSheetsForTests();
    drawn = [];
    table.replaceChildren();
    await startSheets();
  },
  makeFile() { big = csv(100000); return big.size; },
  settle,
  wait() { said.textContent = ""; },
  async go(step) { await steps[step](); said.textContent = "done"; setTimeout(() => { if (!proof[step]()) throw new Error(step + " did not do its work"); }, 50); },
};
document.addEventListener("keydown", (e) => { const step = document.body.dataset.step; if (step) void rr.go(step); });
document.body.dataset.ready = "yes";
`;

/** Answers at once, in place of src/lib/http.ts. Each answer is a task of its own, as one from the network is. */
const http = `
const arrive = () => new Promise((resolve) => { const { port1, port2 } = new MessageChannel(); port1.onmessage = () => (port1.close(), resolve()); port2.postMessage(0); });
export const sendRequest = async (request) => (await arrive(), { ok: true, request, sentAt: new Date().toISOString(), response: { status: 200, statusText: "", headers: [["content-type", "application/json"]], body: '{"id":1,"name":"' + "x".repeat(500) + '"}', sizeBytes: 520, durationMs: 1 } });
export const isTauri = () => false;
export const CANCELLED = "Request cancelled";
export const DEFAULT_RESPONSE_LIMIT = 4194304;
`;

interface Harness {
  plant: number;
  fill(rows: number): Promise<void>;
  close(): Promise<void>;
  makeFile(): number;
  settle(): Promise<void>;
  wait(): void;
}
declare const rr: Harness;

let bundle: Promise<string> | undefined;
async function bundled(): Promise<string> {
  const out = (await build({
    configFile: false,
    logLevel: "error",
    plugins: [
      {
        name: "bare-sheet",
        enforce: "pre",
        resolveId: (id) => (id === "bare-sheet" || /(^|\/)http$/.test(id) ? `\0${id.endsWith("http") ? "http" : id}` : null),
        load: (id) => (id === "\0bare-sheet" ? harness : id === "\0http" ? http : null),
      },
    ],
    build: { write: false, minify: true, rollupOptions: { input: "bare-sheet", output: { format: "iife" } } },
  })) as Rollup.RollupOutput;
  return out.output[0].code;
}

test.beforeEach(async ({ app }) => {
  test.setTimeout(120_000);
  await app.page.goto(blank);
  await app.page.setContent("<body></body>");
  await app.page.addScriptTag({ content: await (bundle ??= bundled()) });
  await app.page.waitForFunction(() => document.body.dataset.ready === "yes");
});

/** The key starts the clock, and it stops when the result is painted. Then the same with a planted slowdown has to fail. */
const cases: { name: string; step: string; limits: Limits; plant: number; times?: number; reset?: () => Promise<unknown>; before?: () => Promise<unknown> | unknown }[] = [
  { name: "edit a cell in 10,000 x 20", step: "edit", limits: { ms: 100 }, plant: 100 },
  { name: "paste 10,000 x 20", step: "paste", limits: { ms: 2000 }, plant: 2000, times: 3, reset: () => rr.fill(1) },
  { name: "open a saved sheet of 10,000 x 20", step: "open", limits: { ms: 1000 }, plant: 1000, reset: () => rr.close() },
  { name: "filter 10,000 x 20", step: "filter", limits: { ms: 100 }, plant: 100 },
  { name: "sort 10,000 x 20", step: "sort", limits: { ms: 100 }, plant: 100 },
  { name: "run 10,000 rows with instant answers", step: "run", limits: { longTaskMs: 200 }, plant: 200, times: 1 },
  { name: "read and save a CSV of 100,000 rows and about 50 MB", step: "file", limits: { longTaskMs: 200 }, plant: 200, times: 1, before: () => rr.makeFile() },
];

for (const { name, step, limits, plant, times = 5, reset, before } of cases) {
  test(name, async ({ app, measure }) => {
    const { page } = app;
    await page.evaluate(() => rr.fill(10_000));
    if (before) await page.evaluate(before);
    await page.evaluate((s) => (document.body.dataset.step = s), step);
    const measured = {
      times,
      reset: async () => {
        await page.evaluate(() => rr.settle());
        if (reset) await page.evaluate(reset);
        await page.evaluate(() => rr.wait());
      },
      run: () => page.keyboard.press("a"),
      done: () => document.querySelector("p")!.textContent === "done",
      limits,
    };
    await measure(name, measured);
    await page.evaluate((ms) => (rr.plant = ms), plant);
    await expect(measure(`${name}, slowed down`, { ...measured, times: 1 })).rejects.toThrow("slowed down");
  });
}
