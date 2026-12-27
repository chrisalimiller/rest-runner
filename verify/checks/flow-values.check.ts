// Run request steps keep values from their answers as flow variables and set step-only values without scripts.
import { readFileSync } from "node:fs";
import type { Collection } from "../../src/lib/collections";
import type { Environment } from "../../src/lib/environments";
import type { Flow } from "../../src/lib/flows/types";
import { API, expect, request, saved, test, type Api, type App } from "../check";
import { everyStoredByte } from "../runs";

const read0310 = (name: string) => readFileSync(new URL(`../fixtures/0310/${name}.json`, import.meta.url), "utf8");
interface Sent {
  method: string;
  url: string;
  body?: string;
}
const sends0310 = JSON.parse(read0310("sends")) as Record<"suites" | "flows" | "tools", Record<string, Sent[]>>;
const expectedCalls = (list: Sent[]) => list.map((r) => [r.method + " " + r.url.replace(API, ""), r.body ?? null]);
const happened = (api: Api, from = 0) => api.calls.slice(from).map((c, i) => [c, api.bodies[from + i]]);

const waitAnimations = (app: App) =>
  app.page.evaluate(() => Promise.all(document.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))));

const baseCollections = (): Collection[] => [
  {
    id: "echo",
    name: "Echo API",
    items: [
      saved(
        request("post-city", "{{baseUrl}}/post?country={{country}}", {
          name: "Post city",
          method: "POST",
          bodyMode: "json",
          body: '{"city":"London"}',
        }),
      ),
      saved(
        request("send-payload", "{{baseUrl}}/echo?name={{name}}", {
          name: "Send payload",
          method: "POST",
          bodyMode: "text",
          body: "{{payload}}",
        }),
      ),
      saved(request("get-city", "{{baseUrl}}/get?name={{name}}", { name: "Read back" })),
    ],
  },
];

const cityFlow = (extra?: { retryTimes?: number; keepPath?: string; keepName?: string }): Flow => ({
  id: "city-flow",
  name: "Create, then read back",
  description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    {
      id: "step1",
      type: "run-request",
      position: { x: 340, y: 160 },
      requestId: "post-city",
      retry: { times: extra?.retryTimes ?? 0, delayMs: 10 },
      httpErrorsFail: true,
      keeps: [{ id: "k1", path: extra?.keepPath ?? "$.json.city", name: extra?.keepName ?? "name" }],
      takes: [{ name: "country", value: "UK" }],
    },
    {
      id: "step2",
      type: "run-request",
      position: { x: 640, y: 160 },
      requestId: "get-city",
      retry: { times: 0, delayMs: 0 },
      httpErrorsFail: true,
      takes: [{ name: "name", value: "{{name}}" }],
    },
  ],
  edges: [
    { id: "e1", source: "start", sourceHandle: "next", target: "step1" },
    { id: "e2", source: "step1", sourceHandle: "passed", target: "step2" },
  ],
});

async function openStepSettings(app: App, label: string) {
  await app.root.locator(".react-flow__node").filter({ hasText: label }).first().click();
  await expect(app.root.getByRole("complementary", { name: "Step settings" })).toBeVisible();
  await waitAnimations(app);
}

test("keeps a 3,000-character value, passes it to the next step via take, and sends all 3,000", async ({ app, api }) => {
  const big = "X".repeat(3000);
  api.on("POST /local/post", { json: { json: { payload: big, city: "London" } } });
  api.on("POST /local/echo", { json: { ok: true } });
  api.on("GET /local/get", { json: { ok: true } });

  const flow: Flow = {
    id: "big-flow",
    name: "Big value",
    description: "",
    nodes: [
      { id: "start", type: "start", position: { x: 80, y: 160 } },
      {
        id: "step1",
        type: "run-request",
        position: { x: 340, y: 160 },
        requestId: "post-city",
        retry: { times: 0, delayMs: 0 },
        httpErrorsFail: true,
        keeps: [
          { id: "k-big", path: "$.json.payload", name: "bigPayload" },
          { id: "k-city", path: "$.json.city", name: "city" },
        ],
      },
      {
        id: "step2",
        type: "run-request",
        position: { x: 640, y: 160 },
        requestId: "send-payload",
        retry: { times: 0, delayMs: 0 },
        httpErrorsFail: true,
        takes: [
          { name: "payload", value: "{{bigPayload}}" },
          { name: "name", value: "{{city}}" },
        ],
      },
      {
        id: "step3",
        type: "run-request",
        position: { x: 940, y: 160 },
        requestId: "get-city",
        retry: { times: 0, delayMs: 0 },
        httpErrorsFail: true,
      },
    ],
    edges: [
      { id: "e1", source: "start", sourceHandle: "next", target: "step1" },
      { id: "e2", source: "step1", sourceHandle: "passed", target: "step2" },
      { id: "e3", source: "step2", sourceHandle: "passed", target: "step3" },
    ],
  };

  await app.open({ section: "flows", collections: baseCollections(), flows: [flow], more: { "flow-open": "big-flow" } });
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect.poll(() => api.calls.length).toBe(3);
  await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();
  expect(api.calls[1]).toBe("POST /local/echo?name=London");
  expect(api.bodies[1]).toBe(big);
  expect(api.bodies[1]?.length).toBe(3000);
  // `name` was a step-only take on step 2 and must not leak to step 3.
  expect(api.calls[2]).toBe("GET /local/get?name={{name}}");
});

