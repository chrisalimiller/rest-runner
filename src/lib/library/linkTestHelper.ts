import { cleanCollections, locate, type Collection, type RequestExample, type TreeNode } from "../collections";
import { runFlow } from "../flows/engine";
import { newNode } from "../flows/flows";
import type { Flow, FlowNode, FlowOutput } from "../flows/types";
import { parseCsv } from "../csv";
import type { Vars } from "../template";
import { newInput, newTool } from "../tools/tools";
import { runLookup, runWriteCall } from "../tools/engine";
import type { Tool, ToolCall } from "../tools/types";
import type { ScriptRunner } from "../testing/scriptRunner";
import { runSuite } from "../testing/runner";
import { newAssertion } from "../testing/suites";
import { DEFAULT_SUITE_OPTIONS, type TestCase, type TestSuite } from "../testing/types";
import { HTTP_METHODS, type AuthConfig, type KeyValue, type PreparedRequest, type RequestDef, type SendOutcome } from "../types";

/** Seeded made-up workspaces in the 0.3.10 shape, and a recorder of everything they send. Imports nothing that knows links. */

export type Rng = () => number;
export function rng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface OldWorkspace {
  collections: Collection[];
  suites: TestSuite[];
  flows: Flow[];
  tools: Tool[];
}

export const NAMES = ["host", "id", "token", "seen", "nope"];

export class Gen {
  private n = 0;
  constructor(
    readonly r: Rng,
    readonly prefix = "x",
  ) {}
  id = () => `${this.prefix}${++this.n}`;
  chance = (p: number) => this.r() < p;
  int = (max: number) => Math.floor(this.r() * max);
  pick = <T,>(list: readonly T[]): T => list[this.int(list.length)];
  text = () => this.pick(["", "a", "b", "{{id}}", "{{token}}", "{{nope}}", "x{{seen}}y", "é&=?#", "{{ id }}"]);

  row = (): KeyValue => ({ id: this.id(), key: this.pick(["", "q", "X-A", "Authorization", "content-type", "{{seen}}"]), value: this.text(), enabled: this.chance(0.7) });
  rows = () => Array.from({ length: this.int(4) }, this.row);

  auth = (): AuthConfig =>
    this.pick<() => AuthConfig>([
      () => ({ type: "none" }),
      () => ({ type: "bearer", token: this.text() }),
      () => ({ type: "basic", username: this.text(), password: this.text() }),
      () => ({ type: "apikey", key: this.pick(["", "X-Key", "k"]), value: this.text(), addTo: this.pick(["header", "query"] as const) }),
    ])();

  // Scripts read the request and turn what they saw into a variable that later sends use.
  script = () => this.pick([undefined, "", "", "set seen=body", "set token=url", "set id=headers", "fail", "log method"]);

  bodyFields = (): Partial<RequestDef> => ({
    bodyMode: this.pick(["none", "json", "text", "urlencoded", "graphql"] as const),
    body: this.pick(["", '{"a":"{{id}}"}', "// note\n{}", "query A { a }  query B { b }", "plain {{token}}"]),
    formBody: this.rows(),
    ...(this.chance(0.4) ? { graphqlVariables: this.pick(["", '{"v":"{{id}}"}', "{bad"]) } : {}),
    ...(this.chance(0.3) ? { graphqlOperationName: this.pick(["", "A", "B"]) } : {}),
    ...(this.chance(0.3) ? { graphqlErrorsFail: this.chance(0.5) } : {}),
  });

  request = (id = this.id()): RequestDef => {
    const pre = this.script();
    const post = this.script();
    return {
      id,
      name: `R${this.int(4)}`,
      method: this.pick(HTTP_METHODS),
      url: `https://{{host}}/${this.int(5)}${this.pick(["", "?z=1", "/{{id}}", "#h"])}`,
      params: this.rows(),
      headers: this.rows(),
      ...(this.bodyFields() as Pick<RequestDef, "bodyMode" | "body" | "formBody">),
      auth: this.auth(),
      ...(pre !== undefined ? { preScript: pre } : {}),
      ...(post !== undefined ? { postScript: post } : {}),
      ...(this.chance(0.3) ? { noCertificate: this.chance(0.7) } : {}),
    };
  };

