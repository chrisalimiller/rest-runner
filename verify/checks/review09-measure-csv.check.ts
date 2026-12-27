import type { Flow } from "../../src/lib/flows/types";
import { expect, request, saved, suite, test, type Seed } from "../measure";

const range = (count: number) => Array.from({ length: count }, (_, i) => i);
const collections = [{
  id: "calls", name: "Calls",
  items: range(500).map((i) => saved(request(`r${i}`, `{{baseUrl}}/call/${i}`, { name: `Call ${String(i).padStart(3, "0")}` }))),
}];
const suites = range(50).map((i) => ({
  ...suite(`s${i}`, `Suite ${String(i).padStart(3, "0")}`, []),
  ...(i === 0 ? { data: { name: "rows.csv", text: `id,value\n${range(20000).map((row) => `${row},synthetic value ${row}`).join("\n")}\n` } } : {}),
  cases: range(4).map((c) => ({ id: `s${i}-${c}`, name: `Case ${c}`, enabled: true, request: { kind: "linked", requestId: "r0", overrides: {} }, preScript: "", postScript: "", assertions: [] })),
})) as unknown as Seed["suites"];
const flows = range(50).map((i): Flow => ({
  id: `f${i}`, name: `Flow ${i}`, description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    { id: "step", type: "run-request", position: { x: 340, y: 160 }, requestId: `r${i}`, retry: { times: 0, delayMs: 0 } },
  ],
  edges: [{ id: "wire", source: "start", sourceHandle: "next", target: "step" }],
}));

test("typing with 200 uses and a 20,000-row suite CSV", async ({ app, measure }) => {
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ collections, suites, flows, more: { projects: [{ id: "one", name: "One" }], expanded: ["one", "calls"] } });
  await app.openItem("Call 000");
  const url = app.root.getByRole("textbox", { name: "URL" });
  await expect(url).toBeVisible();
  await measure("URL typing with 20,000 rows", {
    times: 10,
    reset: async () => { await url.fill("{{baseUrl}}/call/0"); await url.press("End"); },
    run: () => url.press("q"),
    done: () => (document.querySelector<HTMLInputElement>('.root-sections [aria-label="URL"]')?.value ?? "").endsWith("q"),
    limits: { ms: 100 },
  });
  await app.openItem("Suite 001");
  const name = app.root.getByRole("textbox", { name: "Suite name" });
  await measure("different suite changing with 20,000 rows in the library", {
    times: 10,
    reset: async () => { await name.fill("Suite 001"); await name.press("End"); },
    run: () => name.press("q"),
    done: () => (document.querySelector<HTMLInputElement>('[aria-label="Suite name"]')?.value ?? "").endsWith("q"),
    limits: { ms: 100 },
  });
  await measure("open the request after changing a different suite", {
    times: 10,
    reset: async () => {
      await app.openItem("Suite 001");
      await name.fill("Suite 001q");
    },
    run: () => app.openItem("Call 000"),
    done: () => !!document.querySelector('.root-sections [aria-label="URL"]'),
    limits: { ms: 300 },
  });
});