test("a 0.3.10 flow file sends what it sent before", async ({ app, api }) => {
  for (const r of sends0310.flows["Order flow"]) {
    api.on(`${r.method} ${new URL(r.url).pathname}`, { json: { token: "t-1", id: 3 } });
  }
  const envs: Environment[] = [
    {
      id: "test",
      name: "Test",
      color: "none",
      isProduction: false,
      vars: [
        { id: "v1", key: "baseUrl", value: `${API}/shop`, enabled: true },
        { id: "v2", key: "user", value: "demo", enabled: true },
      ],
    },
  ];
  await app.open({ section: "flows", collections: [], suites: [], flows: [], tools: [], environments: envs, environment: "test" as never });
  await app.root.locator("input[type=file]").first().setInputFiles({
    name: "flows-0310.json",
    mimeType: "application/json",
    buffer: Buffer.from(read0310("flows")),
  });
  await expect(app.root.getByText("Order flow", { exact: true }).first()).toBeVisible();
  await app.root.getByText("Order flow", { exact: true }).first().click();
  const from = api.calls.length;
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect.poll(() => happened(api, from)).toEqual(expectedCalls(sends0310.flows["Order flow"]));
  await expect(app.root.getByRole("button", { name: "Run", exact: true })).toBeVisible();
});

test("a missing kept value fails the step with its name, sends nothing after it, and a retry that finds it passes", async ({ app, api }) => {
  // Missing with no retries: fails naming `city` and never calls step 2.
  api.on("POST /local/post", { json: { json: { other: "x" } } });
  api.on("GET /local/get", { json: { ok: true } });
  await app.open({
    section: "flows",
    collections: baseCollections(),
    flows: [cityFlow({ retryTimes: 0, keepPath: "$.json.city", keepName: "city" })],
    more: { "flow-open": "city-flow" },
  });
  await app.root.getByRole("button", { name: /^Run(\s*·|$)/ }).click();
  await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();
  expect(api.calls).toEqual(["POST /local/post?country=UK"]);
  await app.root.getByRole("button", { name: "Open report" }).click();
  await expect(app.root.getByText("city is not in the answer (json.city).")).toBeVisible();

  // Retry: try 1 misses `city`, try 2 returns `city`, flow passes and step 2 receives it.
  let tries = 0;
  api.calls.length = 0;
  api.bodies.length = 0;
  api.on("POST /local/post", () => (++tries === 1 ? { json: { json: {} } } : { json: { json: { city: "London" } } }));
  await app.open({
    section: "flows",
    collections: baseCollections(),
    flows: [cityFlow({ retryTimes: 2, keepPath: "$.json.city", keepName: "name" })],
    more: { "flow-open": "city-flow" },
  });
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();
  expect(api.calls).toEqual(["POST /local/post?country=UK", "POST /local/post?country=UK", "GET /local/get?name=London"]);
  await app.root.getByRole("button", { name: "Open report" }).click();
  await app.root.locator("table.flow-report-steps tbody tr").nth(1).click();
  await expect(app.root.getByText("Passed on try 2 of 3.")).toBeVisible();
  await expect(app.root.getByText("Kept json.city as {{name}}: London")).toBeVisible();
});

