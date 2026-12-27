// The Library with 500 requests, 50 suites and 50 flows: changing tabs and typing a letter in the filter take under 100 ms.
import type { Collection } from "../../src/lib/collections";
import type { Flow, FlowNode } from "../../src/lib/flows/types";
import { assertion, expect, request, saved, suite, test, testCase, type App } from "../measure";

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const pad = (n: number) => String(n).padStart(3, "0");
const projects = [{ id: "people", name: "People" }, { id: "orders", name: "Orders" }];
const projectId = (i: number) => projects[i % 2].id;
/** Ten collections with five folders of ten requests. */
const collections = range(10).map((c) => ({
  id: `c${c}`,
  name: `Collection ${c}`,
  projectId: projectId(c),
  items: range(5).map((f) => ({
    kind: "folder" as const,
    id: `c${c}f${f}`,
    name: `Folder ${f}`,
    items: range(10).map((r) => {
      const n = c * 50 + f * 10 + r;
      return saved(request(`r${n}`, `{{baseUrl}}/people/${n}`, { name: `Request ${pad(n)}` }));
    }),
  })),
})) as Collection[];
const suites = range(50).map((n) => ({
  ...suite(`s${n}`, `Suite ${pad(n)}`, range(8).map((k) => testCase(`s${n}k${k}`, `Case ${k}`, "{{baseUrl}}/people", [assertion(`s${n}a${k}`, "status", "", "eq", "200")]))),
  projectId: projectId(n),
}));
const flows = range(50).map((n): Flow => {
  const nodes: FlowNode[] = [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    ...range(8).map((i): FlowNode => ({ id: `n${i}`, type: "run-request", position: { x: 340 + i * 260, y: 160 }, requestId: `r${n * 8 + i}`, retry: { times: 0, delayMs: 0 }, httpErrorsFail: true })),
  ];
  return {
    id: `f${n}`,
    name: `Flow ${pad(n)}`,
    description: "",
    projectId: projectId(n),
    nodes,
    edges: nodes.slice(1).map((to, i) => ({ id: `e${i}`, source: nodes[i].id, sourceHandle: i === 0 ? "next" : "passed", target: to.id })),
  };
});

const tabs = [
  ...Array.from({ length: 38 }, (_, index) => {
    const def = request(`r${index}`, `{{baseUrl}}/people/${index}`, { name: `Request ${pad(index)}` });
    return { id: `tab-${index}`, def, pinned: false, preview: false };
  }),
  { id: "suite:s0", kind: "suite", itemId: "s0", pinned: false, preview: false, caseId: "s0k0" },
  { id: "flow:f0", kind: "flow", itemId: "f0", pinned: false, preview: false },
];
const open = async (app: App, activeId: string) => {
  const expanded = collections.flatMap((c) => [c.id, ...c.items.map((f) => f.id)]);
  await app.open({ collections, suites, flows, more: { projects, expanded, tabs: { v: 2, activeId, tabs } } });
  await expect(app.root.getByRole("tablist", { name: "Open tabs" }).getByRole("tab")).toHaveCount(40);
};
const limits = { ms: 100 };

test("URL entry with 40 open tabs", async ({ app, measure }) => {
  await open(app, "tab-0");
  const field = app.root.getByRole("textbox", { name: "URL", exact: true });
  await measure("URL entry with 40 open tabs", {
    reset: async () => {
      await field.fill("{{baseUrl}}/people/0");
      await field.press("End");
    },
    run: () => field.press("x"),
    done: () => Array.from(document.querySelectorAll<HTMLTextAreaElement>("textarea.url-input")).some((el) => el.value.endsWith("/0x")),
    limits,
  });
});

test("filter entry with 40 open tabs", async ({ app, measure }) => {
  await open(app, "tab-0");
  const field = app.sidebar.getByRole("textbox", { name: "Filter the library" });
  await measure("filter entry with 40 open tabs", {
    reset: async () => {
      await field.fill("");
      await expect(app.sidebar.locator('[data-kind="flow"]').first()).toBeAttached();
      await field.focus();
    },
    run: () => field.press("u"),
    done: () => !document.querySelector('.library-sidebar [data-kind="flow"]'),
    limits,
  });
});

test("case entry with 40 open tabs", async ({ app, measure }) => {
  await open(app, "suite:s0");
  const field = app.root.getByRole("textbox", { name: "Test case name" }).first();
  await measure("case entry with 40 open tabs", {
    reset: async () => {
      await field.fill("Case zero");
      await field.press("End");
    },
    run: () => field.press("x"),
    done: () => Array.from(document.querySelectorAll<HTMLInputElement>('input[aria-label="Test case name"]')).some((el) => el.value === "Case zerox"),
    limits,
  });
});
