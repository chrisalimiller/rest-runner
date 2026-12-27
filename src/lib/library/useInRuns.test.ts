// Adds a request at every offered place of made-up flows, runs them with the real engine and counts what is sent.
import { describe, expect, it } from "vitest";
import type { SendFn } from "../batch";
import { newRequest } from "../defaults";
import { runFlow } from "../flows/engine";
import { newFlow, newNode } from "../flows/flows";
import { NODE_OUTPUTS, type Flow, type FlowEdge, type FlowNode, type FlowNodeType, type FlowRun } from "../flows/types";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import type { SendOutcome } from "../types";
import { usedBy } from "./usedBy";
import { addRequestToFlow, flowPlaces, readableFlowSteps, removeAddedFlowStep, type FlowPlace } from "./useIn";

const ADDED = "added";
const idOf = (nodeId: string) => `request-${nodeId}`;

function random(seed: number) {
  let a = seed + 0x6d2b79f5;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { chance: (p: number) => next() < p, pick: <T>(list: readonly T[]) => list[Math.floor(next() * list.length)] };
}

const TYPES: FlowNodeType[] = ["run-request", "run-request", "run-request", "set-var", "if", "if", "parallel", "join", "loop", "end-row", "note"];

function node(id: string, type: FlowNodeType): FlowNode {
  const base = { ...newNode(type), id } as FlowNode;
  if (base.type === "run-request") return { ...base, requestId: idOf(id), retry: { times: 0, delayMs: 0 } };
  if (base.type === "set-var") return { ...base, name: `v${id}`, value: "1" };
  if (base.type === "if") return { ...base, condition: { source: "variable", property: `if-${id}`, op: "contains", expected: "yes" } };
  if (base.type === "loop") return { ...base, data: { name: "rows.csv", text: "n\n1\n2\n" } };
  if (base.type === "end-row") return { ...base, result: "passed", reason: "" };
  return base;
}

/** Wires go nearly anywhere, one per output as on the Map, so some of these flows cannot be read as steps. */
function madeUpFlow(seed: number): Flow {
  const r = random(seed);
  const flow = newFlow(`Flow ${seed}`);
  const start = flow.nodes[0];
  const steps = Array.from({ length: r.pick([1, 2, 3, 4, 5, 6]) }, (_, i) => node(`n${i}`, r.pick(TYPES)));
  const triggers = r.chance(0.2) ? [start, node("s", "schedule")] : r.chance(0.1) ? [node("s", "schedule")] : [start];
  const targets = steps.filter((n) => n.type !== "note");
  const edges: FlowEdge[] = [];
  const wire = (from: FlowNode, sourceHandle: FlowEdge["sourceHandle"], to: FlowNode) => void edges.push({ id: `e${edges.length}`, source: from.id, sourceHandle, target: to.id });
  if (targets.length > 0) {
    const first = r.chance(0.85) ? targets[0] : r.pick(targets);
    for (const t of triggers) if (r.chance(0.9)) wire(t, "next", r.chance(0.8) ? first : r.pick(targets));
    targets.forEach((from, i) => {
      for (const handle of NODE_OUTPUTS[from.type]) {
        const onward = targets.slice(i + 1);
        // Mostly onward, or nearly every flow goes round for ever and none reads as steps.
        const to = r.chance(0.05) ? r.pick(targets) : onward.length > 0 ? r.pick(onward) : from;
        if (to !== from && r.chance(handle === "failed" ? 0.3 : from.type === "if" ? 0.6 : 0.8)) wire(from, handle, to);
        if (handle === "branches") {
          const other = onward.length > 0 ? r.pick(onward) : from;
          if (other !== from && other !== to) wire(from, handle, other);
        }
      }
    });
  }
  return { ...flow, nodes: [...triggers, ...steps], edges };
}