  /** Changes each part with its own chance, so 0 to all of them. */
  vary = (r: RequestDef, p: number): RequestDef => {
    const other = this.request(r.id);
    const out = structuredClone(r);
    const drop = (...keys: (keyof RequestDef)[]) => keys.forEach((k) => delete (out as Partial<RequestDef>)[k]);
    if (this.chance(p)) out.name = "renamed";
    if (this.chance(p)) out.method = other.method;
    if (this.chance(p)) out.url = other.url;
    if (this.chance(p)) out.params = other.params;
    if (this.chance(p)) out.headers = out.headers.map((h) => ({ ...h, enabled: !h.enabled }));
    if (this.chance(p)) out.auth = other.auth;
    if (this.chance(p)) {
      // Often only a field that is not in use now, such as the variables of a request that is JSON.
      if (this.chance(0.5)) out.body = "changed {{id}}";
      else {
        drop("graphqlVariables", "graphqlOperationName", "graphqlErrorsFail");
        Object.assign(out, this.bodyFields());
      }
    }
    if (this.chance(p)) {
      drop("preScript", "postScript");
      if (other.preScript !== undefined) out.preScript = other.preScript;
      if (other.postScript !== undefined) out.postScript = other.postScript;
    }
    if (this.chance(p)) out.noCertificate = !out.noCertificate;
    return out;
  };

  tree = (depth: number): TreeNode[] =>
    Array.from({ length: 1 + this.int(3) }, (): TreeNode => {
      if (depth > 0 && this.chance(0.3)) return { kind: "folder", id: this.id(), name: `F${this.int(2)}`, items: this.tree(depth - 1) };
      const request = this.request();
      const examples = Array.from({ length: this.int(3) }, (): RequestExample => {
        const id = this.id();
        return { id, name: `E${this.int(2)}`, request: { ...this.vary(request, 0.3), id }, response: { status: 200, statusText: "", headers: [], body: "sample" } };
      });
      return { kind: "request", id: request.id, request, examples };
    });

  requestsIn = (items: TreeNode[]): RequestDef[] => items.flatMap((i) => (i.kind === "folder" ? this.requestsIn(i.items) : [i.request, ...i.examples.map((e) => e.request)]));

  testCase = (sources: RequestDef[]): TestCase => {
    const from = sources.length && this.chance(0.85) ? this.pick(sources) : null;
    const request = from ? { ...this.vary(from, this.pick([0, 0.1, 0.3, 1])), id: this.id() } : this.request();
    if (from && this.chance(0.5)) request.headers = request.headers.map((h) => ({ ...h, id: this.id() }));
    return {
      id: this.id(),
      name: `C${this.int(9)}`,
      enabled: this.chance(0.85),
      request,
      ...(from ? { sourceRequestId: from.id } : {}),
      preScript: this.script() ?? "",
      postScript: this.script() ?? "",
      assertions: this.chance(0.5) ? [newAssertion({ id: this.id(), expected: this.pick(["200", "404"]) })] : [],
      ...(this.chance(0.2) ? { runs: this.pick(["before", "after"] as const) } : {}),
      ...(this.chance(0.2) ? { retry: { times: 1, delayMs: 0 } } : {}),
    };
  };

  suite = (sources: RequestDef[], n: number): TestSuite => ({
    id: this.id(),
    name: `S${n}`,
    description: "",
    cases: Array.from({ length: 1 + this.int(4) }, () => this.testCase(sources)),
    options: { ...DEFAULT_SUITE_OPTIONS, mode: this.pick(["sequential", "sequential", "parallel-iterations", "parallel-cases"] as const), stopOnFailure: this.chance(0.2), repeat: 1 + this.int(2) },
    ...(this.chance(0.3) ? { data: { name: "d.csv", text: "id,token\n1,t1\n2,t2" } } : {}),
  });

