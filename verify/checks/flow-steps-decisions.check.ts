// The open points of review 13, as decided: each test failed before its change.
import type { Collection } from "../../src/lib/collections";
import type { Flow, FlowNode, FlowOutput } from "../../src/lib/flows/types";
import { expect, request, saved, test, type App } from "../check";

const at = { x: 0, y: 0 };
const run = (id: string, requestId: string, extra: object = {}): FlowNode => ({ id, type: "run-request", position: at, requestId, retry: { times: 0, delayMs: 0 }, httpErrorsFail: true, ...extra });
const wait = (id: string, ms: number, extra: object = {}): FlowNode => ({ id, type: "wait", position: at, ms, ...extra });
const flowOf = (nodes: FlowNode[], wires: [string, FlowOutput, string][]): Flow => ({
  id: "flow",
  name: "Made up flow",
  description: "",
  nodes: [{ id: "start", type: "start", position: at } satisfies FlowNode, ...nodes].map((n, i) => ({ ...n, position: { x: 80 + i * 260, y: 160 } })),
  edges: wires.map(([source, sourceHandle, target], i) => ({ id: `e${i}`, source, sourceHandle, target })),
});

const longName = "VeryLongCustomerAccountVerificationAndEnrichmentEndpointNameWithoutSpaces";
const longVar = "primaryRegionalCustomerAccountVerificationTokenIdentifier";
const collections: Collection[] = [
  {
    id: "made-up",
    name: "Made up",
    items: [
      saved(request("plain", "{{baseUrl}}/plain", { name: "Plain" })),
      saved(request("long", `{{baseUrl}}/v1/{{${longVar}}}`, { name: longName, method: "POST" })),
    ],
  },
];

const open = (app: App, flow: Flow) => app.open({ section: "flows", collections, flows: [flow], more: { "flow-open": flow.id, "flow-views": {} } });
const step = (app: App, n: number) => app.root.locator(`[data-step-number="${n}"]`);
const stored = async (app: App) => (await app.stored<Flow[]>("flows"))[0];
const waitsOf = async (app: App) => (await stored(app)).nodes.flatMap((n) => (n.type === "wait" ? [n.ms] : []));
const editor = (app: App) => app.root.locator(".step-inline-editor");
const undo = (app: App) => app.root.getByRole("button", { name: "Undo", exact: true });
const box = (app: App) => app.root.getByRole("combobox", { name: "What happens next?" });
const twoWaits = () => flowOf([wait("a", 1000), wait("b", 2000)], [["start", "next", "a"], ["a", "next", "b"]]);

test("Escape puts the step back and leaves no Undo step, a click elsewhere keeps the change", async ({ app }) => {
  await open(app, twoWaits());
  await step(app, 1).getByRole("button", { name: "1 s" }).click();
  await editor(app).getByRole("textbox").fill("9 s");
  await expect.poll(() => waitsOf(app)).toEqual([9000, 2000]);
  await editor(app).getByRole("textbox").press("Escape");
  await expect(editor(app)).toHaveCount(0);
  await expect.poll(() => waitsOf(app)).toEqual([1000, 2000]);
  await expect(undo(app)).toBeDisabled();
  await expect(step(app, 1)).toBeFocused();

  await step(app, 1).getByRole("button", { name: "1 s" }).click();
  await expect(editor(app).getByRole("button", { name: "Close" })).toHaveCount(0);
  await editor(app).getByRole("textbox").fill("5 s");
  await step(app, 2).getByRole("button", { name: "2 s" }).click();
  await expect(editor(app).getByRole("textbox")).toHaveValue("2 s");
  await editor(app).getByRole("button", { name: "Done" }).click();
  await expect.poll(() => waitsOf(app)).toEqual([5000, 2000]);
});

test("a name given on the Map shows after the sentence and in the step's name", async ({ app }) => {
  await open(app, flowOf([wait("a", 1000, { label: "Let the queue drain" }), wait("b", 2000)], [["start", "next", "a"], ["a", "next", "b"]]));
  await expect(step(app, 1).locator(".step-name")).toHaveText("Let the queue drain");
  await expect(step(app, 1)).toHaveAccessibleName(/named Let the queue drain/);
  await expect(step(app, 2).locator(".step-name")).toHaveCount(0);
});

