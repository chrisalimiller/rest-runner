import { fuzzyScore } from "../../quickOpen";
import type { Vars } from "../../template";
import { formatMs } from "../flows";
import type { FlowItems } from "../items";
import type { Flow, FlowNodeType, RunRequestNode, Take } from "../types";
import { takeNameSuggestions } from "../values";
import { readSteps } from "./readSteps";

type StepKind = Exclude<FlowNodeType, "start" | "note" | "join" | "run-request" | "run-suite">;

export type StepSuggestion =
  | { kind: "step"; type: StepKind; label: string; ms?: number }
  | { kind: "request"; label: string; requestId: string; method: string; takes: Take[] }
  | { kind: "suite"; label: string; suiteId: string }
  | { kind: "outcome"; label: string; nodeId: string; output: "failed" | "passed" };

export interface StepSuggestionContext {
  flow: Flow;
  afterNodeId: string | null;
  envVars: Vars;
}

const steps: readonly (StepSuggestion & { kind: "step"; terms: string })[] = [
  { kind: "step", type: "wait", label: "Wait", terms: "pause delay" },
  { kind: "step", type: "if", label: "If", terms: "condition then otherwise" },
  { kind: "step", type: "parallel", label: "Run in parallel", terms: "parallel branch join" },
  { kind: "step", type: "loop", label: "Repeat for each row of a CSV", terms: "loop csv" },
  { kind: "step", type: "set-var", label: "Set variable", terms: "value" },
  { kind: "step", type: "end-row", label: "End row", terms: "skip row finish row" },
  { kind: "step", type: "schedule", label: "Start on a schedule", terms: "time trigger" },
  { kind: "step", type: "run-case", label: "Run a case", terms: "test case" },
];

export function suggestSteps(text: string, items: FlowItems, context?: StepSuggestionContext, limit = 12): StepSuggestion[] {
  const query = text.trim();
  if (limit <= 0) return [];
  const wait = /^wait\s+(\d+(?:\.\d+)?)\s*(ms|s|m)?$/i.exec(query);
  if (wait) {
    const unit = wait[2]?.toLowerCase();
    const ms = Math.round(Number(wait[1]) * (unit === "ms" ? 1 : unit === "m" ? 60_000 : 1000));
    return Number.isSafeInteger(ms) ? [{ kind: "step", type: "wait", label: `Wait ${formatMs(ms)}`, ms }] : [];
  }
  const outcome = /^if\s+step\s+(\d+)\s+(failed|passed)$/i.exec(query);
  if (outcome) {
    if (!context) return [];
    const model = readSteps(context.flow);
    if (!model.editable) return [];
    const number = Number(outcome[1]);
    const id = [...model.numbers].find(([, n]) => n === number)?.[0];
    const node = context.flow.nodes.find((candidate) => candidate.id === id);
    if (!node || (!("retry" in node) && node.type !== "join")) return [];
    const output = outcome[2].toLowerCase() === "failed" ? "failed" : "passed";
    return [{ kind: "outcome", label: `If step ${number} ${output}`, nodeId: node.id, output }];
  }

  const matches: { suggestion: StepSuggestion; score: number }[] = [];
  const add = (suggestion: StepSuggestion, title: string, detail: string) => {
    if (!query) {
      matches.push({ suggestion, score: 0 });
      return;
    }
    const titleScore = fuzzyScore(query, title);
    const fullScore = fuzzyScore(query, detail);
    if (titleScore !== null || fullScore !== null) {
      matches.push({ suggestion, score: Math.max(titleScore === null ? -Infinity : titleScore + 5, fullScore ?? -Infinity) });
    }
  };
  for (const { terms, ...step } of steps) add(step, step.label, `${step.label} ${terms}`);
  for (const { id, request, path } of items.requests) {
    add({ kind: "request", label: request.name, requestId: id, method: request.method, takes: [] },
      request.name, `${request.method} ${request.name} ${path.join(" ")} ${request.url}`);
  }
  for (const suite of items.suites) {
    add({ kind: "suite", label: `Run suite ${suite.name}`, suiteId: suite.id }, suite.name, `Run suite ${suite.name}`);
  }
  // Before anything is typed, a few saved requests and suites lead, so the list shows what there is to run.
  const ranked = query
    ? matches.sort((a, b) => b.score - a.score)
    : [
        ...matches.filter((m) => m.suggestion.kind === "request").slice(0, 5),
        ...matches.filter((m) => m.suggestion.kind === "suite").slice(0, 2),
        ...matches.filter((m) => m.suggestion.kind === "step"),
      ];
  const suggestions = ranked.slice(0, limit).map(({ suggestion }) => suggestion);
  if (!context || !suggestions.some((suggestion) => suggestion.kind === "request")) return suggestions;

  const model = readSteps(context.flow);
  const anchor = context.afterNodeId;
  const known = new Set<string>();
  if (model.editable && anchor) {
    // Follow wires backwards to restrict candidates to steps that can precede the insertion.
    const predecessors = new Map<string, string[]>();
    for (const edge of context.flow.edges) {
      const list = predecessors.get(edge.target) ?? [];
      list.push(edge.source);
      predecessors.set(edge.target, list);
    }
    const before = new Set<string>();
    const pending = [anchor];
    while (pending.length) {
      const id = pending.pop()!;
      if (before.has(id)) continue;
      before.add(id);
      for (const previous of predecessors.get(id) ?? []) pending.push(previous);
    }
    for (const node of context.flow.nodes) {
      if (node.type !== "run-request" || !before.has(node.id)) continue;
      if ((model.numbers.get(node.id) ?? Infinity) > (model.numbers.get(anchor) ?? -1)) continue;
      for (const keep of node.keeps ?? []) if (keep.name.trim()) known.add(keep.name.trim());
    }
  }
  return suggestions.map((suggestion) => {
    if (suggestion.kind !== "request") return suggestion;
    const candidate: RunRequestNode = {
      type: "run-request", id: "", position: { x: 0, y: 0 }, requestId: suggestion.requestId, retry: { times: 0, delayMs: 0 },
    };
    // A base address such as {{baseUrl}} comes from the environment anyway, so setting it would only add noise.
    const base = /^\s*\{\{\s*([^{}]+?)\s*\}\}/.exec(items.findRequest(suggestion.requestId)?.url ?? "")?.[1];
    const takes = takeNameSuggestions(candidate, items)
      .filter((name) => known.has(name) || (name !== base && Object.hasOwn(context.envVars, name)))
      .map((name) => ({ name, value: `{{${name}}}` }));
    return { ...suggestion, takes };
  });
}
