// The Library with 500 requests, 50 suites and 50 flows: changing tabs and typing a letter in the filter take under 100 ms.
import type { Collection } from "../../src/lib/collections";
import type { Flow, FlowNode } from "../../src/lib/flows/types";
import { assertion, expect, request, saved, suite, test, testCase } from "../measure";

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
const everything = [...collections.flatMap((c) => [c.id, ...c.items.map((f) => f.id)])];

test("with 500 requests, 50 suites and 50 flows, a tab and a letter in the filter each take under 100 ms", async ({ app, measure }) => {
  test.setTimeout(120_000);
  await app.open({ collections, suites, flows, more: { projects, expanded: everything } });
  for (const name of ["Request 499", "Request 007", "Suite 049", "Flow 049"]) {
    await app.sidebar.getByRole("textbox", { name: "Filter the library" }).fill(name);
    await app.sidebar.locator(".tree-main").filter({ hasText: name }).dblclick();
  }
  await app.sidebar.getByRole("textbox", { name: "Filter the library" }).fill("");
  const tabs = app.root.getByRole("tablist", { name: "Open tabs" });
  await expect(tabs.getByRole("tab")).toHaveCount(4);
  const tab = (name: string) => tabs.getByRole("tab", { name: new RegExp(name) });
  const from = (name: string, shown: string) => async () => {
    await tab(name).click();
    await expect(app.root.locator(shown)).toBeVisible();
  };
  const [REQUEST, SUITE] = ["#request-panel", ".testing-mode"];

  await measure("to another request", {
    reset: from("Request 499", REQUEST),
    run: () => tab("Request 007").click(),
    done: () => /people\/7$/.test(document.querySelector("#request-panel .url-input")?.textContent ?? "") || /people\/7$/.test(document.querySelector<HTMLInputElement>("#request-panel .url-input input, #request-panel input.url-input")?.value ?? ""),
    limits: { ms: 100 },
  });
  await measure("to a suite", {
    reset: from("Request 007", REQUEST),
    run: () => tab("Suite 049").click(),
    done: () => !!document.querySelector(".testing-mode .case-open, .testing-mode main"),
    limits: { ms: 100 },
  });
  await measure("to a flow", {
    reset: from("Suite 049", SUITE),
    run: () => tab("Flow 049").click(),
    done: () => document.querySelectorAll(".flows-layout .react-flow__node").length === 9,
    limits: { ms: 100 },
  });
  await measure("back to a request", {
    reset: from("Flow 049", ".flows-layout"),
    run: () => tab("Request 007").click(),
    done: () => !!document.querySelector("#request-panel .url-input"),
    limits: { ms: 100 },
  });

  const filter = app.sidebar.getByRole("textbox", { name: "Filter the library" });
  await measure("the first letter in the filter, which matches 550 of 600", {
    reset: async () => {
      await filter.fill("");
      await expect(app.sidebar.locator('[data-kind="suite"]').first()).toBeAttached();
      await filter.focus();
    },
    run: () => app.page.keyboard.press("u"),
    // Requests and suites have a "u" in their name, flows do not.
    done: () => !document.querySelector('.library-sidebar [data-kind="flow"]'),
    limits: { ms: 100 },
  });
  await measure("a letter that leaves a few", {
    reset: async () => {
      await filter.fill("Request 49");
      await expect(app.sidebar.locator('[data-kind="request"]')).toHaveCount(10);
      await filter.focus();
    },
    run: () => app.page.keyboard.press("9"),
    done: () => document.querySelectorAll('.library-sidebar [data-kind="request"]').length === 1,
    limits: { ms: 100 },
  });
});
