import { describe, expect, it } from "vitest";
import { cleanCollections, locate, remove } from "../collections";
import { cleanFlows } from "../flows/flows";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import { cleanSuites } from "../testing/suites";
import type { TestSuite } from "../testing/types";
import { cleanTools } from "../tools/tools";
import type { RequestDef } from "../types";
import { cleanSavedSuites, REQUEST_PARTS, requestFinder, resolveSuite, type RequestPart, type SavedSuite } from "../testing/caseRequest";
import { importLinked, type FileImport, type LinkWorkspace } from "./importLinks";
import { Gen, recordSends, rng, type OldWorkspace, type Runnable } from "./linkTestHelper";
import { relinkSettled, settleLinks } from "./links";

/** SEEDS=20000 npx vitest run src/lib/library/migration.property.test.ts. FROM is the first seed, so that several processes can share the work. */
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const SEEDS = Number(env.SEEDS ?? 300);
const FROM = Number(env.FROM ?? 1);
const LAST = FROM + SEEDS - 1;
const LONG = 60 * 60 * 1000;

const reload = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** The frozen reader: what 0.3.10 runs. Uses today's clean functions and the case's own copy, nothing new. */
function oldSide(w: OldWorkspace): Runnable {
  const collections = cleanCollections(reload(w.collections));
  const find = (id: string): RequestDef | null => {
    const at = locate(collections, id);
    return at?.kind === "request" ? at.node.request : at?.kind === "example" ? at.example.request : null;
  };
  return { suites: cleanSuites(reload(w.suites)), flows: cleanFlows(reload(w.flows)), tools: cleanTools(reload(w.tools)), find };
}

function migrated(w: OldWorkspace, skip?: RequestPart): LinkWorkspace {
  const collections = cleanCollections(reload(w.collections));
  return { collections, suites: cleanSavedSuites(reload(w.suites), requestFinder(collections), skip), flows: cleanFlows(reload(w.flows)), tools: cleanTools(reload(w.tools)) };
}

/** Written to storage and read back before it runs. */
function newSide(w: LinkWorkspace): Runnable {
  const collections = cleanCollections(reload(w.collections));
  const find = requestFinder(collections);
  return { suites: cleanSavedSuites(reload(w.suites), find).map((s) => resolveSuite(s, find)), flows: cleanFlows(reload(w.flows)), tools: cleanTools(reload(w.tools)), find };
}

const cases = (suites: SavedSuite[]) => suites.flatMap((s) => s.cases);
const tally = (suites: SavedSuite[], n: Record<string, number>) => {
  for (const c of cases(suites)) {
    const k = c.request.kind === "own" ? "own" : Object.keys(c.request.overrides).length ? "linked with overrides" : "linked, nothing stored";
    n[k] = (n[k] ?? 0) + 1;
  }
};

