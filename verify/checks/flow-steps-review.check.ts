// Faults found in the review of the Steps screen: each test failed on f31ff886.
import type { Collection } from "../../src/lib/collections";
import type { Environment } from "../../src/lib/environments";
import type { Flow, FlowNode, FlowOutput } from "../../src/lib/flows/types";
import { API, expect, request, saved, test, type App } from "../check";
import { everyStoredByte } from "../runs";

const at = { x: 0, y: 0 };
const run = (id: string, requestId: string, extra: object = {}): FlowNode => ({ id, type: "run-request", position: at, requestId, retry: { times: 0, delayMs: 0 }, httpErrorsFail: true, ...extra });
const flowOf = (nodes: FlowNode[], wires: [string, FlowOutput, string][], id = "flow", name = "Made up flow"): Flow => ({
  id,
  name,
  description: "",
  nodes: [{ id: "start", type: "start", position: at } satisfies FlowNode, ...nodes].map((n, i) => ({ ...n, position: { x: 80 + i * 260, y: 160 } })),
  edges: wires.map(([source, sourceHandle, target], i) => ({ id: `e${i}`, source, sourceHandle, target })),
});

const collections: Collection[] = [
  {
    id: "made-up",
    name: "Made up",
    items: [
      saved(request("login", "{{baseUrl}}/login", { name: "Log in", method: "POST" })),
      saved(request("me", "{{baseUrl}}/me", { name: "Who am I", auth: { type: "bearer", token: "{{token}}" } })),
      saved(request("city", "{{baseUrl}}/city?name={{name}}", { name: "City" })),
      saved(request("scripted", "{{baseUrl}}/scripted?id={{made}}", { name: "Scripted", preScript: 'rr.vars.set("made", "7");' })),
      saved(request("plain", "{{baseUrl}}/plain", { name: "Plain" })),
    ],
  },
];

const open = (app: App, flows: Flow[], environments?: Environment[]) => app.open({ section: "flows", collections, flows, environments, more: { "flow-open": flows[0].id, "flow-views": {} } });
const step = (app: App, n: number) => app.root.locator(`[data-step-number="${n}"]`);
const head = (app: App) => app.root.locator(".flow-head");
const runAll = async (app: App) => {
  await head(app).getByRole("button", { name: /^Run/ }).click();
  await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();
};
const sendStep = async (app: App, n: number) => {
  await step(app, n).click({ position: { x: 4, y: 4 } });
  const panel = app.root.getByRole("complementary", { name: "Step details" });
  await panel.getByRole("button", { name: "Send just this step" }).click();
  return panel;
};

test("Send just this step sends the token kept from a login, and never the mask of a saved run", async ({ app, api }) => {
  const token = "tok-made-up-123456789";
  const sent: (string | undefined)[] = [];
  app.page.on("request", (r) => r.url().endsWith("/me") && r.method() === "GET" && sent.push(r.headers().authorization));
  api.on("POST /local/login", { json: { token } });
  api.on("GET /local/me", { json: { ok: true } });
  await open(app, [flowOf([run("login", "login", { keeps: [{ id: "k", path: "$.token", name: "token" }] }), run("me", "me")], [["start", "next", "login"], ["login", "passed", "me"]])]);
  await runAll(app);
  await expect(step(app, 1)).toContainText("in the last run");
  await sendStep(app, 2);
  await expect.poll(() => sent).toEqual([`Bearer ${token}`, `Bearer ${token}`]);
  await expect(app.root.getByRole("complementary", { name: "Step details" })).toContainText("just sent");
  expect(await everyStoredByte(app.page)).not.toContain(token);

  await app.start();
  await expect(step(app, 1)).toContainText("in the last run");
  const panel = await sendStep(app, 2);
  await expect(panel).toContainText("{{token}} was hidden when the run was saved. Run the flow again first.");
  expect(api.calls).toHaveLength(3);
});

test("a value that was masked in the saved run never goes into a URL", async ({ app, api }) => {
  const secret = "sk-live-made-up-4242";
  const row = (id: string, key: string, value: string, extra = {}) => ({ id, key, value, enabled: true, ...extra });
  api.on("POST /local/login", { json: { token: secret } });
  api.on("GET /local/city", { json: { ok: true } });
  await open(
    app,
    [flowOf([run("login", "login", { keeps: [{ id: "k", path: "$.token", name: "name" }] }), run("city", "city")], [["start", "next", "login"], ["login", "passed", "city"]])],
    [{ id: "local", name: "Local", color: "none", isProduction: false, vars: [row("a", "baseUrl", `${API}/local`), row("b", "apiSecret", secret, { secret: true })] }],
  );
  await runAll(app);
  await sendStep(app, 2);
  await expect.poll(() => api.calls.slice(1)).toEqual([`GET /local/city?name=${secret}`, `GET /local/city?name=${secret}`]);
});

