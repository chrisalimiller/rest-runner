// Second look at the Steps screen: Escape, forms that add, handled failures and what a step used.
import type { Collection } from "../../src/lib/collections";
import type { Environment } from "../../src/lib/environments";
import type { Flow, FlowNode, FlowOutput } from "../../src/lib/flows/types";
import { API, expect, request, saved, test, type App } from "../check";

const at = { x: 0, y: 0 };
const run = (id: string, requestId: string, extra: object = {}): FlowNode => ({ id, type: "run-request", position: at, requestId, retry: { times: 0, delayMs: 0 }, httpErrorsFail: true, ...extra });
const wait = (id: string, ms: number): FlowNode => ({ id, type: "wait", position: at, ms });
type Wire = [string, FlowOutput, string];
const flowOf = (nodes: FlowNode[], wires: Wire[]): Flow => ({
  id: "flow",
  name: "Made up flow",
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
      saved(request("city", "{{baseUrl}}/city?name={{name}}", { name: "City" })),
      saved(request("scripted", "{{baseUrl}}/scripted?id={{made}}", { name: "Scripted", preScript: 'rr.vars.set("made", "7");' })),
      ...["a", "b", "c", "d", "e"].map((id) => saved(request(id, `{{baseUrl}}/${id}`, { name: `Call ${id}` }))),
    ],
  },
];
const open = (app: App, flow: Flow, environments?: Environment[]) => app.open({ section: "flows", collections, flows: [flow], environments, more: { "flow-open": flow.id, "flow-views": {} } });
const step = (app: App, n: number) => app.root.locator(`[data-step-number="${n}"]`);
const head = (app: App) => app.root.locator(".flow-head");
const history = (app: App, name: "Undo" | "Redo") => head(app).getByRole("button", { name, exact: true });
const editor = (app: App) => app.root.locator(".step-inline-editor");
const panel = (app: App) => app.root.getByRole("complementary", { name: "Step details" });
const stored = async (app: App) => (await app.stored<Flow[]>("flows"))[0];
const waitsOf = async (app: App) => (await stored(app)).nodes.flatMap((n) => (n.type === "wait" ? [n.ms] : []));
const select = (app: App, n: number) => step(app, n).click({ position: { x: 4, y: 4 } });
const runAll = async (app: App) => {
  await head(app).getByRole("button", { name: /^Run/ }).click();
  await expect(head(app)).toContainText(/(Passed|Failed).* now/);
};
const twoWaits = (first = 1000) => flowOf([wait("a", first), wait("b", 2000)], [["start", "next", "a"], ["a", "next", "b"]]);
const loopFlow = () =>
  flowOf(
    [{ id: "loop", type: "loop", position: at, data: { name: "cities.csv", text: "name\nLondon\nBristol", rows: [[1, 1]] } }, run("city", "city")],
    [["start", "next", "loop"], ["loop", "row", "city"], ["city", "passed", "loop"]],
  );
const csv = (name: string, text: string) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text) });

const typeWait = async (app: App, chip: string, text: string) => {
  await step(app, 1).getByRole("button", { name: chip }).click();
  await editor(app).getByRole("textbox").fill(text);
};
const addWait = async (app: App) => {
  const box = app.root.getByRole("combobox", { name: "What happens next?" });
  await box.fill("wait 4 s");
  await box.press("Enter");
  await expect.poll(async () => (await waitsOf(app)).length).toBeGreaterThan(0);
  await expect.poll(async () => (await waitsOf(app)).at(-1)).toBe(4000);
};
const escape = (app: App) => editor(app).getByRole("textbox").first().press("Escape");

test("Undo closes the open editor, and Redo still works", async ({ app }) => {
  await open(app, twoWaits());
  await typeWait(app, "1 s", "9 s");
  await history(app, "Undo").click();
  await expect(editor(app)).toHaveCount(0);
  await expect.poll(() => waitsOf(app)).toEqual([1000, 2000]);
  await history(app, "Redo").click();
  await expect.poll(() => waitsOf(app)).toEqual([9000, 2000]);
});

test("Escape keeps what the settings changed in the same step after the typing", async ({ app }) => {
  await open(app, twoWaits());
  await typeWait(app, "1 s", "9 s");
  await editor(app).getByRole("textbox").fill("9 what");
  await panel(app).getByRole("button", { name: "All step settings" }).last().click();
  const field = app.root.getByRole("spinbutton", { name: "Wait" });
  await field.fill("7000");
  await expect.poll(() => waitsOf(app)).toEqual([7000, 2000]);
  await escape(app);
  await expect(editor(app)).toHaveCount(0);
  expect(await waitsOf(app)).toEqual([7000, 2000]);
});

