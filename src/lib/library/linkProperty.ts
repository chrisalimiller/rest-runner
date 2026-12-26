import { expect } from "vitest";
import { cleanCollections, remove, type Collection } from "../collections";
import { cleanFlows } from "../flows/flows";
import { toFlowsFile } from "../flows/flowFile";
import { computeImport, defaultChoice, resolutionsFor, scanText, type ImportChoice } from "../importFlow";
import { requestFinder, resolveSuites } from "../testing/caseRequest";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import { toSuitesFile } from "../testing/suiteFile";
import { cleanSuites } from "../testing/suites";
import type { SavedSuite, TestSuite } from "../testing/types";
import { cleanTools } from "../tools/tools";
import { toToolsFile } from "../tools/toolsFile";
import { toWorkspaceFile, type Workspace } from "../workspace";
import { idsIn } from "./importLinks";
import { Gen, lookup, oldSide, recordSends, rng, type OldWorkspace, type Runnable } from "./linkTestHelper";
import { relinkSettled, settleLinks } from "./links";

/**
 * The seeds of the property tests. Each function checks one made-up workspace.
 * By hand, in parts: FROM=1 SEEDS=5000 npx vitest run src/lib/library/property
 */
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
export const SEEDS = Number(env.SEEDS ?? 2000);
const FROM = Number(env.FROM ?? 1);
export const LONG = 60 * 60 * 1000;

export async function eachSeed(check: (seed: number) => Promise<void>): Promise<void> {
  for (let seed = FROM; seed < FROM + SEEDS; seed++) await check(seed);
}

const reload = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** What the first start of the new version makes of it. */
export function migrated(w: OldWorkspace): Workspace {
  const collections = cleanCollections(reload(w.collections));
  return { collections, environments: [], suites: cleanSuites(reload(w.suites), requestFinder(collections)), flows: cleanFlows(reload(w.flows)), tools: cleanTools(reload(w.tools)) };
}

/** Written to storage and read back before it runs, as the app does it. */
export function newSide(w: Workspace): Runnable {
  const collections = cleanCollections(reload(w.collections));
  const suites = resolveSuites(cleanSuites(reload(w.suites), requestFinder(collections)), collections);
  return { suites, flows: cleanFlows(reload(w.flows)), tools: cleanTools(reload(w.tools)), find: lookup(collections) };
}

type Vars = Record<string, string>;
function same(seed: number, was: unknown, is: unknown): void {
  if (JSON.stringify(was) !== JSON.stringify(is)) expect(is, `seed ${seed}`).toEqual(was);
}
const cases = (suites: SavedSuite[]) => suites.flatMap((s) => s.cases);

/** True when the workspace sends the same before and after the migration. */
export async function migrationHolds(seed: number): Promise<boolean> {
  const g = new Gen(rng(seed));
  const w = g.workspace();
  const vars = g.vars();
  const [a, b] = [await recordSends(oldSide(w), vars), await recordSends(newSide(migrated(w)), vars)];
  return JSON.stringify(a.log) === JSON.stringify(b.log);
}

export async function checkMigration(seed: number, kinds: Record<string, number>): Promise<void> {
  const g = new Gen(rng(seed));
  const w = g.workspace();
  const vars = g.vars();
  const next = migrated(w);
  for (const c of cases(next.suites)) {
    const kind = c.request.kind === "own" ? "own" : Object.keys(c.request.overrides).length > 0 ? "overrides" : "linked";
    kinds[kind] = (kinds[kind] ?? 0) + 1;
  }
  same(seed, (await recordSends(oldSide(w), vars)).log, (await recordSends(newSide(next), vars)).log);
}