const loop = (data: object): FlowNode => ({ id: "loop", type: "loop", position: at, data: { name: "cities.csv", text: "name\nLondon\nBristol", ...data } });
const inLoop = (data: object = {}) => flowOf([loop(data), run("city", "city")], [["start", "next", "loop"], ["loop", "row", "city"], ["city", "passed", "loop"]]);

test("Send just this step works inside a loop, with the row the step last ran with", async ({ app, api }) => {
  api.on("GET /local/city", { json: { ok: true } });
  await open(app, [inLoop()]);
  await runAll(app);
  await sendStep(app, 2);
  await expect.poll(() => api.calls).toEqual(["GET /local/city?name=London", "GET /local/city?name=Bristol", "GET /local/city?name=Bristol"]);
});

test("Send just this step leaves a value to the script that sets it before the send", async ({ app, api }) => {
  api.on("GET /local/scripted", { json: { ok: true } });
  await open(app, [flowOf([run("scripted", "scripted")], [["start", "next", "scripted"]])]);
  await sendStep(app, 1);
  await expect.poll(() => api.calls).toEqual(["GET /local/scripted?id=7"]);
});

const editor = (app: App) => app.root.locator(".step-inline-editor");
const stored = async (app: App) => (await app.stored<Flow[]>("flows"))[0];
const csv = (name: string, text: string) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text) });

test("a new CSV runs all its rows, not the rows chosen in the old one", async ({ app, api }) => {
  api.on("GET /local/city", { json: { ok: true } });
  await open(app, [inLoop({ rows: [[1, 1]] })]);
  await step(app, 1).getByRole("button", { name: "cities.csv" }).click();
  await editor(app).locator("input[type=file]").setInputFiles(csv("new.csv", "name\nLeeds\nYork\nBath"));
  await expect(step(app, 1)).toContainText("new.csv");
  await runAll(app);
  expect(api.calls).toEqual(["GET /local/city?name=Leeds", "GET /local/city?name=York", "GET /local/city?name=Bath"]);
});

/** Every file takes a while to read, as from a network drive. */
const slowFiles = (app: App) =>
  app.page.evaluate(() => {
    const read = File.prototype.text;
    File.prototype.text = async function () {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      document.documentElement.dataset.read = "true";
      return read.call(this);
    };
  });

test("a CSV that is read late keeps what was edited meanwhile", async ({ app }) => {
  await open(app, [inLoop()]);
  await slowFiles(app);
  await step(app, 1).getByRole("button", { name: "cities.csv" }).click();
  await editor(app).locator("input[type=file]").setInputFiles(csv("new.csv", "name\nLeeds"));
  const box = app.root.getByRole("combobox", { name: "What happens next?" });
  await box.fill("wait 4 s");
  await box.press("Enter");
  await expect.poll(async () => (await stored(app)).nodes.length).toBe(4);
  await expect(step(app, 1)).toContainText("new.csv");
  expect((await stored(app)).nodes.map((n) => n.type)).toEqual(["start", "loop", "run-request", "wait"]);
});

test("a CSV that is read while the flow runs waits for the person", async ({ app, api }) => {
  api.on("GET /local/city", { json: { ok: true }, delayMs: 1500 });
  await open(app, [inLoop()]);
  await slowFiles(app);
  const before = await stored(app);
  await step(app, 1).getByRole("button", { name: "cities.csv" }).click();
  await editor(app).locator("input[type=file]").setInputFiles(csv("new.csv", "name\nLeeds"));
  await head(app).getByRole("button", { name: /^Run/ }).click();
  await expect(app.page.locator("html")).toHaveAttribute("data-read", "true");
  await expect(app.root.getByRole("button", { name: "Stop" })).toBeVisible();
  await app.root.getByRole("button", { name: "Stop" }).click();
  await expect(editor(app)).toContainText("The flow was running when the file was read.");
  expect(await stored(app)).toEqual(before);
  await editor(app).getByRole("button", { name: "Done" }).click();
  await expect(step(app, 1)).toContainText("new.csv");
});

