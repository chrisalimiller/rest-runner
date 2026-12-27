// Where a kept login token can be read, the new fields by keyboard with Undo, and long or failed values on screen.
import { readFileSync } from "node:fs";
import type { Collection } from "../../src/lib/collections";
import type { Flow, Keep, Take } from "../../src/lib/flows/types";
import { expect, request, saved, test, type App } from "../check";
import { everyStoredByte } from "../runs";

const TOKEN = "tok-made-up-7f3a9c2e51d84b06";

const row = (id: string, key: string, value: string) => ({ id, key, value, enabled: true });

const collections = (login: { postScript?: string }, use: "header" | "body"): Collection[] => [
  {
    id: "c",
    name: "Made up API",
    items: [
      saved(request("login", "{{baseUrl}}/login", { name: "Sign in", method: "POST", ...login })),
      saved(
        request(
          "use",
          "{{baseUrl}}/use",
          use === "header"
            ? { name: "Read with token", headers: [row("a", "Authorization", "Bearer {{token}}")] }
            : { name: "Read with token", method: "POST", bodyMode: "json", body: '{"session":"{{token}}"}' },
        ),
      ),
    ],
  },
];

const flowOf = (first: { keeps?: Keep[]; takes?: Take[] }, second = true): Flow => ({
  id: "f",
  name: "Sign in, then read",
  description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    { id: "one", type: "run-request", position: { x: 340, y: 160 }, requestId: "login", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true, ...first },
    ...(second ? [{ id: "two", type: "run-request" as const, position: { x: 640, y: 160 }, requestId: "use", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true }] : []),
  ],
  edges: [
    { id: "e1", source: "start", sourceHandle: "next", target: "one" },
    ...(second ? [{ id: "e2", source: "one", sourceHandle: "passed" as const, target: "two" }] : []),
  ],
});

async function run(app: App) {
  await app.root.getByRole("button", { name: /^Run(\s*·|$)/ }).click();
  await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();
}

async function download(app: App, button: string, to: string, role: "button" | "menuitem" = "button") {
  const [file] = await Promise.all([app.page.waitForEvent("download"), app.page.getByRole(role, { name: button, exact: true }).click()]);
  await file.saveAs(to);
  return readFileSync(to, "utf8");
}

const stepSettings = async (app: App, label: string) => {
  await app.root.locator(".react-flow__node").filter({ hasText: label }).first().click();
  const panel = app.root.getByRole("complementary", { name: "Step settings" });
  await expect(panel).toBeVisible();
  return panel;
};

for (const how of ["keep", "script"] as const) {
  for (const use of ["header", "body"] as const) {
    test(`a login token from a ${how}, sent in a ${use}: where it can be read`, async ({ app, api }, info) => {
      api.on("POST /local/login", { json: { token: TOKEN } });
      api.on("GET /local/use", { json: { ok: true } });
      api.on("POST /local/use", { json: { ok: true } });
      await app.open({
        section: "flows",
        collections: collections(how === "script" ? { postScript: 'rr.vars.set("token", rr.response.json().token)' } : {}, use),
        flows: [flowOf(how === "keep" ? { keeps: [{ id: "k", name: "token", path: "$.token" }] } : {})],
        more: { "flow-open": "f" },
      });
      await run(app);
      expect(api.calls).toHaveLength(2);
      for (const name of ["Sign in", "Read with token"]) await app.root.locator(".flow-step-head").filter({ hasText: name }).click();
      const live = (await app.root.getByRole("complementary", { name: "Flow run" }).innerText()).includes(TOKEN);
      const stored = (await everyStoredByte(app.page)).includes(TOKEN);
      await app.root.getByRole("button", { name: "Open report" }).click();
      await app.root.locator("table.flow-report-steps tbody tr").nth(1).click();
      const report = (await app.root.innerText()).includes(TOKEN);
      await app.root.getByRole("button", { name: /Show run log/ }).click();
      await expect(app.root.locator(".run-log")).toContainText("Started flow");
      const log = (await app.root.locator(".run-log").innerText()).includes(TOKEN);
      const html = (await download(app, "Export HTML report", info.outputPath("r.html"))).includes(TOKEN);
      const csv = (await download(app, "Export CSV report", info.outputPath("r.csv"))).includes(TOKEN);
      await app.root.getByRole("button", { name: "Back to flow" }).click();
      await app.root.getByRole("button", { name: "Flow actions" }).click();
      const flowFile = (await download(app, "Export", info.outputPath("flows.json"), "menuitem")).includes(TOKEN);
      const seen = { live, stored, report, log, html, csv, flowFile };
      console.log(how, use, JSON.stringify(seen));
      // Kept and set by a script are masked in the same places. A token that no credential carries is not known as one.
      expect(seen).toEqual({ live: use === "body", stored: use === "body", report: use === "body", log: false, html: use === "body", csv: use === "body", flowFile: false });
    });
  }
}