test("an editor whose text is saved closes when the settings change its step", async ({ app }) => {
  await open(app, twoWaits());
  await typeWait(app, "1 s", "5000 ms");
  await expect.poll(() => waitsOf(app)).toEqual([5000, 2000]);
  await panel(app).getByRole("button", { name: "All step settings" }).last().click();
  await app.root.getByRole("spinbutton", { name: "Wait" }).fill("7000");
  await expect.poll(() => waitsOf(app)).toEqual([7000, 2000]);
  await expect(editor(app)).toHaveCount(0);
});

test("Escape brings the chosen rows of a CSV back, also after another edit", async ({ app }) => {
  await open(app, loopFlow());
  await step(app, 1).getByRole("button", { name: "cities.csv" }).click();
  await editor(app).locator("input[type=file]").setInputFiles(csv("new.csv", "name\nLeeds"));
  await expect(step(app, 1)).toContainText("new.csv");
  await addWait(app);
  await escape(app);
  await expect(editor(app)).toHaveCount(0);
  const flow = await stored(app);
  expect(flow.nodes[1]).toMatchObject({ data: { name: "cities.csv", text: "name\nLondon\nBristol", rows: [[1, 1]] } });
  expect(await waitsOf(app)).toEqual([4000]);
});

test("a CSV that arrives after Escape is not used", async ({ app }) => {
  await open(app, loopFlow());
  await app.page.evaluate(() => {
    const read = File.prototype.text;
    File.prototype.text = async function () {
      await new Promise((resolve) => setTimeout(resolve, 800));
      const text = await read.call(this);
      setTimeout(() => (document.documentElement.dataset.read = "true"), 100);
      return text;
    };
  });
  const before = await stored(app);
  await step(app, 1).getByRole("button", { name: "cities.csv" }).click();
  await editor(app).locator("input[type=file]").setInputFiles(csv("new.csv", "name\nLeeds"));
  await escape(app);
  await expect(editor(app)).toHaveCount(0);
  await expect(app.page.locator("html")).toHaveAttribute("data-read", "true");
  expect(await stored(app)).toEqual(before);
});

test("a second click on the value being edited does not move the point Escape goes back to", async ({ app }) => {
  await open(app, twoWaits());
  await typeWait(app, "1 s", "9 s");
  await step(app, 1).getByRole("button", { name: "9 s" }).click();
  await escape(app);
  await expect.poll(() => waitsOf(app)).toEqual([1000, 2000]);
});

test("Escape after a tab change, with another edit in between, takes back only its own", async ({ app }) => {
  await open(app, twoWaits());
  await typeWait(app, "1 s", "9 s");
  await addWait(app);
  await head(app).getByRole("radio", { name: "Map" }).click();
  await head(app).getByRole("radio", { name: "Steps" }).click();
  // The switch takes the focus a frame later.
  await expect(head(app).getByRole("radio", { name: "Steps" })).toBeFocused();
  await escape(app);
  await expect.poll(() => waitsOf(app)).toEqual([1000, 2000, 4000]);
  await history(app, "Undo").click();
  await history(app, "Undo").click();
  await expect.poll(() => waitsOf(app)).toEqual([9000, 2000]);
});

test("Escape after a run that started during the edit", async ({ app }) => {
  await open(app, twoWaits(300));
  await typeWait(app, "300 ms", "200 ms");
  await head(app).getByRole("button", { name: /^Run/ }).click();
  await expect(editor(app)).toHaveCount(0);
  await expect(head(app)).toContainText(/Passed .*ago|Passed now/);
  await escape(app);
  await expect.poll(() => waitsOf(app)).toEqual([300, 2000]);
  await expect(history(app, "Undo")).toBeDisabled();
});

test("storage full: Escape still puts the step back", async ({ app }) => {
  await open(app, twoWaits());
  await app.page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (value.includes('"ms":9000')) throw new DOMException("full", "QuotaExceededError");
      return write.call(this, key, value);
    };
  });
  await typeWait(app, "1 s", "9 s");
  await escape(app);
  await expect(step(app, 1).getByRole("button", { name: "1 s" })).toBeVisible();
  expect(await waitsOf(app)).toEqual([1000, 2000]);
});