describe("migrating cases to links", () => {
  it(`sends the same before and after, for ${SEEDS} workspaces`, async () => {
    const n: Record<string, number> = { sends: 0 };
    for (let seed = FROM; seed <= LAST; seed++) {
      const g = new Gen(rng(seed));
      const w = g.workspace();
      const vars = g.vars();
      const next = migrated(w);
      tally(next.suites, n);
      const a = await recordSends(oldSide(w), vars);
      const b = await recordSends(newSide(next), vars);
      n.sends += a.sends;
      if (JSON.stringify(a.log) !== JSON.stringify(b.log)) expect(b.log, `seed ${seed}`).toEqual(a.log);
    }
    console.log(`migration ${FROM}-${LAST}`, JSON.stringify(n));
    expect(n.sends).toBeGreaterThan(SEEDS);
  }, LONG);

  it("sends the same with the real script sandbox", async () => {
    const real = (s: TestSuite): TestSuite => ({
      ...s,
      cases: s.cases.map((c) => ({ ...c, preScript: `const q = rr.request; try { q.url = "https://changed"; } catch {} rr.vars.set("seen", String(q.body ?? "").length + q.method);`, postScript: `rr.vars.set("token", rr.response.json().token)` })),
    });
    const plain = (code: string) => (/^(set |fail|log )/m.test(code) ? code.replace(/^(set |fail|log ).*$/gm, `rr.vars.set("id", rr.request.url.length + "x")`) : code);
    for (let seed = 1; seed <= Math.min(200, SEEDS); seed++) {
      const g = new Gen(rng(seed));
      const w = g.workspace();
      const vars = g.vars();
      const run = (side: Runnable) => recordSends({ ...side, suites: side.suites.map(real) }, vars, (code, ctx, ms, signal) => inlineScriptRunner(plain(code), ctx, ms, signal));
      const a = await run(oldSide(w));
      const b = await run(newSide(migrated(w)));
      expect(b.log, `seed ${seed}`).toEqual(a.log);
    }
  }, LONG);

  it.each(REQUEST_PARTS)("goes red when %s is forgotten in the comparison", async (part) => {
    for (let seed = 1; seed <= 2000; seed++) {
      const g = new Gen(rng(seed));
      const w = g.workspace();
      const vars = g.vars();
      const a = await recordSends(oldSide(w), vars);
      const b = await recordSends(newSide(migrated(w, part)), vars);
      if (JSON.stringify(a.log) !== JSON.stringify(b.log)) return;
    }
    throw new Error(`2000 workspaces did not notice that ${part} is ignored`);
  }, LONG);
});

describe("deleting requests that cases link to", () => {
  it(`keeps every case's sends, and Undo brings the links back, for ${SEEDS} workspaces`, async () => {
    let settledCount = 0;
    for (let seed = FROM; seed <= LAST; seed++) {
      const g = new Gen(rng(seed));
      const w = { ...g.workspace(), flows: [], tools: [] };
      const vars = g.vars();
      const m = migrated(w);
      const ids = m.collections.flatMap((c) => [c.id, ...allNodeIds(c.items)]);
      let after = m.collections;
      for (let i = 0; i <= g.int(3); i++) after = remove(after, g.pick(ids));
      const s = settleLinks(m.collections, after, m.suites);
      settledCount += s.settled.length;
      const a = await recordSends(oldSide(w), vars);
      const b = await recordSends(newSide({ ...m, collections: after, suites: s.suites }), vars);
      if (JSON.stringify(a.log) !== JSON.stringify(b.log)) expect(b.log, `seed ${seed}`).toEqual(a.log);
      const back = relinkSettled(m.collections, s.suites, s.settled);
      expect(cases(back).map((c) => c.request.kind), `seed ${seed}`).toEqual(cases(m.suites).map((c) => c.request.kind));
      const c = await recordSends(newSide({ ...m, suites: back }), vars);
      if (JSON.stringify(a.log) !== JSON.stringify(c.log)) expect(c.log, `seed ${seed}`).toEqual(a.log);
    }
    console.log(`delete ${FROM}-${LAST}`, "settled cases", settledCount);
    expect(settledCount).toBeGreaterThan(0);
  }, LONG);
});

function allNodeIds(items: OldWorkspace["collections"][number]["items"]): string[] {
  return items.flatMap((i) => (i.kind === "folder" ? [i.id, ...allNodeIds(i.items)] : [i.id, ...i.examples.map((e) => e.id)]));
}

