import type { Flow } from "./flows/types";
import type { FlowItems } from "./flows/items";
import { requestPlaceholders } from "./request";
import { findPlaceholders } from "./template";
import type { TestCase, TestSuite } from "./testing/types";

const unique = (names: string[]) => [...new Set(names)];

/** The {{placeholders}} a test case uses: its request, and what its assertions expect. */
export function casePlaceholders(c: TestCase): string[] {
  return unique([...requestPlaceholders(c.request), ...c.assertions.filter((a) => a.enabled).flatMap((a) => findPlaceholders(a.expected))]);
}

/** The placeholders any enabled case of a suite uses. */
export function suitePlaceholders(suite: TestSuite): string[] {
  return unique(suite.cases.filter((c) => c.enabled).flatMap(casePlaceholders));
}

/** The placeholders the steps of a flow use: the requests, cases and suites it runs, Set variable values, takes and If conditions. Excludes names supplied by a step's own takes or kept by another step. */
export function flowPlaceholders(flow: Flow, items: FlowItems): string[] {
  const names: string[] = [];
  const keptBy = new Map<string, Set<string>>();
  for (const node of flow.nodes) {
    if (node.type !== "run-request") continue;
    for (const k of node.keeps ?? []) {
      const name = k.name.trim();
      if (!name) continue;
      let keepers = keptBy.get(name);
      if (!keepers) keptBy.set(name, (keepers = new Set()));
      keepers.add(node.id);
    }
  }
  const keptElsewhere = (name: string, nodeId: string) => {
    const keepers = keptBy.get(name);
    if (!keepers) return false;
    return keepers.size > 1 || !keepers.has(nodeId);
  };
  const push = (list: readonly string[], nodeId: string, taken?: ReadonlySet<string>) => {
    for (const p of list) {
      if (taken?.has(p) || keptElsewhere(p, nodeId)) continue;
      names.push(p);
    }
  };
  for (const node of flow.nodes) {
    if (node.type === "run-request") {
      const taken = new Set((node.takes ?? []).map((t) => t.name.trim()).filter(Boolean));
      const request = items.findRequest(node.requestId);
      if (request) push(requestPlaceholders(request), node.id, taken);
      for (const a of node.assertions ?? []) if (a.enabled) push(findPlaceholders(a.expected), node.id, taken);
      for (const t of node.takes ?? []) push(findPlaceholders(t.value), node.id);
    } else if (node.type === "run-case") {
      const c = items.suites.find((s) => s.id === node.suiteId)?.cases.find((x) => x.id === node.caseId);
      if (c) push(casePlaceholders(c), node.id);
    } else if (node.type === "run-suite") {
      const suite = items.suites.find((s) => s.id === node.suiteId);
      if (suite) push(suitePlaceholders(suite), node.id);
    } else if (node.type === "set-var") push(findPlaceholders(node.value), node.id);
    else if (node.type === "end-row") push(findPlaceholders(node.reason), node.id);
    else if (node.type === "if") push(findPlaceholders(node.condition.expected), node.id);
  }
  return unique(names);
}