test("the new fields by keyboard: names, focus after remove, and Undo and Redo of each edit", async ({ app }) => {
  await app.open({ section: "flows", collections: collections({}, "header"), flows: [flowOf({})], more: { "flow-open": "f" } });
  const panel = await stepSettings(app, "Sign in");
  const node = async () => (await app.stored<Flow[]>("flows"))[0].nodes[1] as { keeps?: Keep[]; takes?: Take[] };
  const names = async () => [((await node()).keeps ?? []).map((k) => k.name), ((await node()).takes ?? []).map((t) => t.name)];
  // Edits of one step within a second are one Undo step, as for checks.
  const apart = () => app.page.waitForTimeout(1100);
  const add = panel.getByRole("button", { name: "Add kept value" });
  for (const name of ["a", "b", "c"]) {
    await add.focus();
    await app.page.keyboard.press("Enter");
    await apart();
    await panel.getByRole("textbox", { name: `Variable name for kept value ${["a", "b", "c"].indexOf(name) + 1}` }).focus();
    await app.page.keyboard.type(name);
    await apart();
  }
  await expect(panel.getByRole("group", { name: "Keep" })).toBeVisible();
  await panel.getByRole("button", { name: "Remove kept value b" }).focus();
  await app.page.keyboard.press("Enter");
  await expect(panel.getByRole("button", { name: "Remove kept value c" })).toBeFocused();
  await apart();
  await app.page.keyboard.press("Enter");
  await expect(panel.getByRole("button", { name: "Remove kept value a" })).toBeFocused();
  await apart();
  await app.page.keyboard.press("Space");
  await expect(add).toBeFocused();
  expect(await names()).toEqual([[], []]);

  const undo = app.root.getByRole("button", { name: "Undo", exact: true });
  const redo = app.root.getByRole("button", { name: "Redo", exact: true });
  await app.root.getByRole("button", { name: "Close settings" }).click();
  for (const want of [["a"], ["a", "c"], ["a", "b", "c"], ["a", "b", ""]]) {
    await undo.click();
    expect(await names()).toEqual([want, []]);
  }
  await redo.click();
  expect(await names()).toEqual([["a", "b", "c"], []]);

  const again = await stepSettings(app, "Sign in");
  await apart();
  await again.getByRole("button", { name: "Add step value" }).focus();
  await app.page.keyboard.press("Enter");
  await expect(again.getByRole("combobox", { name: "Variable name for step value 1" })).toBeFocused();
  await app.page.keyboard.type("who");
  await apart();
  await again.getByRole("combobox", { name: "Value for who" }).focus();
  await app.page.keyboard.type("me");
  await apart();
  await expect(again.getByRole("group", { name: "Set for this step" })).toBeVisible();
  // A name that no placeholder could read is marked and explained.
  await again.getByRole("textbox", { name: "Variable name for kept value 1" }).fill("{a}");
  await expect(again.getByRole("textbox", { name: "Variable name for kept value 1" })).toHaveAttribute("aria-invalid", "true");
  await expect(again.getByText("Kept value: A variable name cannot contain { or }.")).toBeVisible();
  await apart();
  await again.getByRole("button", { name: "Remove step value who" }).focus();
  await app.page.keyboard.press("Enter");
  await expect(again.getByRole("button", { name: "Add step value" })).toBeFocused();
  await app.root.getByRole("button", { name: "Close settings" }).click();
  await undo.click();
  expect((await node()).takes).toEqual([{ name: "who", value: "me" }]);
  await redo.click();
  expect((await node()).takes).toBeUndefined();
});

test("a value can be picked from the answer of a saved example", async ({ app, api }) => {
  api.on("POST /local/login", { json: { token: "t" } });
  const all = collections({}, "header");
  const login = all[0].items[0];
  if (login.kind !== "request") throw new Error("not a request");
  login.examples = [{ id: "ex", name: "Admin", request: { ...login.request, id: "ex", name: "Admin" } }];
  const flow = flowOf({}, false);
  Object.assign(flow.nodes[1], { requestId: "ex" });
  await app.open({ section: "flows", collections: all, flows: [flow], more: { "flow-open": "f" } });
  await run(app);
  const panel = await stepSettings(app, "Admin");
  await expect(panel.getByRole("button", { name: "Choose from answer" })).toBeVisible();
});

for (const theme of ["dark", "light"] as const) {
  test(`a long kept value and a missing one stay readable at 900x600, ${theme}`, async ({ app, api }) => {
    await app.page.setViewportSize({ width: 900, height: 600 });
    api.on("POST /local/login", { json: { token: "v".repeat(100_000) } });
    api.on("GET /local/use", { json: { ok: true } });
    api.on("POST /local/use", { json: { ok: true } });
    const flow = flowOf({ keeps: [{ id: "k", name: "token", path: "$.token" }] });
    await app.open({ section: "flows", theme, collections: collections({}, "body"), flows: [flow], more: { "flow-open": "f" } });
    await run(app);
    expect(api.calls).toHaveLength(2);
    await app.root.getByRole("button", { name: "Open report" }).click();
    await app.root.locator("table.flow-report-steps tbody tr").nth(1).click();
    const note = app.root.locator(".flow-report-notes li").first();
    await expect(note).toContainText("more characters)");
    expect((await note.innerText()).length).toBeLessThan(700);
    await app.shot(`long-${theme}`);

    api.on("POST /local/login", { json: { other: 1 } });
    await app.root.getByRole("button", { name: "Back to flow" }).click();
    await run(app);
    await app.root.getByRole("button", { name: "Open report" }).click();
    await app.root.locator("table.flow-report-steps tbody tr").nth(1).click();
    await expect(app.root.getByText("The request passed, but the step failed because a value could not be kept.")).toBeVisible();
    await app.shot(`why-${theme}`);
  });
}