test("a kept secret is masked in the saved run and report while the next step sends the real value", async ({ app, api }) => {
  const secret = "sk-live-kept-secret-4242";
  api.on("POST /local/post", { json: { json: { city: secret } } });
  api.on("GET /local/get", { json: { ok: true } });
  const envs: Environment[] = [
    {
      id: "local",
      name: "Local",
      color: "none",
      isProduction: false,
      vars: [
        { id: "v1", key: "baseUrl", value: `${API}/local`, enabled: true },
        { id: "v2", key: "apiSecret", value: secret, enabled: true, secret: true },
      ],
    },
  ];
  await app.open({
    section: "flows",
    collections: baseCollections(),
    environments: envs,
    environment: "local",
    flows: [cityFlow()],
    more: { "flow-open": "city-flow" },
  });
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();
  expect(api.calls[1]).toBe(`GET /local/get?name=${secret}`);
  expect(await everyStoredByte(app.page)).not.toContain(secret);
  await app.root.getByRole("button", { name: "Open report" }).click();
  await app.root.locator("table.flow-report-steps tbody tr").nth(1).click();
  await expect(app.root.locator(".flow-report-detail")).toContainText("Kept json.city as {{name}}: ••••••");
  await expect(app.root.locator(".flow-report-detail")).not.toContainText(secret);
});