test("a cleared schedule time keeps the saved time and says what is missing", async ({ app }) => {
  const timer: FlowNode = { id: "timer", type: "schedule", position: at, schedule: { kind: "daily", time: "22:30" }, enabled: true, environmentId: "local" };
  await open(app, [flowOf([timer, run("plain", "plain")], [["start", "next", "plain"], ["timer", "next", "plain"]])]);
  await app.root.locator(".step-trigger-row").nth(1).getByRole("button").first().click();
  await editor(app).locator("input[type=time]").fill("");
  await expect(editor(app)).toContainText("Enter a time.");
  expect((await stored(app)).nodes[1]).toMatchObject({ schedule: { kind: "daily", time: "22:30" } });
});

const waits = (...ms: number[]) =>
  flowOf(
    ms.map((m, i): FlowNode => ({ id: `w${i}`, type: "wait", position: at, ms: m })),
    ms.map((_, i) => [i ? `w${i - 1}` : "start", "next", `w${i}`]),
  );
const waitsOf = async (app: App) => (await stored(app)).nodes.flatMap((n) => (n.type === "wait" ? [n.ms] : []));
const wrapIf = async (app: App, n: number) => {
  await app.root.getByRole("button", { name: `Step ${n} actions`, exact: true }).click();
  await app.root.getByRole("menuitem", { name: "Wrap in If" }).click();
};
const add = async (app: App, text: string) => {
  const box = app.root.getByRole("combobox", { name: "What happens next?" });
  await box.fill(text);
  await box.press("Enter");
};

test("Undo changes nothing in Steps while the flow runs: button, keys and notice", async ({ app }) => {
  await open(app, [waits(3000, 2000, 1000)]);
  await step(app, 3).focus();
  await app.page.keyboard.press("Delete");
  await expect.poll(() => waitsOf(app)).toEqual([3000, 2000]);
  await head(app).getByRole("button", { name: /^Run/ }).click();
  await expect(step(app, 1)).toContainText("Running");
  await expect(head(app).getByRole("button", { name: "Undo" })).toBeDisabled();
  await step(app, 1).focus();
  await app.page.keyboard.press("Control+z");
  await expect(head(app)).toContainText("The flow is running.");
  await app.page.locator(".toast").getByRole("button", { name: "Undo" }).click();
  expect(await waitsOf(app)).toEqual([3000, 2000]);
});

test("Undo in the notice of a delete takes back that delete or nothing", async ({ app }) => {
  await open(app, [waits(1000, 2000, 3000)]);
  const undo = app.page.locator(".toast").last().getByRole("button", { name: "Undo" });
  await step(app, 2).focus();
  await app.page.keyboard.press("Delete");
  await undo.click();
  await expect.poll(() => waitsOf(app)).toEqual([1000, 2000, 3000]);

  await step(app, 2).focus();
  await app.page.keyboard.press("Delete");
  await add(app, "wait 9 s");
  await expect.poll(async () => (await waitsOf(app)).length).toBe(3);
  await undo.click();
  await expect(head(app)).toContainText("The flow has changed since. Use Undo at the top.");
  expect((await waitsOf(app)).sort()).toEqual([1000, 3000, 9000]);
});

test("a held Backspace deletes one step, and a wrap from the menu says so with Undo", async ({ app }) => {
  await open(app, [waits(1000, 2000, 3000)]);
  await step(app, 1).focus();
  for (let i = 0; i < 4; i++) await app.page.keyboard.down("Backspace");
  await app.page.keyboard.up("Backspace");
  await expect.poll(() => waitsOf(app)).toEqual([2000, 3000]);
  await expect(step(app, 1)).toBeFocused();
  await wrapIf(app, 1);
  const notice = app.page.locator(".toast").filter({ hasText: "Wrapped the step in an If." });
  await notice.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await stored(app)).nodes.map((n) => n.type)).toEqual(["start", "wait", "wait"]);
});

test("each field typed in is one Undo step, and Enter without a change is none", async ({ app }) => {
  await open(app, [flowOf([{ id: "v", type: "set-var", position: at, name: "a", value: "b" }], [["start", "next", "v"]])]);
  const undo = head(app).getByRole("button", { name: "Undo" });
  const now = async () => (await stored(app)).nodes.flatMap((n) => (n.type === "set-var" ? [`${n.name}=${n.value}`] : []))[0];
  await step(app, 1).getByRole("button", { name: "a", exact: true }).click();
  await app.page.keyboard.press("Enter");
  await expect(editor(app)).toHaveCount(0);
  await expect(undo).toBeDisabled();

  await step(app, 1).getByRole("button", { name: "a", exact: true }).click();
  await app.root.getByRole("textbox", { name: "Variable name" }).fill("city");
  await app.root.getByRole("textbox", { name: "Value" }).fill("Leeds");
  await app.page.waitForTimeout(1100);
  await app.page.keyboard.press("Enter");
  const seen = [await now()];
  while (await undo.isEnabled()) {
    await undo.click();
    seen.push(await now());
  }
  expect(seen).toEqual(["city=Leeds", "city=b", "a=b"]);
});