test("Escape puts back both fields and the Redo of before", async ({ app }) => {
  await open(app, flowOf([{ id: "v", type: "set-var", position: at, name: "a", value: "b" }, wait("w", 1000)], [["start", "next", "v"], ["v", "next", "w"]]));
  const wrote = async () => (await stored(app)).nodes.flatMap((n) => (n.type === "set-var" ? [`${n.name}=${n.value}`] : []))[0];
  await step(app, 2).focus();
  await app.page.keyboard.press("Delete");
  await expect.poll(() => waitsOf(app)).toEqual([]);
  await history(app, "Undo").click();
  await step(app, 1).getByRole("button", { name: "a", exact: true }).click();
  await app.root.getByRole("textbox", { name: "Variable name" }).fill("city");
  await app.root.getByRole("textbox", { name: "Value" }).fill("Leeds");
  await expect.poll(wrote).toBe("city=Leeds");
  await escape(app);
  await expect.poll(wrote).toBe("a=b");
  await expect(history(app, "Undo")).toBeDisabled();
  await history(app, "Redo").click();
  await expect.poll(() => waitsOf(app)).toEqual([]);
});

const twoCalls = () => flowOf([run("a", "a"), run("b", "b")], [["start", "next", "a"], ["a", "passed", "b"]]);
const keeps = async (app: App) => (await stored(app)).nodes.flatMap((n) => (n.type === "run-request" ? (n.keeps ?? []).map((k) => `${n.id}:${k.name}`) : []));
const keepForm = async (app: App) => {
  await select(app, 1);
  await step(app, 1).getByRole("button", { name: "+ Keep" }).click();
};

test("a complete new Keep is added once by a click elsewhere, and is one Undo step", async ({ app }) => {
  await open(app, twoCalls());
  await keepForm(app);
  const boxes = editor(app).getByRole("textbox");
  await boxes.nth(0).fill("$.city");
  await boxes.nth(1).fill("name");
  await step(app, 2).getByRole("button", { name: /Call b/ }).dblclick();
  await expect.poll(() => keeps(app)).toEqual(["a:name"]);
  await editor(app).getByRole("combobox").press("Escape");
  expect(await keeps(app)).toEqual(["a:name"]);
  await history(app, "Undo").click();
  await expect.poll(() => keeps(app)).toEqual([]);
  await expect(history(app, "Undo")).toBeDisabled();
});

test("a new Keep that is left with Escape or is half typed is not added", async ({ app }) => {
  await open(app, twoCalls());
  await keepForm(app);
  await editor(app).getByRole("textbox").nth(0).fill("$.city");
  await editor(app).getByRole("textbox").nth(1).fill("name");
  await editor(app).getByRole("textbox").nth(1).press("Escape");
  await step(app, 2).getByRole("button", { name: /Call b/ }).click();
  await editor(app).getByRole("combobox").press("Escape");
  expect(await keeps(app)).toEqual([]);
  await keepForm(app);
  await editor(app).getByRole("textbox").nth(0).fill("$.city");
  await step(app, 2).getByRole("button", { name: /Call b/ }).click();
  expect(await keeps(app)).toEqual([]);
});

const goOn = "Go on to the next step instead";
const failing: { name: string; flow: Flow; wire: Wire; calls: string[] }[] = [
  {
    name: "in the side of an If that itself goes on",
    flow: flowOf(
      [{ id: "if", type: "if", position: at, condition: { source: "variable", property: "baseUrl", op: "exists", expected: "" } }, run("a", "a"), run("b", "b"), run("c", "c")],
      [["start", "next", "if"], ["if", "true", "a"], ["if", "false", "c"], ["a", "passed", "c"], ["a", "failed", "b"]],
    ),
    wire: ["b", "passed", "c"],
    calls: ["GET /local/a", "GET /local/b", "GET /local/c"],
  },
  {
    name: "in a branch of a Parallel, to its Join",
    flow: flowOf(
      [{ id: "p", type: "parallel", position: at } as FlowNode, run("a", "a"), run("b", "b"), run("c", "c"), { id: "j", type: "join", position: at } as FlowNode, run("d", "d")],
      [["start", "next", "p"], ["p", "branches", "a"], ["p", "branches", "c"], ["a", "passed", "j"], ["a", "failed", "b"], ["c", "passed", "j"], ["j", "passed", "d"]],
    ),
    wire: ["b", "passed", "j"],
    calls: ["GET /local/a", "GET /local/b", "GET /local/c", "GET /local/d"],
  },
  {
    name: "behind a Join that failed",
    flow: flowOf(
      [{ id: "p", type: "parallel", position: at } as FlowNode, run("a", "a"), run("c", "c"), { id: "j", type: "join", position: at } as FlowNode, run("b", "b"), run("d", "d")],
      [["start", "next", "p"], ["p", "branches", "a"], ["p", "branches", "c"], ["a", "passed", "j"], ["c", "passed", "j"], ["j", "passed", "d"], ["j", "failed", "b"]],
    ),
    wire: ["b", "passed", "d"],
    calls: ["GET /local/a", "GET /local/b", "GET /local/c", "GET /local/d"],
  },
];
for (const { name, flow, wire, calls } of failing)
  test(`going on after a handled failure ${name}`, async ({ app, api }) => {
    api.on("GET /local/a", { status: 500, json: {} });
    for (const id of ["b", "c", "d"]) api.on(`GET /local/${id}`, { json: { ok: true } });
    await open(app, flow);
    const before = await stored(app);
    await app.root.getByRole("button", { name: goOn }).click();
    const wires = async () => (await stored(app)).edges.map((e) => [e.source, e.sourceHandle, e.target].join(" "));
    await expect.poll(wires).toEqual([...before.edges.map((e) => [e.source, e.sourceHandle, e.target].join(" ")), wire.join(" ")]);
    await runAll(app);
    expect([...api.calls].sort()).toEqual(calls);
    expect(api.calls.at(-1)).toBe(calls.at(-1));
    expect(api.calls.indexOf("GET /local/a")).toBeLessThan(api.calls.indexOf("GET /local/b"));
    await app.root.getByRole("button", { name: "End the path here instead" }).click();
    await expect.poll(async () => (await stored(app)).edges).toEqual(before.edges);
  });