async function run(flow: Flow, entry: string, fails: (id: string) => boolean, yes: (id: string) => boolean): Promise<{ run: FlowRun; added: number } | null> {
  let added = 0;
  const send: SendFn = async (request) => {
    const id = request.url.split("/").pop()!;
    if (id === ADDED) added += 1;
    return { request, sentAt: new Date().toISOString(), ok: true, response: { status: fails(id) ? 500 : 200, statusText: "", headers: [], body: "{}", sizeBytes: 2, durationMs: 0 } } satisfies SendOutcome;
  };
  const ids = new Set(flow.nodes.flatMap((n) => (n.type === "run-request" ? [n.requestId] : [])));
  try {
    const done = await runFlow(flow, {
      suites: [],
      findRequest: (id) => (ids.has(id) ? { ...newRequest(), id, name: id, url: `https://api.example.test/${id}` } : null),
      envVars: Object.fromEntries(flow.nodes.filter((n) => n.type === "if").map((n) => [`if-${n.id}`, yes(n.id) ? "yes" : "no"])),
      environmentName: "",
      send,
      scripts: inlineScriptRunner,
      signal: new AbortController().signal,
      entryNodeId: entry,
      maxSteps: 80,
    });
    return { run: done, added };
  } catch {
    return null;
  }
}

const wires = (flow: Flow) => flow.edges.map((e) => `${e.source}:${e.sourceHandle}->${e.target}`).sort();

describe("every place offered for a request in a flow", () => {
  it("sends it once each time the flow passes that place, and keeps the numbers and wires", async () => {
    let runs = 0;
    let ends = 0;
    let complex = 0;
    let openIfs = 0;
    for (let seed = 0; seed < 1200; seed++) {
      const flow = madeUpFlow(seed);
      const { end, steps } = flowPlaces(flow);
      if (steps.length > 0 && end === null) complex += 1;
      // An If with one open side has no single end.
      if (readableFlowSteps(flow).readable && flow.nodes.some((n) => n.type === "if" && flow.edges.filter((e) => e.source === n.id).length === 1)) openIfs += 1;
      const requests = flow.nodes.flatMap((n) => (n.type === "run-request" ? [n] : []));
      const library = { collections: [], suites: [], flows: [flow], tools: [] };
      for (const n of requests) {
        const listed = usedBy(library, n.requestId).flowSteps[0];
        expect(listed.stepNumber, `number of ${n.id} in flow ${seed}`).toBe(steps.find((s) => s.nodeId === n.id)?.stepNumber ?? null);
      }
      const places: FlowPlace[] = [...(end ? [end] : []), ...steps.map((s) => ({ after: s.nodeId }))];
      for (const [at, place] of places.entries()) {
        const { flow: next, node: added } = addRequestToFlow(flow, ADDED, place)!;
        const name = `flow ${seed}, ${JSON.stringify(place)}`;
        expect(wires(removeAddedFlowStep(next, added.id)), name).toEqual(wires(flow));
        for (let variant = 0; variant < 4; variant++) {
          const r = random(seed * 10 + variant);
          const failing = new Set(variant < 2 ? [] : requests.filter(() => r.chance(0.4)).map((n) => n.requestId));
          const yes = new Set(flow.nodes.filter(() => (variant === 0 ? true : variant === 1 ? false : r.chance(0.5))).map((n) => n.id));
          for (const trigger of flow.nodes.filter((n) => n.type === "start" || n.type === "schedule")) {
            const done = await run(next, trigger.id, (id) => failing.has(id), (id) => yes.has(id));
            if (!done || done.run.endReason?.startsWith("Stopped after")) continue;
            runs += 1;
            const arrived = done.run.stepList.filter((s) => s.nextNodeId === added.id).length;
            const parallel = flow.edges.filter((e) => next.edges.some((n) => n.target === added.id && n.source === e.source && n.sourceHandle === "branches")).length;
            if (parallel === 0) expect(done.added, name).toBe(arrived);
            // Whatever an If says, a run without a failure gets to the end of the flow once.
            if (end && at === 0 && variant < 2 && done.run.end === "passed") {
              ends += 1;
              expect(done.added, `${name} at the end`).toBe(1);
            }
          }
        }
      }
    }
    expect(Math.min(runs / 10, ends, complex, openIfs)).toBeGreaterThan(15);
  }, 120_000);
});