  /** Nested blocks over all 13 step types, wired the way the editor allows. */
  flow = (sources: RequestDef[], suites: TestSuite[], n: number): Flow => {
    const nodes: FlowNode[] = [];
    const edges: Flow["edges"] = [];
    const add = (type: FlowNode["type"], extra: object = {}) => {
      const node = { ...newNode(type), id: this.id(), ...extra } as FlowNode;
      nodes.push(node);
      return node.id;
    };
    type Open = [string, FlowOutput][];
    const wire = (from: Open, to: string) => from.forEach(([source, sourceHandle]) => edges.push({ id: this.id(), source, sourceHandle, target: to }));
    const list = (from: Open, depth: number, inLoop: boolean): Open => {
      for (let i = this.int(3) + 1; i > 0 && from.length; i--) from = block(from, depth, inLoop);
      return from;
    };
    const retry = () => ({ times: this.int(2), delayMs: 0 });
    const run = (from: Open): Open => {
      const s = suites.length ? this.pick(suites) : null;
      const kind = this.int(3);
      const id =
        kind === 0 && s ? add("run-case", { suiteId: s.id, caseId: this.pick(s.cases).id, retry: retry() })
        : kind === 1 && s ? add("run-suite", { suiteId: s.id, retry: retry() })
        : sources.length ? add("run-request", { requestId: this.pick(sources).id, retry: retry() })
        : add("wait", { ms: 0 });
      wire(from, id);
      if (nodes[nodes.length - 1].type === "wait") return [[id, "next"]];
      return this.chance(0.7) ? [[id, "passed"], [id, "failed"]] : [[id, "passed"]];
    };
    const block = (from: Open, depth: number, inLoop: boolean): Open => {
      const kind = depth > 0 ? this.int(9) : this.int(6);
      if (kind < 4) return run(from);
      if (kind === 4) {
        const id = this.chance(0.7) ? add("set-var", { name: this.pick(["id", "token"]), value: this.text() }) : add("wait", { ms: 0 });
        wire(from, id);
        return [[id, "next"]];
      }
      if (kind === 5) {
        if (!inLoop) return run(from);
        const id = add("end-row", { result: this.pick(["passed", "skipped"] as const), reason: "{{id}}" });
        wire(from, id);
        return [];
      }
      if (kind === 6) {
        const id = add("if", { condition: { source: "last-result", property: "", op: "eq", expected: "passed" } });
        wire(from, id);
        return [...list([[id, "true"]], depth - 1, inLoop), ...list([[id, "false"]], depth - 1, inLoop)];
      }
      if (kind === 7) {
        const id = add("loop", { data: { name: "l.csv", text: "id,seen\n7,p\n8,q" } });
        wire(from, id);
        list([[id, "row"]], depth - 1, true);
        return [[id, "done"]];
      }
      const id = add("parallel");
      wire(from, id);
      const ends = [...list([[id, "branches"]], depth - 1, inLoop), ...list([[id, "branches"]], depth - 1, inLoop)];
      const join = add("join");
      wire(ends, join);
      return [[join, "passed"], [join, "failed"]];
    };
    const start = add("start");
    if (this.chance(0.3)) add("note", { text: "n" });
    const first: Open = [[start, "next"]];
    if (this.chance(0.3)) first.push([add("schedule", { enabled: false }), "next"]);
    list(first, 2, false);
    return { id: this.id(), name: `Fl${n}`, description: "", nodes, edges };
  };

  tool = (sources: RequestDef[], n: number): Tool => {
    const input = { ...newInput("who"), id: this.id() };
    const calls = Array.from({ length: 1 + this.int(3) }, (_, i): ToolCall => {
      const r = this.pick(sources);
      const mappings: ToolCall["mappings"] = {};
      for (const name of ["id", "token", "seen", "host"]) if (this.chance(0.5)) mappings[name] = this.chance(0.5) ? { input: "who" } : { fixed: `f-${name}` };
      return { id: this.id(), name: `call${i}`, requestId: r.id, mappings, write: !["GET", "HEAD", "OPTIONS"].includes(r.method) };
    });
    return { ...newTool(`T${n}`), id: this.id(), inputs: [input], calls };
  };

  workspace = (): OldWorkspace => {
    const collections = Array.from({ length: 1 + this.int(2) }, (_, i): Collection => ({ id: this.id(), name: `Col${i}`, items: this.tree(2) }));
    const sources = collections.flatMap((c) => this.requestsIn(c.items));
    // A removed source, and once in a while an id that is a collection and not a request.
    const gone = this.request();
    const forCases = [...sources, ...(this.chance(0.3) ? [gone] : []), ...(this.chance(0.05) ? [{ ...gone, id: collections[0].id }] : [])];
    const suites = Array.from({ length: 1 + this.int(2) }, (_, i) => this.suite(forCases, i));
    return { collections, suites, flows: Array.from({ length: this.int(3) }, (_, i) => this.flow(sources, suites, i)), tools: Array.from({ length: this.int(2) }, (_, i) => this.tool(sources, i)) };
  };

