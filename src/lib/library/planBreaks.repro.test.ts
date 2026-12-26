import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listRequests, locate, remove, updateRequest, type Collection } from "../collections";
import { newRequest } from "../defaults";
import { toFlowsFile } from "../flows/flowFile";
import { newEdge, newFlow, newNode } from "../flows/flows";
import type { Flow, RunRequestNode } from "../flows/types";
import { applyToAllClashes, computeImport, defaultChoice, scanText, type ImportChoice, type Resolution } from "../importFlow";
import { installStorageRedaction, uninstallStorageRedaction } from "../redactStorage";
import { resetSecretStoreForTests, setSecrets } from "../secretStore";
import { load, save } from "../storage";
import { runSuite } from "../testing/runner";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import { importSuitesFile, toSuitesFile } from "../testing/suiteFile";
import { newSuite, newTestCase } from "../testing/suites";
import type { TestCase, TestSuite } from "../testing/types";
import { applyOverrides, cleanSavedSuites, differingParts, requestFinder, resolveCase, resolveSuite, type SavedCase, type SavedSuite } from "../testing/caseRequest";
import type { RequestDef } from "../types";
import { toWorkspaceFile, type Workspace } from "../workspace";
import { readWorkspace, writeWorkspace } from "../workspaceStore";
import { importLinked } from "./importLinks";
import { recordSends } from "./linkTestHelper";
import { settleLinks } from "./links";

/**
 * Where the beta plan breaks as written. Each `broken` test states what the user's decisions require and builds what the
 * plan says, on the real import, export, storage and runner code. They are expected to fail:
 *   PLAN_BREAKS=1 npx vitest run src/lib/library/planBreaks.repro.test.ts    shows the failures.
 * The `fixed` tests show the prototype's rule for the same case.
 */
const broken = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env.PLAN_BREAKS ? it : it.fails;
const fixed = it;

const req = (id: string, over: Partial<RequestDef> = {}): RequestDef => ({ ...newRequest(), id, name: id, method: "POST", url: `https://a.test/${id}`, bodyMode: "text", body: id, ...over });
const col = (id: string, name: string, requests: RequestDef[]): Collection => ({ id, name, items: requests.map((request) => ({ kind: "request", id: request.id, request, examples: [] })) });
const linkedCase = (id: string, requestId: string, extra: Partial<SavedCase> = {}): SavedCase => {
  const { request: _r, sourceRequestId: _s, ...rest } = newTestCase();
  void _r;
  void _s;
  return { ...rest, id, name: id, assertions: [], request: { kind: "linked", requestId, overrides: {} }, ...extra };
};
const suiteOf = (id: string, name: string, cases: SavedCase[]): SavedSuite => ({ ...newSuite(name), id, cases });
const flowOf = (id: string, name: string, node: Partial<RunRequestNode> | object): Flow => {
  const f = { ...newFlow(name), id };
  const run = { ...newNode("run-request"), ...node } as Flow["nodes"][number];
  return { ...f, nodes: [...f.nodes, run], edges: [newEdge(f.nodes[0].id, "next", run.id)] };
};
const empty: Workspace = { collections: [], environments: [], suites: [], flows: [], tools: [] };
/** computeImport passes suites through untouched, so linked cases can go in and come out. */
const ws = (w: Partial<Omit<Workspace, "suites">> & { suites?: SavedSuite[] }): Workspace => ({ ...empty, ...w, suites: (w.suites ?? []) as unknown as TestSuite[] });
const saved = (w: Workspace) => w.suites as unknown as SavedSuite[];
const choice = (kind: "collection" | "suite" | "flow", value: { id: string; name: string }, resolution: Resolution | null = null, checked = true): ImportChoice => ({
  ...defaultChoice({ key: `${kind}-${value.id}`, kind, file: "f.json", format: "", origin: "file", name: value.name, detail: "", defaultChecked: true, warnings: [], [kind]: value }),
  checked,
  resolution,
});
/** The plan's map, "from file id to landed id for every request and example", read off two trees of the same order. */
const mapOf = (file: Collection, landed: Collection): [string, string][] => listRequests([file]).map((e, i) => [e.request.id, listRequests([landed])[i].request.id]);