test("a wait on its way to 30 s is never saved as 3 or 30 ms", async ({ app }) => {
  await open(app, [waits(1000)]);
  await step(app, 1).getByRole("button", { name: "1 s" }).click();
  const box = app.root.getByRole("textbox", { name: /Duration/ });
  await box.fill("");
  const seen: number[][] = [];
  for (const key of ["3", "0", "Space", "s"]) {
    await box.press(key);
    seen.push(await waitsOf(app));
  }
  expect(seen).toEqual([[1000], [1000], [1000], [30_000]]);
});

test("text typed in one flow does not show in another", async ({ app }) => {
  await open(app, [waits(1000), { ...waits(2000), id: "other", name: "Other flow" }]);
  const box = app.root.getByRole("combobox", { name: "What happens next?" });
  await step(app, 1).getByRole("button", { name: "1 s" }).click();
  await app.page.keyboard.press("Escape");
  await box.fill("typed in the first flow");
  await app.openItem("Other flow");
  await expect(app.root.getByRole("textbox", { name: "Flow name" })).toHaveValue("Other flow");
  await expect(box).toHaveValue("");
  await app.openItem("Made up flow");
  await expect(box).toHaveValue("typed in the first flow");
});

test("a handled failure that ends the flow says so, one that goes on does not", async ({ app }) => {
  const make = (goesOn: boolean) =>
    flowOf(
      [run("login", "login"), run("plain", "plain"), { id: "w", type: "wait", position: at, ms: 1000 }],
      [["start", "next", "login"], ["login", "passed", "w"], ["login", "failed", "plain"], ...(goesOn ? ([["plain", "passed", "w"]] as [string, FlowOutput, string][]) : [])],
    );
  const failed = app.root.getByRole("region", { name: "If step 1 failed" });
  await open(app, [make(false)]);
  await expect(failed).toContainText("End this path");
  await open(app, [make(true)]);
  await expect(failed).toContainText("Plain");
  await expect(failed).not.toContainText("End this path");
});

test("the value of a secret typed into a step is masked in the list and in its names", async ({ app }) => {
  const secret = "sk-live-made-up-4242";
  const row = (id: string, key: string, value: string, extra = {}) => ({ id, key, value, enabled: true, ...extra });
  const checks = [{ id: "q", enabled: true, source: "json", property: "a", op: "eq", expected: secret }];
  await open(
    app,
    [flowOf([{ id: "v", type: "set-var", position: at, name: "x", value: secret }, run("city", "city", { takes: [{ name: "name", value: secret }], assertions: checks })], [["start", "next", "v"], ["v", "next", "city"]])],
    [{ id: "local", name: "Local", color: "none", isProduction: false, vars: [row("a", "baseUrl", `${API}/local`), row("b", "apiSecret", secret, { secret: true })] }],
  );
  await expect(step(app, 2)).toContainText("••••••");
  expect(await app.root.locator(".steps-view").evaluate((el) => el.outerHTML)).not.toContain(secret);
});

test("a click on a warning brings its step into view", async ({ app }) => {
  const long = waits(...Array.from({ length: 60 }, () => 1000));
  long.nodes[46] = { ...run("w45", "plain", { assertions: [{ id: "x", enabled: true, source: "json", property: "", op: "eq", expected: "1" }] }), position: long.nodes[46].position };
  long.edges[46].sourceHandle = "passed";
  await open(app, [long]);
  await expect(step(app, 46)).not.toBeInViewport();
  await app.root.locator(".flow-problem").first().click();
  await expect(step(app, 46)).toBeInViewport();
  await expect(step(app, 46)).toBeFocused();
});

test("a long CSV is counted instead of put in a box that hangs", async ({ app }) => {
  const text = `name\n${Array.from({ length: 20_000 }, (_, i) => `Person ${i}`).join("\n")}`;
  await open(app, [inLoop({ name: "big.csv", text })]);
  await step(app, 1).getByRole("button", { name: "big.csv" }).click();
  const box = editor(app).getByRole("textbox", { name: "CSV data" });
  await expect(box).toHaveValue("20,000 rows. Too long to edit here, load a file instead.");
  await expect(box).toBeFocused();
  await editor(app).locator("input[type=file]").setInputFiles(csv("small.csv", "name\nLeeds"));
  await expect(box).toHaveValue("name\nLeeds");
  expect((await stored(app)).nodes[1]).toMatchObject({ data: { name: "small.csv", text: "name\nLeeds" } });
});