test("a handled failure outside a loop can go on to the next step, and end the path again", async ({ app }) => {
  const flow = flowOf(
    [run("r", "plain"), wait("caught", 1000), wait("next", 2000)],
    [["start", "next", "r"], ["r", "passed", "next"], ["r", "failed", "caught"]],
  );
  await open(app, flow);
  const goesOn = async () => (await stored(app)).edges.some((e) => e.source === "caught" && e.sourceHandle === "next" && e.target === "next");
  expect(await goesOn()).toBe(false);
  await app.root.getByRole("button", { name: "Go on to the next step instead" }).click();
  await expect.poll(goesOn).toBe(true);
  await app.root.getByRole("button", { name: "End the path here instead" }).click();
  await expect.poll(goesOn).toBe(false);
});

test("a handled failure on the last step has no link to a next step", async ({ app }) => {
  await open(app, flowOf([run("r", "plain"), wait("caught", 1000)], [["start", "next", "r"], ["r", "failed", "caught"]]));
  await expect(step(app, 2)).toBeVisible();
  await expect(app.root.getByRole("button", { name: "Go on to the next step instead" })).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`Steps names the failed side and uses plain borders in ${theme}`, async ({ app }) => {
    const flow = flowOf(
      [run("request", "plain"), wait("passed", 1000), wait("failed", 2000), wait("end", 3000)],
      [["start", "next", "request"], ["request", "passed", "passed"], ["request", "failed", "failed"], ["passed", "next", "end"], ["failed", "next", "end"]],
    );
    await app.open({ section: "flows", theme, collections, flows: [flow], more: { "flow-open": flow.id, "flow-views": {} } });
    const passed = app.root.getByRole("region", { name: "If step 1 passed" });
    const failed = app.root.getByRole("region", { name: "If step 1 failed" });
    await expect(passed.locator(".step-side-head")).toContainText("If step 1 passed");
    await expect(failed.locator(".step-side-head")).toContainText("If step 1 failed");
    await app.shot(`step-sides-${theme}`);
    for (const side of [passed, failed]) {
      await expect(side).toHaveCSS("border-left-width", "1px");
      expect(await side.evaluate((el) => getComputedStyle(el).borderLeftColor)).toBe(await side.evaluate((el) => getComputedStyle(el).borderTopColor));
    }
  });
}

test("long names nested at 900x600 give no sideways scroll, also with Variables docked", async ({ app }) => {
  await app.page.setViewportSize({ width: 900, height: 600 });
  const long = run("deep", "long", {
    label: longVar,
    keeps: [{ id: "k", path: "$.data.organization.office.primaryTokenIdentifier", name: longVar }],
    takes: [{ name: longVar, value: `{{${longVar}}}` }],
    assertions: [{ id: "as", source: "json", property: `data.${longVar}`, op: "eq", expected: longVar, enabled: true }],
    retry: { times: 3, delayMs: 5000 },
  });
  const iff = (id: string): FlowNode => ({ id, type: "if", position: at, condition: { source: "variable", property: longVar, op: "eq", expected: longVar } });
  await open(
    app,
    flowOf(
      [{ id: "lp", type: "loop", position: at, data: { name: `${longName}.csv`, text: "name\nLondon" } }, iff("one"), iff("two"), long, wait("caught", 1000)],
      [["start", "next", "lp"], ["lp", "row", "one"], ["one", "true", "two"], ["two", "true", "deep"], ["deep", "failed", "caught"]],
    ),
  );
  const view = app.root.locator(".steps-view");
  // The elements that reach past the view, so a failure names them.
  const past = () =>
    view.evaluate((el) => {
      const edge = el.getBoundingClientRect().left + el.clientWidth + 1;
      return [...el.querySelectorAll<HTMLElement>("*")]
        .filter((child) => child.getBoundingClientRect().right > edge)
        .map((child) => `${child.tagName}.${child.className} ${Math.round(child.getBoundingClientRect().width)}`)
        .slice(0, 12);
    });
  await expect(step(app, 1)).toBeVisible();
  expect(await past()).toEqual([]);
  expect(await view.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await app.page.getByRole("button", { name: "Variables", exact: true }).click();
  expect(await past()).toEqual([]);
  expect(await view.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});

test("after the last step is deleted the focus is in the box, with its list closed", async ({ app }) => {
  await open(app, flowOf([wait("a", 1000)], [["start", "next", "a"]]));
  await step(app, 1).focus();
  await app.page.keyboard.press("Delete");
  await expect(box(app)).toBeFocused();
  await expect(app.root.getByRole("listbox")).toHaveCount(0);
  await app.page.keyboard.press("Enter");
  expect((await stored(app)).nodes.map((n) => n.type)).toEqual(["start"]);
  await box(app).click();
  await expect(app.root.getByRole("listbox")).toBeVisible();
});