async function bodiesSent(w: Workspace, only: { suites?: TestSuite[]; flows?: Flow[] }): Promise<unknown[]> {
  const find = requestFinder(w.collections);
  const suites = saved(w).map((s) => resolveSuite(s, find));
  const { log } = await recordSends({ suites: only.suites ?? [], flows: [], tools: [], find }, {});
  const flows = only.flows ? await recordSends({ suites, flows: only.flows, tools: [], find }, {}) : { log: [] };
  return [...log, ...flows.log.slice(flows.log.findIndex((x) => (x as unknown[])[0] === "flow"))].flatMap((x) => ((x as unknown[])[0] === "send" ? [(x as [string, { body?: string }])[1].body] : []));
}

let quota = Infinity;
beforeEach(() => {
  quota = Infinity;
  const m = new Map<string, string>();
  const size = () => [...m].reduce((n, [k, v]) => n + k.length + v.length, 0);
  globalThis.localStorage = {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => {
      const was = m.get(k);
      m.set(k, String(v));
      if (size() <= quota) return;
      if (was === undefined) m.delete(k);
      else m.set(k, was);
      throw new DOMException("full", "QuotaExceededError");
    },
  };
});
afterEach(() => {
  uninstallStorageRedaction();
  resetSecretStoreForTests();
});

describe("1. a version 8 file: a linked case has no copy to fall back on", () => {
  const A = col("c", "API", [req("r1", { body: "as exported" })]);
  const S = suiteOf("s", "Smoke", [linkedCase("k", "r1")]);

  broken("the collection is unticked in the dialog, and the request is not here", async () => {
    const { workspace } = computeImport(empty, [choice("collection", A, null, false), choice("suite", S)]);
    const r = resolveCase(saved(workspace)[0].cases[0], requestFinder(workspace.collections));
    expect(r.ok ? r.testCase.request.body : r.reason).toBe("as exported");
  });

  broken("the collection is unticked, and the request here was edited since", async () => {
    const here = ws({ collections: [col("c", "API", [req("r1", { body: "edited here" })])] });
    const { workspace } = computeImport(here, [choice("collection", A, null, false), choice("suite", S)]);
    expect(await bodiesSent(workspace, { suites: saved(workspace).map((s) => resolveSuite(s, requestFinder(workspace.collections))) })).toEqual(["as exported"]);
  });

  broken("merge puts two requests of the same name, method and URL into one", async () => {
    const same = { name: "Create user", url: "https://a.test/users" };
    const file = col("c", "API", [req("r1", { ...same, body: "admin" }), req("r2", { ...same, body: "guest" })]);
    const here = ws({ collections: [col("h", "API", [req("h1", { ...same, body: "old" })])] });
    const suite = suiteOf("s", "Smoke", [linkedCase("k1", "r1"), linkedCase("k2", "r2")]);
    const { workspace } = computeImport(here, [choice("collection", file, "merge")]);
    const landed = listRequests(workspace.collections);
    expect(landed.map((e) => e.request.id)).toEqual(["h1"]);
    // Both of the file's ids can only map to h1.
    const cases = suite.cases.map((c) => ({ ...c, request: { kind: "linked" as const, requestId: "h1", overrides: {} } }));
    expect(await bodiesSent(workspace, { suites: [resolveSuite({ ...suite, cases }, requestFinder(workspace.collections))] })).toEqual(["admin", "guest"]);
  });

  fixed("read against the file first, then linked to what landed", async () => {
    const file = { collections: [A], suites: [S], flows: [], tools: [] };
    for (const here of [[], [col("c", "API", [req("r1", { body: "edited here" })])]]) {
      const { workspace } = importLinked({ collections: here, suites: [], flows: [], tools: [] }, [{ file, answers: { c: "skip" } }]);
      const r = resolveCase(workspace.suites[0].cases[0], requestFinder(workspace.collections));
      expect(r.ok && r.testCase.request.body).toBe("as exported");
    }
  });
});

describe("2. two files in one import share one map of ids", () => {
  const one = col("c", "API", [req("r1", { body: "from file 1" })]);
  const two = col("c", "API", [req("r1", { body: "from file 2" })]);
  const f1 = flowOf("f1", "Flow 1", { requestId: "r1" });

  broken("a flow of the first file runs the request of the second", async () => {
    const { workspace } = computeImport(ws({ collections: [col("h", "Other", [])] }), [choice("collection", one), choice("collection", two, "keep-both")]);
    const map = new Map([...mapOf(one, workspace.collections[1]), ...mapOf(two, workspace.collections[2])]);
    const flow = { ...f1, nodes: f1.nodes.map((n) => (n.type === "run-request" ? { ...n, requestId: map.get(n.requestId)! } : n)) };
    expect(await bodiesSent(workspace, { flows: [flow] })).toEqual(["from file 1"]);
  });

  fixed("one map per file", async () => {
    const { workspace } = importLinked({ collections: [], suites: [], flows: [], tools: [] }, [
      { file: { collections: [one], suites: [], flows: [f1], tools: [] } },
      { file: { collections: [two], suites: [], flows: [], tools: [] } },
    ]);
    expect(await bodiesSent(ws(workspace), { flows: workspace.flows })).toEqual(["from file 1"]);
  });
});