test("adds, edits and removes keeps and takes by keyboard with screen reader names, picks from the last answer, and explains when no answer is saved", async ({ app, api }) => {
  api.on("POST /local/post", { json: { json: { city: "London", region: "South" } } });
  api.on("GET /local/get", { json: { ok: true } });
  const emptyFlow: Flow = {
    id: "edit-flow",
    name: "Edit values",
    description: "",
    nodes: [
      { id: "start", type: "start", position: { x: 80, y: 160 } },
      { id: "step1", type: "run-request", position: { x: 340, y: 160 }, requestId: "post-city", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
      { id: "step2", type: "run-request", position: { x: 640, y: 160 }, requestId: "get-city", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
    ],
    edges: [
      { id: "e1", source: "start", sourceHandle: "next", target: "step1" },
      { id: "e2", source: "step1", sourceHandle: "passed", target: "step2" },
    ],
  };

  await app.open({ section: "flows", collections: baseCollections(), flows: [emptyFlow], more: { "flow-open": "edit-flow" } });
  await openStepSettings(app, "Post city");
  const panel = app.root.getByRole("complementary", { name: "Step settings" });

  // No saved answer: reason is shown and a path can be typed by keyboard.
  await expect(panel.getByText(/No saved answer for this step yet/)).toBeVisible();
  const addKeepBtn = panel.getByRole("button", { name: "Add kept value" });
  await addKeepBtn.focus();
  await app.page.keyboard.press("Enter");
  const keepPath = panel.getByRole("textbox", { name: "Path for kept value 1" });
  await expect(keepPath).toBeFocused();
  await app.page.keyboard.type("$.json.city");
  await app.page.keyboard.press("Tab");
  // Next in tab order is the remove button, then Variable name.
  const keepName = panel.getByRole("textbox", { name: "Variable name for kept value 1" });
  await keepName.focus();
  await app.page.keyboard.type("city");

  // Add, edit and remove a step value by keyboard.
  const addTakeBtn = panel.getByRole("button", { name: "Add step value" });
  await addTakeBtn.focus();
  await app.page.keyboard.press("Enter");
  const takeName = panel.getByRole("combobox", { name: "Variable name for step value 1" });
  await expect(takeName).toBeFocused();
  await app.page.keyboard.type("country");
  const takeVal = panel.getByRole("combobox", { name: "Value for country" });
  await takeVal.focus();
  await app.page.keyboard.type("UK");

  // Remove the kept value by keyboard and verify focus returns cleanly to Add kept value.
  const removeKeepBtn = panel.getByRole("button", { name: "Remove kept value city" });
  await removeKeepBtn.focus();
  await app.page.keyboard.press("Enter");
  await expect(panel.getByRole("textbox", { name: "Path for kept value 1" })).toHaveCount(0);
  await expect(addKeepBtn).toBeFocused();

  // Run once so a saved answer exists, then choose a value from the shared ValuePicker.
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();
  await openStepSettings(app, "Post city");
  const chooseBtn = panel.getByRole("button", { name: "Choose from answer" });
  await chooseBtn.click();
  const listbox = panel.getByRole("listbox", { name: "Answer" });
  await expect(listbox).toBeVisible();
  await listbox.getByText('"London"').click();
  await panel.getByRole("button", { name: "Keep as a variable" }).click();
  await expect(panel.getByRole("textbox", { name: "Path for kept value 1" })).toHaveValue("$.json.city");
  await expect(panel.getByRole("textbox", { name: "Variable name for kept value 1" })).toHaveValue("city");
});

test("long paths and names stay readable without horizontal overflow at 900x600", async ({ app }) => {
  await app.page.setViewportSize({ width: 900, height: 600 });
  const longPath = "$.data.organizations[0].regionalOffices[0].addresses[0].primaryPostalCodeValue";
  const longName = "primaryRegionalOfficePostalCodeIdentifierValueForNextStep";
  const flow: Flow = {
    id: "long-flow",
    name: "Long values",
    description: "",
    nodes: [
      { id: "start", type: "start", position: { x: 80, y: 160 } },
      {
        id: "step1",
        type: "run-request",
        position: { x: 340, y: 160 },
        requestId: "post-city",
        retry: { times: 0, delayMs: 0 },
        httpErrorsFail: true,
        keeps: [{ id: "k1", path: longPath, name: longName }],
        takes: [{ name: longName, value: `{{${longName}}}` }],
      },
    ],
    edges: [{ id: "e1", source: "start", sourceHandle: "next", target: "step1" }],
  };
  await app.open({ section: "flows", collections: baseCollections(), flows: [flow], more: { "flow-open": "long-flow" } });
  await openStepSettings(app, "Post city");
  const panel = app.root.getByRole("complementary", { name: "Step settings" });
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const removeBtn = panel.getByRole("button", { name: `Remove kept value ${longName}` });
  await expect(removeBtn).toBeInViewport();
});

for (const theme of ["dark", "light"] as const) {
  for (const [width, height] of [[1280, 820], [900, 600]] as const) {
    test(`pictures, ${theme}, ${width}x${height}`, async ({ app, api }) => {
      const suffix = `${theme}-${width}`;
      await app.page.setViewportSize({ width, height });

      // 1. No saved answer (fresh flow, typed path, reason shown)
      await app.open({
        section: "flows",
        theme,
        collections: baseCollections(),
        flows: [cityFlow()],
        more: { "flow-open": "city-flow" },
      });
      await openStepSettings(app, "Post city");
      const reason = app.root.locator(".flow-value-reason");
      if ((await reason.count()) > 0) await reason.scrollIntoViewIfNeeded();
      await app.shot(`no-answer-${suffix}`);

      // 2. Run once (pass) -> settings with keeps and takes, then choosing a value
      api.on("POST /local/post", { json: { json: { city: "London", country: "UK", region: "Greater London" } } });
      api.on("GET /local/get", { json: { args: { name: "London" } } });
      await app.root.getByRole("button", { name: "Run", exact: true }).click();
      await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();
      await openStepSettings(app, "Post city");
      const keepHeading = app.root.locator("fieldset.flow-fieldset legend", { hasText: "Keep" });
      if ((await keepHeading.count()) > 0) await keepHeading.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await app.shot(`settings-${suffix}`);

      // 3. Choosing a value in the shared ValuePicker
      const chooseBtn = app.root.getByRole("button", { name: "Choose from answer" });
      if ((await chooseBtn.count()) > 0) {
        await chooseBtn.click();
        const listbox = app.root.getByRole("listbox", { name: "Answer" });
        await expect(listbox).toBeVisible();
        await listbox.getByText('"Greater London"').click();
        await app.root.getByRole("button", { name: "Keep as a variable" }).scrollIntoViewIfNeeded();
        await waitAnimations(app);
      }
      await app.shot(`picking-${suffix}`);

      // 4. Report for a pass
      await app.root.getByRole("button", { name: "Close settings" }).click();
      await waitAnimations(app);
      await app.root.getByRole("button", { name: "Open report" }).click();
      await expect(app.root.locator("table.flow-report-steps")).toBeVisible();
      await app.root.locator("table.flow-report-steps tbody tr").nth(1).click();
      await waitAnimations(app);
      await app.shot(`report-pass-${suffix}`);

      // 5. Report for a missing value
      api.on("POST /local/post", { json: { json: { country: "UK" } } });
      await app.root.getByRole("button", { name: "Back to flow" }).click();
      await app.root.getByRole("button", { name: "Run", exact: true }).click();
      await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();
      await app.root.getByRole("button", { name: "Open report" }).click();
      await expect(app.root.locator("table.flow-report-steps")).toBeVisible();
      await app.root.locator("table.flow-report-steps tbody tr").nth(1).click();
      await waitAnimations(app);
      await app.shot(`report-missing-${suffix}`);
    });
  }
}
