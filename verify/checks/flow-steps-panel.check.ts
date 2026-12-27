// The right-hand panel of Steps: what it says went in, whose send state it shows, and what a settings change keeps.
import type { Environment } from "../../src/lib/environments";
import type { Flow, RunRequestNode } from "../../src/lib/flows/types";
import { environments, expect, request, saved, test, type App } from "../check";

const OLD = "made-up-token-before";
const NEW = "made-up-token-after";

const envs: Environment[] = environments.map((e) => ({
  ...e,
  vars: [
    ...e.vars,
    { id: `${e.id}-version`, key: "version", value: "one", enabled: true },
    { id: `${e.id}-token`, key: "token", value: OLD, enabled: true, secret: true },
  ],
}));

const collections = [
  {
    id: "panel",
    name: "Panel",
    items: [
      saved(request("make", "{{baseUrl}}/make", { name: "Make a city", method: "POST" })),
      saved(request("read", "{{baseUrl}}/read?name={{name}}&v={{version}}&t={{token}}", { name: "Read the city" })),
      saved(request("lost", "{{baseUrl}}/lost?id={{nowhere}}", { name: "Needs a value" })),
    ],
  },
];

const step = (id: string, requestId: string, x: number, extra: Partial<RunRequestNode> = {}): RunRequestNode => ({
  id,
  type: "run-request",
  position: { x, y: 0 },
  requestId,
  retry: { times: 0, delayMs: 0 },
  httpErrorsFail: true,
  ...extra,
});

const flow = (...steps: RunRequestNode[]): Flow => ({
  id: "panel-flow",
  name: "Panel flow",
  description: "",
  nodes: [{ id: "start", type: "start", position: { x: 0, y: 0 } }, ...steps],
  edges: steps.map((s, i) => ({ id: `e${i}`, source: i ? steps[i - 1].id : "start", sourceHandle: i ? "passed" : "next", target: s.id })),
});

const open = (app: App, shown: Flow) => app.open({ section: "flows", environments: envs, collections, flows: [shown], more: { "flow-open": shown.id, "flow-views": {} } });
const card = (app: App, number: number) => app.root.locator(`[data-step-number="${number}"]`);
const choose = (app: App, number: number) => card(app, number).click({ position: { x: 4, y: 4 } });
const panel = (app: App) => app.root.getByRole("complementary", { name: "Step details" });

test("what went in is what that run had, also after the environment changed", async ({ app, api }) => {
  api.on("POST /local/make", { json: { city: "London" } });
  api.on("GET /local/read", { json: { ok: true } });
  await open(app, flow(step("s1", "make", 200, { keeps: [{ id: "k", path: "$.city", name: "name" }] }), step("s2", "read", 400)));

  await choose(app, 2);
  await expect(panel(app).getByRole("heading", { name: "What will go in" })).toBeVisible();

  await app.root.locator(".flow-head").getByRole("button", { name: "Run", exact: true }).click();
  await expect(app.root.locator(".flow-last-summary")).toContainText("Passed");
  await choose(app, 2);
  const went = panel(app).getByRole("region", { name: "What went in" });
  await expect(went).toContainText("London");
  await expect(went).toContainText("from step 1");
  await expect(went).toContainText("one");

  await app.page.getByRole("button", { name: "Edit environments" }).click();
  const dialog = app.page.getByRole("dialog", { name: "Environments" });
  await dialog.getByLabel("version value").fill("two");
  await dialog.getByRole("button", { name: "Show value of token" }).click();
  await dialog.getByLabel("token value (secret)").fill(NEW);
  await dialog.getByRole("button", { name: "Done" }).click();

  await expect(went).toContainText("one");
  await expect(went).not.toContainText("two");
  await expect(panel(app)).not.toContainText(OLD);
  await expect(panel(app)).not.toContainText(NEW);

  await panel(app).getByRole("button", { name: "Send just this step" }).click();
  await expect(panel(app).getByRole("heading", { name: "Step 2, just sent" })).toBeVisible();
  await expect(went).toContainText("two");
  await expect(panel(app)).not.toContainText(OLD);
  await expect(panel(app)).not.toContainText(NEW);
});

test("sending and its errors belong to the step, and a send without an answer can be stopped", async ({ app, api }) => {
  api.on("POST /local/make", { json: {}, delayMs: 15_000 });
  await open(app, flow(step("s1", "make", 200), step("s2", "lost", 400)));

  await choose(app, 2);
  await panel(app).getByRole("button", { name: "Send just this step" }).click();
  await expect(panel(app)).toContainText("missing {{nowhere}}");

  await choose(app, 1);
  await expect(panel(app)).not.toContainText("nowhere}}");
  await panel(app).getByRole("button", { name: "Send just this step" }).click();
  await expect(panel(app).getByRole("button", { name: "Sending..." })).toBeDisabled();

  await choose(app, 2);
  await expect(panel(app).getByRole("button", { name: "Send just this step" })).toBeEnabled();
  await expect(panel(app)).toContainText("missing {{nowhere}}");

  await choose(app, 1);
  await panel(app).getByRole("button", { name: "Close step details" }).click();
  await choose(app, 1);
  await expect(panel(app).getByRole("button", { name: "Sending..." })).toBeDisabled();
  await panel(app).getByRole("button", { name: "Stop" }).click();
  await expect(panel(app).getByRole("button", { name: "Send just this step" })).toBeEnabled();
  await expect(panel(app)).toContainText("Request cancelled");
});

test("a half-typed new Keep stays when the step's settings change", async ({ app }) => {
  await open(app, flow(step("s1", "make", 200)));
  await choose(app, 1);
  await card(app, 1).getByRole("button", { name: "+ Keep" }).click();
  await app.root.getByRole("textbox", { name: "JSON path" }).fill("json.id");

  await panel(app).getByRole("button", { name: "All step settings", exact: true }).click();
  await app.root.getByRole("complementary", { name: "Step settings" }).getByRole("textbox", { name: "Name", exact: true }).fill("Make it");

  await expect(app.root.getByRole("textbox", { name: "JSON path" })).toHaveValue("json.id");
});