describe("3. the map holds requests and examples, but flows also point at suites", () => {
  const fileCol = col("c", "API", [req("r1", { body: "new" })]);
  const fileSuite = suiteOf("s", "Smoke", [linkedCase("k", "r1")]);
  const flow = flowOf("f", "Nightly", { type: "run-suite", suiteId: "s" });
  const here = ws({ collections: [col("c", "API", [req("r1", { body: "old" })])], suites: [fileSuite] });

  broken("keep both: the imported flow runs the suite that was already here", async () => {
    const { workspace } = computeImport(here, [choice("collection", fileCol, "keep-both"), choice("suite", fileSuite, "keep-both"), choice("flow", flow)]);
    const ids = new Map(mapOf(fileCol, workspace.collections[1]));
    const next = { ...workspace, suites: saved(workspace).map((s, i) => (i === 0 ? s : { ...s, cases: s.cases.map((c) => ({ ...c, request: { kind: "linked", requestId: ids.get("r1")!, overrides: {} } })) })) as unknown as TestSuite[] };
    expect(await bodiesSent(next, { flows: next.flows })).toEqual(["new"]);
  });

  fixed("suite ids are in the map too", async () => {
    const { workspace } = importLinked({ ...here, suites: saved(here) }, [{ file: { collections: [fileCol], suites: [fileSuite], flows: [flow], tools: [] } }]);
    expect(await bodiesSent(ws(workspace), { flows: workspace.flows })).toEqual(["new"]);
  });
});

describe("4. Replace brings back an id that is in use in another collection", () => {
  // Exported with r1 in API. Since then r1 was moved to Billing and edited, and a case follows it.
  const file = col("a", "API", [req("r1", { body: "old, from the file" })]);
  const here = () => ws({ collections: [col("a", "API", []), col("b", "Billing", [req("r1", { body: "edited here" })])], suites: [suiteOf("s", "Smoke", [linkedCase("k", "r1")])] });

  broken("a case that follows the request in Billing sends the old one", async () => {
    const before = here();
    const { workspace } = computeImport(before, [choice("collection", file, "replace")]);
    const { suites, settled } = settleLinks(before.collections, workspace.collections, saved(workspace));
    expect(settled).toEqual([]);
    expect(await bodiesSent(workspace, { suites: suites.map((s) => resolveSuite(s, requestFinder(workspace.collections))) })).toEqual(["edited here"]);
  });

  broken("deleting the request in one collection leaves the other", () => {
    const { workspace } = computeImport(here(), [choice("collection", file, "replace")]);
    expect(listRequests(remove(workspace.collections, "r1")).length).toBe(1);
  });

  fixed("the file's request gets a new id", async () => {
    const h = here();
    const { workspace } = importLinked({ ...h, suites: saved(h) }, [{ file: { collections: [file], suites: [], flows: [], tools: [] }, answers: { a: "replace" } }]);
    expect(listRequests(workspace.collections).map((e) => e.request.body)).toEqual(["old, from the file", "edited here"]);
    expect(await bodiesSent(ws(workspace), { suites: workspace.suites.map((s) => resolveSuite(s, requestFinder(workspace.collections))) })).toEqual(["edited here"]);
  });
});

describe("5. a suite file that carries its requests can replace a whole collection", () => {
  const api = col("c", "API", [req("r1"), req("r2"), req("r3")]);
  const S = suiteOf("s", "Smoke", [linkedCase("k", "r1")]);
  const wipe = (text: string, here: Workspace) => {
    const choices = scanText("suite.json", text).items.map(defaultChoice);
    const first = computeImport(here, choices);
    const { workspace } = computeImport(here, applyToAllClashes(choices, first.clashes, "replace"));
    return listRequests(workspace.collections).map((e) => e.request.id);
  };

  fixed("today a suite file has no way to touch collections", () => {
    const here: Workspace = { ...empty, collections: [api], suites: [{ ...newSuite("Smoke"), id: "s", cases: [newTestCase(req("r1"))] }] };
    expect(wipe(toSuitesFile(here.suites), here)).toEqual(["r1", "r2", "r3"]);
  });

  broken("the user imports a suite again and answers Replace", () => {
    // "as flow files do": the same writer and reader, with a flow that uses r1 standing in for the suite that links to it.
    const here = ws({ collections: [api], suites: [S], flows: [flowOf("f", "Smoke flow", { requestId: "r1" })] });
    expect(wipe(toFlowsFile(here.flows, [], here.collections), here)).toEqual(["r1", "r2", "r3"]);
  });
});