describe("importing", () => {
  /**
   * The file's suites, flows and tools must send what they sent where they came from, whichever answer the user gives.
   * The exceptions are the user's own choice: a collection that was left out takes its flows' and tools' requests with it.
   */
  it(`keeps what the file's items send, for ${SEEDS} pairs of workspaces`, async () => {
    const n: Record<string, number> = { sends: 0 };
    for (let seed = FROM; seed <= LAST; seed++) {
      const g = new Gen(rng(seed), "f");
      const origin = g.workspace();
      const vars = g.vars();
      // Half the time the workspace here is an edited copy of the file's origin (same ids), else a stranger with the same names.
      const here = migrated(g.chance(0.5) ? edited(g, origin) : new Gen(rng(seed + 1e6), "h").workspace());
      const file = migrated(origin);
      const answers: FileImport["answers"] = {};
      let left = false;
      for (const x of [...file.collections, ...file.suites, ...file.flows, ...file.tools]) answers[x.id] = g.pick(["merge", "replace", "keep-both"] as const);
      for (const c of file.collections) if (g.chance(0.1)) ((answers[c.id] = "skip"), (left = true));
      const { workspace, missing } = importLinked(here, [{ file, answers }]);
      expect(missing, `seed ${seed}`).toEqual([]);
      const ids = workspace.collections.flatMap((c) => [c.id, ...allNodeIds(c.items)]);
      expect(new Set(ids).size, `seed ${seed}: an id is there twice`).toBe(ids.length);

      const landed = (list: { id: string; name: string }[], mine: { id: string; name: string }[], item: { id: string; name: string }) => {
        const clash = mine.find((x) => x.name === item.name);
        return clash && answers[item.id] === "replace" ? clash.id : list.filter((x) => !mine.some((m) => m.id === x.id)).find((x) => x.name === item.name || x.name === `${item.name} (2)`)!.id;
      };
      // Names differ after keep-both, and nothing sends them, so both sides run under the file's names.
      const now = newSide(workspace);
      const take = <T extends { id: string; name: string }>(from: T[], list: T[], mine: T[]) => list.map((x) => ({ ...from.find((y) => y.id === landed(from, mine, x))!, name: x.name }));
      const suites = take(now.suites, file.suites as unknown as TestSuite[], here.suites as unknown as TestSuite[]);
      const was = oldSide(origin);
      const a = await recordSends({ ...was, flows: [], tools: [] }, vars);
      const b = await recordSends({ ...now, suites, flows: [], tools: [] }, vars);
      n.sends += a.sends;
      if (JSON.stringify(a.log) !== JSON.stringify(b.log)) expect(b.log, `seed ${seed}`).toEqual(a.log);
      n.pairs = (n.pairs ?? 0) + 1;
      if (left) continue;
      const flows = take(now.flows, file.flows, here.flows);
      const tools = take(now.tools, file.tools, here.tools);
      const e = await recordFlowsAndTools(was, vars);
      const f = await recordFlowsAndTools({ ...now, flows, tools }, vars);
      if (JSON.stringify(e) !== JSON.stringify(f)) expect(f, `seed ${seed}`).toEqual(e);
      n.withFlows = (n.withFlows ?? 0) + 1;
    }
    console.log(`import ${FROM}-${LAST}`, JSON.stringify(n));
  }, LONG);
});

/** Only the flow and tool part of the log: the suites that were already here differ, and are not part of it. */
async function recordFlowsAndTools(side: Runnable, vars: Record<string, string>): Promise<unknown[]> {
  const { log } = await recordSends(side, vars);
  const at = log.findIndex((x) => Array.isArray(x) && (x[0] === "flow" || x[0] === "tool"));
  // A message that a flow cannot run quotes the suite's name, which "keep both" numbers.
  return at < 0 ? [] : log.slice(at).map((x) => (Array.isArray(x) && x[0] === "not run" ? ["not run", String(x[1]).replace(/ \(\d+\)"/g, '"')] : x));
}

/** The same workspace some time later: requests edited and removed. */
function edited(g: Gen, w: OldWorkspace): OldWorkspace {
  const copy = structuredClone(w);
  const walk = (items: OldWorkspace["collections"][number]["items"]): typeof items =>
    items
      .filter(() => !g.chance(0.15))
      .map((i) => (i.kind === "folder" ? { ...i, items: walk(i.items) } : { ...i, request: g.vary(i.request, 0.15), examples: i.examples.filter(() => !g.chance(0.2)).map((e) => ({ ...e, request: g.vary(e.request, 0.15) })) }));
  copy.collections = copy.collections.map((c) => ({ ...c, items: walk(c.items) }));
  return copy;
}
