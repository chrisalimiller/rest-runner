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
    more: { "flow-open": "hundred" },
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