describe("6. exports read from the live store are not masked", () => {
  const SECRET = "tok-4f9a-very-secret";
  const collections = (): Collection[] => {
    const c = col("c", "API", [req("r1")]);
    (c.items[0] as Extract<Collection["items"][number], { kind: "request" }>).examples.push({ id: "e1", name: "Login", request: req("e1"), response: { status: 200, statusText: "", headers: [], body: `{"echo":"${SECRET}"}` } });
    return [c];
  };
  const flow = flowOf("f", "F", { requestId: "r1" });

  fixed("today the flow export reads storage, where the answer is masked", () => {
    installStorageRedaction();
    setSecrets("env", { v: SECRET });
    save("rest-runner.collections", collections());
    expect(toFlowsFile([flow], [], load<Collection[]>("rest-runner.collections", []))).not.toContain(SECRET);
    expect(toWorkspaceFile(collections(), [])).not.toContain(SECRET);
  });

  broken("the same export from libraryStore.get()", () => {
    installStorageRedaction();
    setSecrets("env", { v: SECRET });
    const live = { collections: collections() }; // what `update` was given; only the written text is masked
    save("rest-runner.collections", live.collections);
    expect(toFlowsFile([flow], [], live.collections)).not.toContain(SECRET);
  });
});

describe("7. a case whose request is missing has no place in today's TestSuite", () => {
  const cols = [col("c", "API", [req("wipe", { method: "DELETE" })])];
  const suite = suiteOf("s", "Smoke", [linkedCase("Pick the test tenant", "gone", { runs: "before" }), linkedCase("Delete everything", "wipe")]);
  const run = async (s: TestSuite) => {
    const sent: string[] = [];
    const failed: string[] = [];
    await runSuite(s, {
      rows: null, envVars: {}, scripts: inlineScriptRunner, signal: new AbortController().signal,
      send: async (request) => (sent.push(request.method), { ok: true, request, sentAt: "", response: { status: 200, statusText: "", headers: [], body: "", sizeBytes: 0, durationMs: 0 } }),
      onResult: (r) => void (r.passed || failed.push(r.caseName)),
    });
    return { sent, failed };
  };

  broken("the setup case is left out, and the case after it is sent", async () => {
    const find = requestFinder(cols);
    const ok = suite.cases.map((c) => resolveCase(c, find)).flatMap((r): TestCase[] => (r.ok ? [r.testCase] : []));
    expect(await run({ ...suite, cases: ok })).toEqual({ sent: [], failed: ["Pick the test tenant"] });
  });

  fixed("it stays in the suite as a case that fails before sending", async () => {
    expect(await run(resolveSuite(suite, requestFinder(cols)))).toEqual({ sent: [], failed: ["Pick the test tenant"] });
  });
});

describe("8. deleting a request needs more room than it frees", () => {
  broken("a full storage keeps either all of the delete or none of it", () => {
    quota = 5 * 1024 * 1024;
    const before = ws({ collections: [col("c", "API", [req("r1", { body: "x".repeat(700_000) })])], suites: [suiteOf("s", "Smoke", Array.from({ length: 8 }, (_, i) => linkedCase(`k${i}`, "r1")))] });
    expect(writeWorkspace(before)).toBe(true);
    const collections = remove(before.collections, "r1");
    const after = { ...before, collections, suites: settleLinks(before.collections, collections, saved(before)).suites as unknown as TestSuite[] };
    expect(writeWorkspace(after)).toBe(false);
    // What the next start finds.
    const requests = listRequests(readWorkspace().collections).length;
    const suites = cleanSavedSuites(load("rest-runner.test-suites", []), requestFinder(load("rest-runner.collections", [])));
    const copies = suites.flatMap((s) => s.cases).filter((c) => c.request.kind === "own").length;
    expect({ requests, copies }).toEqual({ requests: 1, copies: 0 });
  });
});

