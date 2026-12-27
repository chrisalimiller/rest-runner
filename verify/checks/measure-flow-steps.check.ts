// Typing in "What happens next?" on a 100-step flow stays under 50 ms per keystroke.
import type { Collection } from "../../src/lib/collections";
import type { Flow, FlowNode } from "../../src/lib/flows/types";
import { expect, request, saved, test } from "../measure";

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

const collections: Collection[] = [
  {
    id: "bulk",
    name: "Bulk API",
    items: range(40).map((i) =>
      saved(request(`req-${i}`, `{{baseUrl}}/items/${i}`, { name: `Fetch item ${i}` })),
    ),
  },
];

const hundredStepFlow = (): Flow => {
  const nodes: FlowNode[] = [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    ...range(100).map((i): FlowNode => ({
      id: `n${i}`,
      type: "run-request",
      position: { x: 340 + i * 260, y: 160 },
      requestId: `req-${i % 40}`,
      retry: { times: 0, delayMs: 0 },
      httpErrorsFail: true,
    })),
  ];
  return {
    id: "hundred",
    name: "Hundred steps",
    description: "",
    nodes,
    edges: nodes.slice(1).map((to, i) => ({
      id: `e${i}`,
      source: nodes[i].id,
      sourceHandle: i === 0 ? "next" : "passed",
      target: to.id,
    })),
  };
};

test("typing in What happens next? on a 100-step flow takes under 50 ms", async ({ app, measure }) => {
  await app.open({
    section: "flows",
    collections,
    flows: [hundredStepFlow()],
    more: { "flow-open": "hundred", "flow-views": {} },
  });
  await expect(app.root.locator('[data-step-number="100"]')).toBeAttached();
  const composer = app.root.getByRole("combobox", { name: "What happens next?" });
  await composer.scrollIntoViewIfNeeded();

  await measure("type in composer on 100-step flow", {
    reset: async () => {
      await composer.fill("Fetch item ");
      await composer.focus();
    },
    run: () => app.page.keyboard.press("7"),
    done: () => {
      const input = document.querySelector<HTMLInputElement>(".steps-bottom-composer input");
      return input?.value === "Fetch item 7";
    },
    limits: { ms: 50 },
  });
});

test("typing in a value of a step on a 100-step flow takes under 50 ms", async ({ app, measure }) => {
  const flow = hundredStepFlow();
  flow.nodes[50] = { type: "set-var", id: flow.nodes[50].id, position: flow.nodes[50].position, name: "city", value: "Lon" };
  flow.edges[50].sourceHandle = "next";
  await app.open({ section: "flows", collections, flows: [flow], more: { "flow-open": "hundred", "flow-views": {} } });
  const row = app.root.locator('[data-step-number="50"]');
  await row.scrollIntoViewIfNeeded();
  await row.getByRole("button", { name: "Lon", exact: true }).click();
  const value = app.root.getByRole("textbox", { name: "Value" });

  await measure("type in a step value on a 100-step flow", {
    reset: async () => {
      await value.fill("Lon");
      await value.focus();
      await value.press("End");
    },
    run: () => app.page.keyboard.press("7"),
    done: () => document.querySelector('[data-step-number="50"] .step-sentence')?.textContent?.includes("Lon7") === true,
    limits: { ms: 50 },
  });
});
