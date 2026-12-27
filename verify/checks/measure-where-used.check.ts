// Typing in the URL of a request that 200 cases use, beside 500 requests, 50 suites and 50 flows.
import type { Collection } from "../../src/lib/collections";
import type { Flow, FlowNode } from "../../src/lib/flows/types";
import { expect, request, saved, suite, test, type Seed } from "../measure";

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const collections: Collection[] = [
  { id: "c", name: "Calls", items: range(500).map((n) => saved(request(`r${n}`, `{{baseUrl}}/people/${n}`, { name: `Request ${String(n).padStart(3, "0")}` }))) },
];
const linked = (id: string, requestId: string) => ({ id, name: id, enabled: true, request: { kind: "linked", requestId, overrides: {} }, preScript: "", postScript: "", assertions: [] });
const suites = range(50).map((n) => ({ ...suite(`s${n}`, `Suite ${n}`, []), cases: range(8).map((k) => linked(`s${n}k${k}`, k < 4 ? "r0" : `r${n * 4 + k}`)) })) as unknown as Seed["suites"];
const flows = range(50).map((n): Flow => {
  const nodes: FlowNode[] = [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    ...range(8).map((i): FlowNode => ({ id: `n${i}`, type: "run-request", position: { x: 340 + i * 260, y: 160 }, requestId: i === 0 ? "r0" : `r${n * 8 + i}`, retry: { times: 0, delayMs: 0 }, httpErrorsFail: true })),
  ];
  return { id: `f${n}`, name: `Flow ${n}`, description: "", nodes, edges: nodes.slice(1).map((to, i) => ({ id: `e${i}`, source: nodes[i].id, sourceHandle: i === 0 ? "next" : "passed", target: to.id })) };
});

test("a letter typed in the URL under 100 ms", async ({ app, measure }) => {
  await app.open({ collections, suites, flows, more: { expanded: ["c"] } });
  await app.openItem("Request 000");
  const url = app.root.getByRole("textbox", { name: "URL" });
  await expect(url).toBeVisible();
  await measure("a letter typed in the URL", {
    times: 20,
    reset: async () => {
      await url.fill("{{baseUrl}}/people/0");
      await url.press("End");
    },
    run: () => app.page.keyboard.press("q"),
    done: () => {
      const el = document.querySelector<HTMLInputElement>('.root-sections [aria-label="URL"]');
      return !!el && (el.value ?? el.textContent ?? "").endsWith("q");
    },
    limits: { ms: 100 },
  });
});

const large = { name: "rows.csv", text: `id,value\n${range(20000).map((row) => `${row},made up ${row}`).join("\n")}\n` };

test("opening the request after another suite changed, beside a 20,000-row CSV", async ({ app, measure }) => {
  const withRows = suites!.map((s, i) => (i === 0 ? { ...(s as object), data: large } : s)) as Seed["suites"];
  await app.open({ collections, suites: withRows, flows, more: { expanded: ["c"] } });
  await app.openItem("Request 000");
  let change = 0;
  await measure("open the request after changing another suite", {
    times: 10,
    reset: async () => {
      await app.openItem("Suite 1");
      await app.root.getByRole("textbox", { name: "Suite name" }).fill(`Suite 1 change ${++change}`);
    },
    run: () => app.openItem("Request 000"),
    done: () => !!document.querySelector('.root-sections [aria-label="URL"]'),
    limits: { ms: 300 },
  });
});
