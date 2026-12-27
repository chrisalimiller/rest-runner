// Synthetic data for checks. It uses the app's own types, so a changed shape fails the typecheck. Import only types
// from src: a value would come from this worktree even when --base checks another version.
import type { Collection, RequestNode } from "../src/lib/collections";
import type { Environment } from "../src/lib/environments";
import type { Flow } from "../src/lib/flows/types";
import type { Assertion, TestCase, TestSuite } from "../src/lib/testing/types";
import type { Tool } from "../src/lib/tools/types";
import type { KeyValue, RequestDef } from "../src/lib/types";

export const API = "http://api.example.test";

const row = (id: string, key = "", value = ""): KeyValue => ({ id, key, value, enabled: true });

export function request(id: string, url: string, extra: Partial<RequestDef> = {}): RequestDef {
  return { id, name: id, method: "GET", url, params: [row(`${id}-p`)], headers: [row(`${id}-h`)], bodyMode: "none", body: "", formBody: [row(`${id}-f`)], auth: { type: "none" }, ...extra };
}
export const saved = (def: RequestDef): RequestNode => ({ kind: "request", id: def.id, request: def, examples: [] });

/** Each environment has its own path, so `api.calls` shows which one a request used. */
export const environments: Environment[] = [
  { id: "local", name: "Local", color: "none", isProduction: false, vars: [row("local-v", "baseUrl", `${API}/local`)] },
  { id: "production", name: "Production", color: "red", isProduction: true, vars: [row("production-v", "baseUrl", `${API}/production`)] },
];

export const collections: Collection[] = [
  {
    id: "people",
    name: "People",
    items: [
      saved(request("get-person", "{{baseUrl}}/people/{{id}}", { name: "Get person" })),
      saved(request("list-people", "{{baseUrl}}/people", { name: "List people" })),
      saved(request("add-person", "{{baseUrl}}/people", { name: "Add person", method: "POST", bodyMode: "json", body: '{"name":"Ada"}' })),
    ],
  },
];

export const assertion = (id: string, source: Assertion["source"], property: string, op: Assertion["op"], expected: string): Assertion => ({ id, enabled: true, source, property, op, expected });
export const testCase = (id: string, name: string, url: string, assertions: Assertion[]): TestCase => ({ id, name, enabled: true, request: request(`${id}-request`, url), preScript: "", postScript: "", assertions });
export const suite = (id: string, name: string, cases: TestCase[]): TestSuite => ({
  id,
  name,
  description: "",
  cases,
  options: { mode: "sequential", concurrency: 1, delayMs: 0, repeat: 1, stopOnFailure: false, httpErrorsFail: true, scriptTimeoutMs: 5000 },
});

export interface Seed {
  /** The kind of tab that is on screen: a request, or the first suite, flow or tool. As the version with four sections stored it. */
  section?: "requests" | "testing" | "flows" | "tools";
  theme?: "dark" | "light";
  environment?: "local" | "production" | null;
  environments?: Environment[];
  collections?: Collection[];
  suites?: TestSuite[];
  flows?: Flow[];
  tools?: Tool[];
  /** Any other stored value, by its key without "rest-runner.". */
  more?: Record<string, unknown>;
}

/** The local storage of a computer that has used the app before. */
export function storage(seed: Seed): Record<string, unknown> {
  const items = {
    onboarded: true,
    "secrets-notice-seen": true,
    "schedule-environments-saved": true,
    theme: seed.theme ?? "dark",
    section: seed.section ?? "requests",
    environments: seed.environments ?? environments,
    "active-environment": seed.environment === undefined ? "local" : seed.environment,
    collections: seed.collections ?? collections,
    "test-suites": seed.suites ?? [],
    flows: seed.flows ?? [],
    tools: seed.tools ?? [],
    // These checks are written for the Map. A flow with no entry here opens as Steps.
    "flow-views": Object.fromEntries((seed.flows ?? []).map((flow) => [flow.id, "map"])),
    ...(seed.section === "testing" ? { "test-open-suite": seed.suites?.[0]?.id } : seed.section === "flows" ? { "flow-open": seed.flows?.[0]?.id } : seed.section === "tools" ? { "tool-open": seed.tools?.[0]?.id } : {}),
    ...seed.more,
  };
  return Object.fromEntries(Object.entries(items).map(([key, value]) => [`rest-runner.${key}`, value]));
}
