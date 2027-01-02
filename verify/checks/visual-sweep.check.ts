// Full-app visual sweep: captures GitHub Dark screenshots (1280x800) across every tab, panel, popover, and screen.
import type { Flow, FlowNode } from "../../src/lib/flows/types";
import type { Tool } from "../../src/lib/tools/types";
import { assertion, environments, expect, request, saved, suite, test, testCase, type Seed } from "../check";
import { addRows, ended, sendRows } from "../sheet";

const start: FlowNode = { id: "start", type: "start", position: { x: 80, y: 160 } };
const flow: Flow = {
  id: "greet",
  name: "Greet people",
  description: "Checks people endpoints and runs nightly",
  nodes: [
    start,
    { id: "get", type: "run-request", position: { x: 340, y: 160 }, requestId: "get-person", retry: { times: 1, delayMs: 0 }, httpErrorsFail: true },
    { id: "list", type: "run-request", position: { x: 600, y: 160 }, requestId: "list-people", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
    { id: "daily", type: "schedule", position: { x: 80, y: 340 }, schedule: { kind: "daily", time: "21:30" }, enabled: true },
  ],
  edges: [
    { id: "e1", source: "start", sourceHandle: "next", target: "get" },
    { id: "e2", source: "get", sourceHandle: "passed", target: "list" },
  ],
};

const smoke = suite("smoke", "Smoke checks", [
  testCase("one", "List people", "{{baseUrl}}/people", [assertion("a", "status", "", "eq", "200")]),
  testCase("two", "Missing person", "{{baseUrl}}/people/9", [assertion("b", "status", "", "eq", "200")]),
]);

const tool: Tool = {
  id: "person",
  name: "Find a person",
  description: "Look up a person record by ID",
  inputs: [{ name: "id", label: "Person ID", kind: "text", default: "1" }],
  calls: [{ id: "call", name: "Person", requestId: "get-person", mappings: { id: { input: "id" } }, write: false }],
  blocks: [
    { id: "card", type: "fields", title: "Person", fields: [{ path: "$.name", label: "Name", format: "text" }, { path: "$.role", label: "Role", format: "text" }], row: 0, span: 4, callId: "call" },
    { id: "raw", type: "json", title: "Person response", fields: [], row: 0, span: 4, callId: "call" },
  ],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
};

const getPerson = saved(
  request("get-person", "{{baseUrl}}/people/{{id}}", {
    name: "Get person",
    params: [
      { id: "gp-1", key: "include", value: "profile", enabled: true },
      { id: "gp-2", key: "", value: "", enabled: true },
    ],
    headers: [
      { id: "gh-1", key: "Accept", value: "application/json", enabled: true },
      { id: "gh-2", key: "X-Client", value: "rest-runner", enabled: true },
      { id: "gh-3", key: "", value: "", enabled: true },
    ],
    auth: { type: "none" },
  }),
);

const addPerson = saved(
  request("add-person", "{{baseUrl}}/people", {
    name: "Add person",
    method: "POST",
    headers: [
      { id: "ah-1", key: "Content-Type", value: "application/json", enabled: true },
      { id: "ah-2", key: "", value: "", enabled: true },
    ],
    bodyMode: "json",
    body: '{\n  "name": "Ada Lovelace",\n  "role": "Engineer"\n}',
    formBody: [
      { id: "af-1", key: "name", value: "Ada Lovelace", enabled: true },
      { id: "af-2", key: "role", value: "Engineer", enabled: true },
      { id: "af-3", key: "", value: "", enabled: true },
    ],
    preScript: 'rr.vars.set("traceId", "abc-123");',
    postScript: 'rr.test("status is 200", () => rr.expect(rr.response.status).toBe(200));\nrr.test("has name", () => rr.expect(rr.response.json().name).toBe("Grace"));',
    auth: { type: "none" },
  }),
);

const listPeople = saved(request("list-people", "{{baseUrl}}/people", { name: "List people" }));

const collections = [{ id: "people", name: "People", items: [getPerson, listPeople, addPerson] }];

const seed = (extra: Seed = {}): Seed => ({
  environments,
  collections,
  suites: [smoke],
  flows: [flow],
  tools: [tool],
  ...extra,
  more: {
    "flow-open": flow.id,
    "test-open-suite": smoke.id,
    "tool-open": tool.id,
    "tools-mode": "use",
    ...extra.more,
  },
});

async function tryShot(label: string, notes: string[], fn: () => Promise<void>, onError?: () => Promise<void>) {
  try {
    await fn();
  } catch (err) {
    notes.push(`SKIP ${label}: ${(err as Error).message.split("\n")[0]}`);
    await onError?.().catch(() => {});
  }
}

test("visual sweep across all screens, tabs, panels, and popovers", async ({ app, api }) => {
  test.setTimeout(180_000);
  const { page, root } = app;
  const notes: string[] = [];

  api.on("GET /local/people", { json: [{ id: 1, name: "Ada", role: "Engineer" }], headers: { "x-request-id": "req-001", "x-ratelimit-remaining": "99" } });
  api.on("GET /local/people/1", { json: { id: 1, name: "Ada", role: "Engineer" }, headers: { "x-request-id": "req-002" } });
  api.on("GET /local/people/2", { json: { id: 2, name: "Grace", role: "Admiral" }, headers: { "x-request-id": "req-003" } });
  api.on("GET /local/people/9", { status: 404, json: { error: "Not found" } });
  api.on("GET /local/people/{{id}}", { json: { id: 1, name: "Ada", role: "Engineer" } });
  api.on("POST /local/people", { status: 200, json: { id: 3, name: "Ada Lovelace", role: "Engineer" }, headers: { "x-request-id": "req-004", "x-ratelimit-remaining": "98" } });

  await page.setViewportSize({ width: 1280, height: 800 });
  await app.open(seed());

  const wait = (ms = 220) => page.waitForTimeout(ms);
  const shot = async (name: string) => {
    await wait(200);
    await app.shot(name);
  };

  // --- Requests: Params, Auth (none + bearer), Headers ---
  await app.openItem("Get person");
  await wait(200);

  await tryShot("01-request-params", notes, async () => {
    await root.getByRole("tab", { name: /^Params/ }).first().click();
    await shot("01-request-params");
  });

  await tryShot("02-request-auth-none", notes, async () => {
    await root.getByRole("tab", { name: /^Auth/ }).first().click();
    await shot("02-request-auth-none");
  });

  await tryShot(
    "03-request-auth-bearer",
    notes,
    async () => {
      const authSelect = root.locator(".req-details-body").locator("select, [role='combobox']").first();
      const tag = await authSelect.evaluate((el) => el.tagName);
      if (tag === "SELECT") {
        await authSelect.selectOption("bearer", { timeout: 5000 });
      } else {
        await authSelect.click({ timeout: 5000 });
        await page.getByRole("option", { name: /Bearer/i }).first().click({ timeout: 5000 });
      }
      await shot("03-request-auth-bearer");
    },
    () => page.keyboard.press("Escape"),
  );

  await tryShot("04-request-headers", notes, async () => {
    await root.getByRole("tab", { name: /^Headers/ }).first().click();
    await shot("04-request-headers");
  });

  // --- Requests: POST -> Body (JSON + Form), Scripts (Pre + Post) ---
  await app.openItem("Add person");
  await wait(200);

  await tryShot("05-request-body-json", notes, async () => {
    await root.getByRole("tab", { name: /^Body/ }).first().click();
    await shot("05-request-body-json");
  });

  await tryShot(
    "05b-request-body-form",
    notes,
    async () => {
      const bodySelect = root.getByLabel("Body type").or(root.getByRole("combobox", { name: "Body type" })).first();
      const tag = await bodySelect.evaluate((el) => el.tagName);
      if (tag === "SELECT") {
        await bodySelect.selectOption("urlencoded", { timeout: 5000 });
        await shot("05b-request-body-form");
        await bodySelect.selectOption("json", { timeout: 5000 });
      } else {
        await bodySelect.click({ timeout: 5000 });
        await page.getByRole("option", { name: /form|urlencoded/i }).first().click({ timeout: 5000 });
        await shot("05b-request-body-form");
        // Switch back to JSON for sending
        await bodySelect.click({ timeout: 5000 });
        await page.getByRole("option", { name: /JSON/i }).first().click({ timeout: 5000 });
      }
    },
    () => page.keyboard.press("Escape"),
  );

  await tryShot("06-request-scripts-pre", notes, async () => {
    await root.getByRole("tab", { name: /^Scripts/ }).first().click();
    await shot("06-request-scripts-pre");
  });

  await tryShot("06b-request-scripts-post", notes, async () => {
    await root.getByRole("tab", { name: /Post-response/ }).first().click();
    await shot("06b-request-scripts-post");
  });

  // --- + Use this request in... popover ---
  await tryShot("08-use-this-request-in", notes, async () => {
    await root.getByRole("button", { name: /Use this request in/ }).click();
    await expect(page.getByRole("dialog", { name: "Use this request in" })).toBeVisible();
    await shot("08-use-this-request-in");
    await page.keyboard.press("Escape");
    await wait(150);
  });

  // --- Response tabs after sending POST Add person ---
  await root.getByRole("button", { name: /^Send/ }).click();
  await expect(root.getByText("200").first()).toBeVisible();
  await wait(300);

  await tryShot("12-response-body", notes, async () => {
    await root.locator(".response").getByRole("tab", { name: /^Body/ }).click();
    await shot("12-response-body");
  });

  await tryShot("13-response-headers", notes, async () => {
    await root.locator(".response").getByRole("tab", { name: /^Headers/ }).click();
    await shot("13-response-headers");
  });

  await tryShot("14-response-sent-request", notes, async () => {
    await root.locator(".response").getByRole("tab", { name: /^Sent request/ }).click();
    await shot("14-response-sent-request");
  });

  await tryShot("15-response-scripts", notes, async () => {
    await root.locator(".response").getByRole("tab", { name: /^Scripts/ }).click();
    await shot("15-response-scripts");
  });

  // --- Rows / Sheet + Capture dialog ---
  await app.openItem("Get person");
  await tryShot("16-request-rows", notes, async () => {
    await addRows(app, { name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2") });
    await sendRows(app).click();
    await ended(app);
    await shot("16-request-rows");
  });

  await tryShot(
    "07-request-capture",
    notes,
    async () => {
      const changeBtn = root.getByRole("button", { name: /^Change$/ }).first();
      await changeBtn.click({ timeout: 5000 });
      await wait(250);
      await shot("07-request-capture");
      await page.keyboard.press("Escape");
      await wait(150);
    },
    () => page.keyboard.press("Escape"),
  );

  // --- StatusBar side panels: Variables & Certificates ---
  await tryShot("09-panel-variables", notes, async () => {
    await page.locator("footer").getByRole("button", { name: /Variables|unfilled/i }).click();
    await wait(300);
    await shot("09-panel-variables");
    await page.locator("footer").getByRole("button", { name: /Variables|unfilled/i }).click();
    await wait(200);
  });

  await tryShot("10-panel-certificates", notes, async () => {
    await page.locator("footer").getByRole("button", { name: /Certificates/i }).click();
    await wait(300);
    await shot("10-panel-certificates");
    await page.locator("footer").getByRole("button", { name: /Certificates/i }).click();
    await wait(200);
  });

  // --- Quick Open (Ctrl+K) ---
  await tryShot("11-quick-open", notes, async () => {
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog", { name: "Quick open" })).toBeVisible();
    await shot("11-quick-open");
    await page.keyboard.press("Escape");
    await wait(150);
  });

  // --- Flows: Steps view, Map view, Step Settings (1280 + 900) ---
  await app.section("Flows");
  await wait(250);

  await tryShot("17-flows-steps", notes, async () => {
    await root.getByRole("tab", { name: "Steps", exact: true }).or(root.getByRole("radio", { name: "Steps", exact: true })).first().click();
    await wait(250);
    await shot("17-flows-steps");
  });

  await tryShot("18-flows-map", notes, async () => {
    await root.getByRole("tab", { name: "Map", exact: true }).or(root.getByRole("radio", { name: "Map", exact: true })).first().click();
    await wait(300);
    await shot("18-flows-map");
  });

  await tryShot("19-flows-step-settings", notes, async () => {
    await root.locator('.react-flow__node[data-id="get"]').click();
    await wait(350);
    await shot("19-flows-step-settings");
  });

  await tryShot("19b-flows-step-settings-900", notes, async () => {
    await page.setViewportSize({ width: 900, height: 600 });
    await wait(350);
    await shot("19b-flows-step-settings-900");
    await page.setViewportSize({ width: 1280, height: 800 });
    await wait(200);
    await page.keyboard.press("Escape");
  });

  // --- Run the flow so Runs has rich items ---
  await tryShot("run-flow-for-runs", notes, async () => {
    await root.getByRole("button", { name: /^Run( ·|$)/ }).click();
    await expect(root.getByRole("button", { name: /Open report/ }).first()).toBeVisible({ timeout: 10_000 });
  });

  // --- Testing / Suites: Suite editor + Case editor ---
  await app.section("Testing");
  await wait(250);

  await tryShot("20-testing-suite", notes, async () => {
    await root.getByRole("button", { name: "Run suite" }).click();
    await expect(root.getByRole("button", { name: "Open report" }).first()).toBeVisible({ timeout: 10_000 });
    await shot("20-testing-suite");
  });

  await tryShot("21-testing-case", notes, async () => {
    await root.getByText("Missing person", { exact: true }).first().click();
    await shot("21-testing-case");
  });

  // --- Tools: Use + Edit ---
  await app.section("Tools");
  await wait(250);

  await tryShot("22-tools-use", notes, async () => {
    await root.getByRole("button", { name: "Look up", exact: true }).click();
    await expect(root.getByText("Ada").first()).toBeVisible({ timeout: 10_000 });
    await shot("22-tools-use");
  });

  await tryShot("23-tools-edit", notes, async () => {
    await root.getByRole("button", { name: "Edit", exact: true }).click();
    await shot("23-tools-edit");
  });

  // --- Runs: List + Detail ---
  await app.goTo("Runs");
  await wait(300);

  await tryShot("24-runs-list", notes, async () => {
    await shot("24-runs-list");
  });

  await tryShot("25-runs-detail", notes, async () => {
    const failedRow = root.locator("tr, [role='option'], button, [data-run-id]").filter({ hasText: /Smoke checks/ }).first();
    if (await failedRow.count()) {
      await failedRow.click();
      await wait(300);
    }
    await shot("25-runs-detail");
  });

  // --- Extra dialogs: Settings + Environments ---
  await app.section("Requests");
  await tryShot("26-settings-dialog", notes, async () => {
    await root.getByRole("button", { name: "Settings and about" }).click();
    await wait(250);
    await shot("26-settings-dialog");
    await page.keyboard.press("Escape");
  });

  await tryShot("27-environments-dialog", notes, async () => {
    await root.getByRole("button", { name: "Edit environments" }).click();
    await wait(250);
    await shot("27-environments-dialog");
    await page.keyboard.press("Escape");
  });

  if (notes.length) console.log("VISUAL_SWEEP_NOTES:\n" + notes.join("\n"));
});

test("visual sweep light-mode runs check", async ({ app, api }) => {
  api.on("GET /local/people", { json: [{ id: 1, name: "Ada" }] });
  await app.page.setViewportSize({ width: 1280, height: 800 });
  await app.open(seed({ theme: "light" }));
  await app.openItem("List people");
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await expect(app.root.getByText("200").first()).toBeVisible();
  await app.goTo("Runs");
  await app.page.waitForTimeout(300);
  await app.shot("28-runs-light");
});