const inputs = async (app: App, n: number) => {
  await select(app, n);
  return (await panel(app).getByRole("region", { name: "What went in" }).getByRole("listitem").allInnerTexts()).map((t) => t.replace(/\s+/g, " "));
};
const base = `{{baseUrl}} ${API}/local from environment`;
const sendOne = async (app: App, n: number) => {
  await select(app, n);
  await panel(app).getByRole("button", { name: "Send just this step" }).click();
  await expect(panel(app)).toContainText("just sent");
  return inputs(app, n);
};

test("a value from the request's own script is named as such, in a run and in a single send", async ({ app, api }) => {
  api.on("GET /local/scripted", { json: { ok: true } });
  await open(app, flowOf([run("sc", "scripted")], [["start", "next", "sc"]]));
  await runAll(app);
  expect(await inputs(app, 1)).toEqual([base, "{{made}} 7 set by its script"]);
  expect(await sendOne(app, 1)).toEqual([base, "{{made}} 7 set by its script"]);
  expect(api.calls).toEqual(["GET /local/scripted?id=7", "GET /local/scripted?id=7"]);
});

test("a value set on a step, with a retry: what the run and a single send say is what was sent", async ({ app, api }) => {
  api.on("POST /local/login", { json: { token: "Leeds" } });
  api.on("GET /local/city", { status: 500, json: {} });
  const login = run("login", "login", { keeps: [{ id: "k", path: "$.token", name: "town" }] });
  const city = run("city", "city", { takes: [{ name: "name", value: "x{{town}}" }], retry: { times: 1, delayMs: 10 } });
  await open(app, flowOf([login, city], [["start", "next", "login"], ["login", "passed", "city"]]));
  await runAll(app);
  expect(await inputs(app, 2)).toEqual(["{{name}} xLeeds set on this step", base]);
  expect(await sendOne(app, 2)).toEqual(["{{name}} xLeeds from step 1", base]);
  expect(api.calls.slice(1)).toEqual(Array(3).fill("GET /local/city?name=xLeeds"));
});

test("a value set on a step keeps its source when the run hid another of that name", async ({ app, api }) => {
  const secret = "sk-live-made-up-4242";
  const row = (id: string, key: string, value: string, extra = {}) => ({ id, key, value, enabled: true, ...extra });
  api.on("POST /local/login", { json: { token: secret } });
  api.on("GET /local/city", { json: { ok: true } });
  await open(
    app,
    flowOf([run("login", "login", { keeps: [{ id: "k", path: "$.token", name: "name" }] }), run("city", "city", { takes: [{ name: "name", value: "plain" }] })], [["start", "next", "login"], ["login", "passed", "city"]]),
    [{ id: "local", name: "Local", color: "none", isProduction: false, vars: [row("a", "baseUrl", `${API}/local`), row("b", "apiSecret", secret, { secret: true })] }],
  );
  await runAll(app);
  await app.start();
  await expect(step(app, 1)).toContainText("in the last run");
  expect(await sendOne(app, 2)).toEqual(["{{name}} plain set on this step", base]);
  expect(api.calls.at(-1)).toBe("GET /local/city?name=plain");
});

test("a step in a loop names the row it ran with", async ({ app, api }) => {
  api.on("GET /local/city", { json: { ok: true } });
  await open(app, loopFlow());
  await runAll(app);
  expect(await inputs(app, 2)).toContain("{{name}} Bristol from the row or environment");
  expect(await sendOne(app, 2)).toContain("{{name}} Bristol from the CSV row");
  expect(api.calls).toEqual(["GET /local/city?name=Bristol", "GET /local/city?name=Bristol"]);
});