/** With the real sandbox: a script cannot change the request it was given, or the saved one. */
export async function checkRealScripts(seed: number): Promise<void> {
  const real = (s: TestSuite): TestSuite => ({
    ...s,
    cases: s.cases.map((c) => ({ ...c, preScript: `const q = rr.request; try { q.url = "https://changed"; } catch {} rr.vars.set("seen", String(q.body ?? "").length + q.method);`, postScript: `rr.vars.set("token", rr.response.json().token)` })),
  });
  const plain = (code: string) => (/^(set |fail|log )/m.test(code) ? code.replace(/^(set |fail|log ).*$/gm, `rr.vars.set("id", rr.request.url.length + "x")`) : code);
  const g = new Gen(rng(seed));
  const w = g.workspace();
  const vars = g.vars();
  const run = (side: Runnable) => recordSends({ ...side, suites: side.suites.map(real) }, vars, (code, ctx, ms, signal) => inlineScriptRunner(plain(code), ctx, ms, signal));
  same(seed, (await run(oldSide(w))).log, (await run(newSide(migrated(w)))).log);
}

/** Deleting requests, examples, folders or collections changes nothing a case sends, and Undo links the cases again. */
export async function checkDelete(seed: number): Promise<number> {
  const g = new Gen(rng(seed));
  const w = { ...g.workspace(), flows: [], tools: [] };
  const vars = g.vars();
  const m = migrated(w);
  const ids = [...idsIn(m.collections)];
  let after = m.collections;
  for (let i = 0; i <= g.int(3); i++) after = remove(after, g.pick(ids));
  const s = settleLinks(m.collections, after, m.suites);
  const { log } = await recordSends(oldSide(w), vars);
  same(seed, log, (await recordSends(newSide({ ...m, collections: after, suites: s.suites }), vars)).log);
  const back = relinkSettled(m.collections, s.suites, s.settled);
  same(seed, m.suites, back);
  return s.settled.length;
}

/** The workspace some time later: requests edited and removed. */
function edited(g: Gen, w: OldWorkspace): OldWorkspace {
  const copy = structuredClone(w);
  const walk = (items: Collection["items"]): Collection["items"] =>
    items
      .filter(() => !g.chance(0.15))
      .map((i) => (i.kind === "folder" ? { ...i, items: walk(i.items) } : { ...i, request: g.vary(i.request, 0.15), examples: i.examples.filter(() => !g.chance(0.2)).map((e) => ({ ...e, request: g.vary(e.request, 0.15) })) }));
  copy.collections = copy.collections.map((c) => ({ ...c, items: walk(c.items) }));
  return copy;
}

/** The file as 0.3.10 writes it: whole requests in the cases. */
const oldFile = (w: OldWorkspace) => JSON.stringify({ app: "rest-runner", kind: "workspace", version: 7, toolsVersion: 7, exportedAt: "", environments: [], ...w });

type Named = { id: string; name: string };