  vars = (): Vars => Object.fromEntries(NAMES.slice(0, 4).filter(() => this.chance(0.7)).map((n) => [n, this.pick(["v1", "v2", "a b", "http://h", '"q"'])]));
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** What to run: today's shapes, with whole requests in the cases. */
export interface Runnable {
  suites: TestSuite[];
  flows: Flow[];
  tools: Tool[];
  find: (id: string) => RequestDef | null;
}

/** How flows and tools find their request, on both sides: links are only for cases. */
export function lookup(collections: Collection[]): (id: string) => RequestDef | null {
  return (id) => {
    const at = locate(collections, id);
    return at?.kind === "request" ? at.node.request : at?.kind === "example" ? at.example.request : null;
  };
}

/** The frozen reader: what 0.3.10 sends. It takes the request that each case holds. */
export function oldSide(w: OldWorkspace): Runnable {
  const { suites, flows, tools, ...rest } = JSON.parse(JSON.stringify(w)) as OldWorkspace;
  return { suites, flows, tools, find: lookup(cleanCollections(rest.collections)) };
}

/** Stands in for the sandbox: reads the request, sets variables, can fail. Notes the code and all it was given. */
function fakeScripts(log: unknown[]): ScriptRunner {
  return async (code, ctx) => {
    log.push(["script", code, structuredClone(ctx)]);
    const vars = { ...ctx.vars };
    for (const m of code.matchAll(/set (\w+)=(\w+)/g)) vars[m[1]] = `${m[2]}:${hash(JSON.stringify((ctx.request as Record<string, unknown>)[m[2]]) ?? "none") % 1000}`;
    const error = /(^|\n)fail/.test(code) && ctx.phase === "pre" ? "failed on purpose" : undefined;
    return { tests: [], logs: [], vars, ...(error ? { error } : {}), durationMs: 0 };
  };
}

/** Everything a workspace sends, with what its scripts were given, in order. `skipSuites` runs suites only where a flow does. */
export async function recordSends(w: Runnable, envVars: Vars, scriptsOverride?: ScriptRunner, skipSuites = false): Promise<{ log: unknown[]; sends: number }> {
  const log: unknown[] = [];
  let sends = 0;
  const send = async (request: PreparedRequest): Promise<SendOutcome> => {
    sends += 1;
    log.push(["send", structuredClone(request)]);
    const h = hash(JSON.stringify(request));
    const sentAt = "2026-01-01T00:00:00.000Z";
    if (request.error || h % 11 === 0) return { ok: false, request, error: request.error ?? "refused", durationMs: 0, sentAt };
    const body = JSON.stringify({ id: h % 100, token: `t${h % 7}`, ...(h % 5 === 0 ? { errors: [{ message: "no" }] } : {}) });
    return { ok: true, request, sentAt, response: { status: h % 4 === 0 ? 404 : 200, statusText: "", headers: [["content-type", "application/json"]], body, sizeBytes: body.length, durationMs: 0 } };
  };
  const scripts = scriptsOverride ?? fakeScripts(log);
  const signal = new AbortController().signal;
  for (const suite of skipSuites ? [] : w.suites) {
    log.push(["suite", suite.name]);
    const end = await runSuite(suite, { rows: suite.data ? parseCsv(suite.data.text).rows : null, envVars, send, scripts, signal, onResult: (r) => log.push(["result", r.caseName, r.caseIndex, r.passed]) });
    log.push(["end", end]);
  }
  for (const flow of w.flows) {
    log.push(["flow", flow.name]);
    try {
      const run = await runFlow(flow, { suites: w.suites, findRequest: w.find, envVars, send, scripts, signal, environmentName: "", maxSteps: 200 });
      log.push(["end", run.end, run.stepList.map((s) => [s.nodeType, s.status])]);
    } catch (e) {
      log.push(["not run", (e as Error).message]);
    }
  }
  for (const tool of w.tools) {
    log.push(["tool", tool.name]);
    const ctx = { findRequest: w.find, envVars, send, scripts, signal };
    try {
      await runLookup(tool, { who: "me" }, ctx);
      for (const c of tool.calls) if (c.write) await runWriteCall(tool, c.id, { who: "me" }, ctx);
    } catch (e) {
      log.push(["not run", (e as Error).message]);
    }
  }
  return { log, sends };
}