describe("9. a merge import does not follow a request whose URL changed", () => {
  broken("the case sends the new version, as the table in 2.4 says", async () => {
    const here = ws({ collections: [col("c", "API", [req("r1")])], suites: [suiteOf("s", "Smoke", [linkedCase("k", "r1")])] });
    const file = col("c", "API", [req("r1", { url: "https://a.test/v2/r1", body: "v2" })]);
    const { workspace } = computeImport(here, [choice("collection", file, "merge")]);
    expect(await bodiesSent(workspace, { suites: saved(workspace).map((s) => resolveSuite(s, requestFinder(workspace.collections))) })).toEqual(["v2"]);
  });

  fixed("matched by id before name, method and URL", async () => {
    const here = { collections: [col("c", "API", [req("r1")])], suites: [suiteOf("s", "Smoke", [linkedCase("k", "r1")])], flows: [], tools: [] };
    const file = { collections: [col("c", "API", [req("r1", { url: "https://a.test/v2/r1", body: "v2" })])], suites: [], flows: [], tools: [] };
    const { workspace } = importLinked(here, [{ file, answers: { c: "merge" } }]);
    expect(await bodiesSent(ws(workspace), { suites: workspace.suites.map((s) => resolveSuite(s, requestFinder(workspace.collections))) })).toEqual(["v2"]);
  });
});

describe("10. version 2 suite files with the new case shape", () => {
  broken("0.3.10 reads every case of a file it accepts", () => {
    // No links and no new content, so "write the older version whenever the content allows it" gives version 1 or 2.
    const own: SavedSuite = { ...newSuite("Smoke"), cases: [{ ...linkedCase("k", "-"), request: { kind: "own", request: req("r1") } }] };
    const text = toSuitesFile([own] as unknown as TestSuite[]);
    expect(JSON.parse(text).version).toBeLessThanOrEqual(2);
    expect(importSuitesFile(text, []).suites[0].cases.length).toBe(1);
  });
});

describe("11. step 4 compares in memory, and storage drops undefined fields", () => {
  const source = req("r1", { bodyMode: "graphql", body: "query { a }", graphqlVariables: '{"id":1}' });
  const copy = req("k", { url: source.url, bodyMode: "graphql", body: "query { a }", graphqlVariables: undefined });
  const spread = (body: Partial<RequestDef>) => ({ ...source, ...body });
  const part = { bodyMode: copy.bodyMode, body: copy.body, formBody: copy.formBody, graphqlVariables: copy.graphqlVariables, graphqlOperationName: undefined, graphqlErrorsFail: undefined };

  broken("a body override that passed step 4 still sends the same after a restart", () => {
    expect(differingParts(spread(part), copy)).toEqual([]); // step 4 is satisfied
    expect(differingParts(spread(JSON.parse(JSON.stringify(part))), copy)).toEqual([]);
  });

  fixed("the resolver clears the part before it fills it", () => {
    expect(differingParts(applyOverrides(source, JSON.parse(JSON.stringify({ body: part })), "k"), copy)).toEqual([]);
  });
});

describe("12. takes: the copy-back in traces 6 compares values", () => {
  broken("a script that sets a taken name to the taken value changes the lane", () => {
    const lane = { vars: { city: "Oslo" } as Record<string, string> };
    const resolvedTakes: Record<string, string> = { city: "Rome" };
    const own: Record<string, string> = { ...lane.vars, ...resolvedTakes };
    const start = { ...own };
    own.city = "Rome"; // rr.vars.set("city", rr.response.json().city), and the server says Rome
    for (const k of Object.keys(own)) if (own[k] !== start[k]) lane.vars[k] = own[k];
    for (const k of Object.keys(start)) if (!(k in own) && !(k in resolvedTakes)) delete lane.vars[k];
    expect(lane.vars.city).toBe("Rome");
  });
});

describe("what held", () => {
  fixed("an edited request is followed, and an override keeps the case's own part", () => {
    const cols = [col("c", "API", [req("r1")])];
    const c = linkedCase("k", "r1", { request: { kind: "linked", requestId: "r1", overrides: { url: "https://mine" } } });
    const next = updateRequest(cols, req("r1", { url: "https://b.test", body: "v2" }));
    const r = resolveCase(c, requestFinder(next));
    expect(r.ok && [r.testCase.request.url, r.testCase.request.body]).toEqual(["https://mine", "v2"]);
    expect(locate(next, "r1")?.kind).toBe("request");
  });
});