/** Runs what an import landed under the file's names, and compares it with what the same items sent where they came from. */
async function checkLanded(seed: number, origin: OldWorkspace, vars: Vars, here: Workspace, now: Workspace, choices: ImportChoice[], parts: { suites: boolean; flows: boolean; tools: boolean }): Promise<void> {
  const side = newSide(now);
  const take = <T extends Named>(list: T[], mine: Named[], file: Named[]): T[] =>
    file.map((x) => {
      const clash = mine.find((m) => m.name === x.name);
      const choice = choices.find((c) => c.item.name === x.name && [c.item.suite, c.item.flow, c.item.tool].some((i) => i?.id === x.id))!;
      const old = new Set(mine.map((m) => m.id));
      const landed = clash && choice.resolution === "replace" ? list.find((y) => y.id === clash.id) : list.find((y) => !old.has(y.id) && y.name.replace(/( \(\d+\))+$/, "") === x.name);
      return { ...landed!, name: x.name };
    });
  const was = oldSide(origin);
  if (parts.suites) {
    const suites = take(side.suites, here.suites, origin.suites);
    same(seed, (await recordSends({ ...was, flows: [], tools: [] }, vars)).log, (await recordSends({ ...side, suites, flows: [], tools: [] }, vars)).log);
  }
  if (!parts.flows && !parts.tools) return;
  const only = async (r: Runnable) => {
    const { log } = await recordSends(r, vars, undefined, true);
    // A message that a flow cannot run quotes the suite's name, which "keep both" numbers.
    return log.map((x) => (Array.isArray(x) && x[0] === "not run" ? ["not run", String(x[1]).replace(/( \(\d+\))+"/g, '"')] : x));
  };
  same(
    seed,
    await only({ ...was, flows: parts.flows ? was.flows : [], tools: parts.tools ? was.tools : [] }),
    await only({ ...side, flows: parts.flows ? take(side.flows, here.flows, origin.flows) : [], tools: parts.tools ? take(side.tools, here.tools, origin.tools) : [] }),
  );
}

function importInto(seed: number, g: Gen, here: Workspace, text: string, leaveOut: number): { now: Workspace; choices: ImportChoice[]; whole: boolean } {
  const scan = scanText("file.json", text);
  expect(scan.error, `seed ${seed}`).toBeUndefined();
  const choices = scan.items.map((item): ImportChoice => ({ ...defaultChoice(item), checked: item.kind !== "collection" || !g.chance(leaveOut), resolution: g.pick(resolutionsFor(item.kind)) }));
  const now = computeImport(here, choices).workspace;
  const all = now.collections.flatMap((c) => [c.id, ...idList(c.items)]);
  expect(new Set(all).size, `seed ${seed}: an id is there twice`).toBe(all.length);
  expect(resolveSuites(now.suites, now.collections).flatMap((s) => s.cases).filter((c) => c.blocked), `seed ${seed}: a case lost its request`).toEqual([]);
  return { now, choices, whole: choices.every((c) => c.checked) };
}
const idList = (items: Collection["items"]): string[] => items.flatMap((i) => (i.kind === "folder" ? [i.id, ...idList(i.items)] : [i.id, ...i.examples.map((e) => e.id)]));

/** Half the time the workspace here is an edited copy of the file's (same ids), else a stranger with the same names. */
const receiver = (g: Gen, seed: number, origin: OldWorkspace) => migrated(g.chance(0.5) ? edited(g, origin) : new Gen(rng(seed + 1e6), "h").workspace());

/**
 * A workspace file, old or new, sends what it sent where it came from, whichever answers the user gives, and again when it is imported
 * a second time. Only a collection that was left out takes the requests of flows and tools with it.
 */
export async function checkImport(seed: number): Promise<void> {
  const g = new Gen(rng(seed), "f");
  const origin = g.workspace();
  const vars = g.vars();
  let here = receiver(g, seed, origin);
  const file = migrated(origin);
  const text = g.chance(0.4) ? oldFile(origin) : toWorkspaceFile(file.collections, [], file);
  for (let round = 0; round < 2; round++) {
    const { now, choices, whole } = importInto(seed, g, here, text, 0.1);
    await checkLanded(seed, origin, vars, here, now, choices, { suites: true, flows: whole, tools: whole });
    here = now;
  }
}

/** The same for a suites, flows and tools file, which bring only the requests they use. */
export async function checkOwnFiles(seed: number): Promise<void> {
  const g = new Gen(rng(seed), "f");
  const origin = g.workspace();
  const vars = g.vars();
  const here = receiver(g, seed, origin);
  const file = migrated(origin);
  const inFlows = new Set(origin.flows.flatMap((f) => f.nodes.flatMap((n) => (n.type === "run-suite" || n.type === "run-case" ? [n.suiteId] : []))));
  const files = [
    { text: toSuitesFile(file.suites, file.collections), origin, parts: { suites: true, flows: false, tools: false } },
    { text: toFlowsFile(file.flows, file.suites, file.collections), origin: { ...origin, suites: origin.suites.filter((s) => inFlows.has(s.id)) }, parts: { suites: true, flows: true, tools: false } },
    { text: toToolsFile(file.tools, file.collections), origin, parts: { suites: false, flows: false, tools: true } },
  ];
  for (const f of files) {
    if (scanText("file.json", f.text).items.length === 0) continue;
    let mine = here;
    for (let round = 0; round < 2; round++) {
      const { now, choices } = importInto(seed, g, mine, f.text, 0);
      await checkLanded(seed, f.origin, vars, mine, now, choices, f.parts);
      mine = now;
    }
  }
}
