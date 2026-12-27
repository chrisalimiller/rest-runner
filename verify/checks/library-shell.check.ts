// The window with its two pages: every kind of item in one sidebar and one strip of tabs.
import type { Collection } from "../../src/lib/collections";
import type { Flow } from "../../src/lib/flows/types";
import type { TestSuite } from "../../src/lib/testing/types";
import type { Tool } from "../../src/lib/tools/types";
import { assertion, expect, request, saved, suite, test, testCase, type Api, type App, type Seed } from "../check";

const flow: Flow = {
  id: "greet",
  name: "Greet people",
  description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    { id: "list", type: "run-request", position: { x: 340, y: 160 }, requestId: "list-people", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
  ],
  edges: [{ id: "e1", source: "start", sourceHandle: "next", target: "list" }],
};
const tool: Tool = {
  id: "person",
  name: "Find a person",
  description: "",
  inputs: [{ name: "id", label: "Person ID", kind: "text", default: "7" }],
  calls: [{ id: "c1", name: "Person", requestId: "get-person", mappings: { id: { input: "id" } }, write: false }],
  blocks: [{ id: "b1", type: "fields", title: "Person", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, callId: "c1" }],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
};
const checks = suite("smoke", "People checks", [
  testCase("ada", "Ada is found", "{{baseUrl}}/people/1", [assertion("a1", "status", "", "eq", "200")]),
  testCase("bob", "Bob is found", "{{baseUrl}}/people/2", [assertion("a2", "status", "", "eq", "200")]),
]);
const orders: Collection = { id: "orders", name: "Orders", items: [saved(request("list-orders", "{{baseUrl}}/orders", { name: "List orders" }))] };
const people: Collection = {
  id: "people",
  name: "People",
  items: [
    saved(request("list-people", "{{baseUrl}}/people", { name: "List people" })),
    saved(request("get-person", "{{baseUrl}}/people/{{id}}", { name: "Get person" })),
    saved(request("add-person", "{{baseUrl}}/people", { name: "Add person", method: "POST", bodyMode: "json", body: '{"name":"Ada"}' })),
  ],
};
const seed: Seed = { collections: [people, orders], suites: [checks], flows: [flow], tools: [tool], more: { expanded: ["people", "orders"] } };

const replies = (api: Api, delayMs = 0) => {
  api.on("GET /local/people", { json: [{ name: "Ada" }], delayMs });
  api.on("GET /local/orders", { json: [], delayMs });
  for (const id of ["1", "7"]) api.on(`GET /local/people/${id}`, { json: { name: "Ada" }, delayMs });
};
const row = (app: App, name: string | RegExp) => app.sidebar.getByRole("treeitem", { name, exact: true });
const openRow = (app: App, name: string | RegExp) => row(app, name).locator(".tree-main").first().dblclick();
const tabs = (app: App) => app.root.getByRole("tablist", { name: "Open tabs" }).getByRole("tab");
const onScreen = (app: App) => app.root.getByRole("tablist", { name: "Open tabs" }).getByRole("tab", { selected: true });

/** The home of every item: each one is in one project that exists. */
async function homes(app: App): Promise<Record<string, string>> {
  const projects = await app.stored<{ id: string; name: string }[]>("projects");
  const lists = await Promise.all(["collections", "test-suites", "flows", "tools"].map((key) => app.stored<{ id: string; name: string; projectId?: string }[]>(key)));
  return Object.fromEntries(
    lists.flat().map((item) => {
      const home = projects.filter((p) => p.id === item.projectId);
      expect(home, `${item.name} is in one project`).toHaveLength(1);
      return [item.name, home[0].name];
    }),
  );
}
const savedRuns = (app: App) =>
  app.page.evaluate(async () => {
    const result = <T>(req: IDBRequest<T>) => new Promise<T>((res, rej) => ((req.onsuccess = () => res(req.result)), (req.onerror = () => rej(req.error))));
    const db = await result(indexedDB.open("rest-runner-runs"));
    const runs = (await result(db.transaction("runs").objectStore("runs").getAll())) as { summary: { subject: { kind: string; name: string }; state: { at: string } } }[];
    db.close();
    return runs.map((r) => `${r.summary.subject.kind} ${r.summary.subject.name} ${r.summary.state.at}`).sort();
  });

test("runs of all four kinds go on while tabs, pages and projects change", async ({ app, api }) => {
  replies(api, 1500);
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open(seed);

  await openRow(app, "List people");
  await app.root.getByRole("button", { name: "Send", exact: true }).click();
  await openRow(app, /^People checks/);
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await openRow(app, /^Greet people/);
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await openRow(app, /^Find a person/);
  await app.root.getByRole("button", { name: "Look up" }).click();
  await expect(tabs(app)).toHaveCount(4);
  await expect(app.page.getByRole("contentinfo")).toContainText("3 running");
  await expect(row(app, /^People checks, suite, running/)).toBeVisible();

  await tabs(app).filter({ hasText: "List people" }).click();
  await tabs(app).filter({ hasText: "Greet people" }).click();
  await app.goTo("Runs");
  await app.goTo("Library");
  await row(app, "Orders").locator(".tree-row").first().click({ button: "right" });
  await app.page.getByRole("menuitem", { name: "Split into a project" }).click();
  await expect(row(app, "Orders, project")).toBeVisible();

  await expect(app.page.getByRole("contentinfo")).toContainText("Nothing running", { timeout: 15_000 });
  await expect(row(app, "Greet people, flow, passed")).toBeVisible();
  await expect(row(app, "People checks, suite, 1 failed")).toBeVisible();
  await expect.poll(() => savedRuns(app)).toEqual(["flow Greet people ended", "lookup Find a person ended", "send List people ended", "suite People checks ended"]);
  await tabs(app).filter({ hasText: "List people" }).click();
  await expect(app.root.locator(".response-col")).toContainText("Ada");
  await tabs(app).filter({ hasText: "Find a person" }).click();
  await expect(app.root.locator(".tool-board")).toContainText("Ada");
  await app.shot("four-kinds");

  await expect(app.page.getByRole("button", { name: "Runs, 1 failed" })).toBeVisible();
  expect(await homes(app)).toEqual({ People: "My project", Orders: "Orders", "People checks": "My project", "Greet people": "My project", "Find a person": "My project" });
  const before = await tabs(app).allTextContents();
  await app.start();
  expect(await tabs(app).allTextContents()).toEqual(before);
  await expect(onScreen(app)).toContainText("Find a person");
  await expect(app.root.locator(".tools-layout")).toBeVisible();
  await expect(row(app, "Orders, project")).toBeVisible();
  expect(await savedRuns(app)).toHaveLength(4);
  await app.goTo("Runs");
  await expect(app.page.getByRole("button", { name: "Runs", exact: true })).toHaveAttribute("aria-current", "page");
});

test("every kind in quick open opens the right thing", async ({ app, api }) => {
  replies(api);
  await app.open({ ...seed, collections: [{ ...people, items: [{ ...people.items[0], examples: [{ id: "ex", name: "Nobody listed", request: request("ex-r", "{{baseUrl}}/none", { name: "Nobody listed" }) }] } as Collection["items"][number], ...people.items.slice(1)] }] });
  await openRow(app, /^People checks/);
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect(row(app, "People checks, suite, 1 failed")).toBeVisible();
  await openRow(app, "Get person");
  await app.root.getByRole("button", { name: "Send", exact: true }).click();
  await expect(app.root.locator(".response-col")).toContainText("404");

  const pick = async (query: string, group: string, name: string | RegExp) => {
    await app.page.keyboard.press("Control+k");
    await app.page.getByRole("combobox", { name: "Search" }).fill(query);
    await app.page.getByRole("group", { name: group, exact: true }).getByRole("option", { name }).first().click();
    await expect(app.page.getByRole("dialog")).toHaveCount(0);
  };
  await app.goTo("Runs");
  await pick("list people", "Requests", /List people/);
  await expect(onScreen(app)).toContainText("List people");
  await pick("nobody", "Examples", /Nobody listed/);
  await expect(onScreen(app)).toContainText("Nobody listed");
  await pick("people checks", "Suites", /People checks/);
  await expect(app.root.getByRole("textbox", { name: "Suite name" })).toHaveValue("People checks");
  await pick("bob", "Test cases", /Bob is found/);
  await expect(app.root.locator(".case-card.open")).toContainText("people/2");
  await pick("greet", "Flows", /Greet people/);
  await expect(app.root.getByRole("textbox", { name: "Flow name" })).toHaveValue("Greet people");
  await pick("find a", "Tools", /Find a person/);
  await expect(app.root.locator(".tools-layout")).toContainText("Find a person");
  await pick("get person", "History", /Get person/);
  await expect(onScreen(app)).toContainText("Get person");
  await expect(app.root.locator(".response-col")).toContainText("404");
  await pick("people checks", "Runs", /People checks/);
  await expect(app.page.getByRole("button", { name: "Runs", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(app.root).toContainText("Bob is found");
  await pick(">new flow", "Commands", /New flow/);
  await expect(app.root.getByRole("textbox", { name: "Flow name" })).toHaveValue("New flow");
});

test("the tabs of the version with four sections are open again", async ({ app }) => {
  await app.open({ ...seed, section: "flows", more: { ...seed.more, "test-open-suite": "smoke", "tool-open": "person", "tools-mode": "build", tabs: { v: 1, activeId: "t1", tabs: [{ id: "t1", def: request("list-people", "{{baseUrl}}/people?draft=1", { name: "List people" }), pinned: true, preview: false }] } } });
  await expect(tabs(app)).toHaveCount(4);
  await expect(onScreen(app)).toContainText("Greet people");
  await tabs(app).filter({ hasText: "Find a person" }).click();
  await expect(app.root.getByRole("button", { name: "Save and finish" })).toBeVisible();
  await tabs(app).first().click();
  await expect(app.root.locator("#request-panel")).toContainText("draft");
  await expect.poll(() => app.stored("flow-open")).toBeNull();
  expect(await app.stored("section")).toBeNull();
  await app.start();
  await expect(tabs(app)).toHaveCount(4);
});

test("by keyboard alone, with the focus always somewhere visible", async ({ app }) => {
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open(seed);
  const { keyboard } = app.page;
  /** What has the focus, and that it is on screen. */
  const focused = async () => {
    await app.page.waitForTimeout(50);
    return app.page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const box = el.getBoundingClientRect();
      if (el === document.body || box.width === 0 || box.bottom < 0 || box.top > innerHeight) return `lost (${el.tagName})`;
      return el.getAttribute("aria-label") || el.textContent!.trim();
    });
  };
  await app.sidebar.getByRole("textbox", { name: "Filter the library" }).focus();
  await keyboard.type("gree");
  await expect(app.sidebar.getByRole("treeitem")).toHaveCount(2);
  await keyboard.press("ArrowDown");
  expect(await focused()).toBe("My project, project");
  await keyboard.press("End");
  expect(await focused()).toBe("Greet people, flow");
  await keyboard.press("Enter");
  await expect(app.root.getByRole("textbox", { name: "Flow name" })).toHaveValue("Greet people");
  expect(await focused()).toBe("Greet people, flow");
  await app.sidebar.getByRole("textbox", { name: "Filter the library" }).focus();
  await keyboard.press("Escape");
  await keyboard.press("ArrowDown");
  await keyboard.press("ArrowDown");
  expect(await focused()).toBe("People");
  await keyboard.press("ArrowLeft");
  await expect(row(app, "People")).toHaveAttribute("aria-expanded", "false");
  await keyboard.press("ArrowRight");
  await keyboard.press("ArrowRight");
  expect(await focused()).toBe("List people");
  await keyboard.press("Shift+F10");
  await expect(app.page.getByRole("menu")).toBeVisible();
  await keyboard.press("Escape");
  expect(await focused()).toBe("List people");
  await keyboard.press("Shift+F10");
  await keyboard.press("Enter");
  await expect(app.root.locator("#request-panel")).toBeVisible();
  await expect(tabs(app)).toHaveCount(2);

  await onScreen(app).focus();
  await keyboard.press("ArrowLeft");
  await keyboard.press("Enter");
  expect(await focused()).not.toContain("lost");
  await keyboard.press("Control+2");
  await expect(app.root.locator(".runs-mode")).toBeVisible();
  expect(await focused()).not.toContain("lost");
  await keyboard.press("Control+1");
  await expect(app.root.locator(".library-mode")).toBeVisible();
  expect(await focused()).not.toContain("lost");
  await keyboard.press("Control+3");
  await expect(app.root.locator(".library-mode")).toBeVisible();

  // Deleting an item from its row leaves the focus on the row beside it.
  await row(app, /^Greet people/).focus();
  await keyboard.press("Shift+F10");
  await app.page.getByRole("menuitem", { name: "Delete" }).focus();
  await keyboard.press("Enter");
  await expect(row(app, /^Greet people/)).toHaveCount(0);
  expect(await focused()).toBe("Find a person, tool");
  await keyboard.press("Control+b");
  await expect(app.sidebar).toBeHidden();
  expect(await focused()).not.toContain("lost");
});

test("at 900x600 the keyboard goes into the sidebar over the editor, and back when it closes", async ({ app }) => {
  const { keyboard } = app.page;
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open(seed);
  await app.showSidebar();
  await openRow(app, "List people");
  await expect(app.sidebar).toHaveCount(0);
  const url = app.root.locator(".url-input").first();
  const inside = () => app.page.evaluate(() => !!document.activeElement?.closest(".library-sidebar"));
  const main = app.root.locator(".library-main");

  // By key.
  await url.click();
  await keyboard.press("Control+b");
  await expect(row(app, "List people")).toBeFocused();
  await expect(main).toHaveAttribute("inert", "");
  // Tab never reaches what is covered.
  for (let i = 0; i < 30; i++) {
    await keyboard.press("Tab");
    expect(await main.evaluate((el) => el.contains(document.activeElement)), `Tab ${i + 1}`).toBe(false);
  }
  await row(app, "List people").focus();
  await keyboard.press("Escape");
  await expect(app.sidebar).toHaveCount(0);
  await expect(main).not.toHaveAttribute("inert", "");
  await expect(url).toBeFocused();
  // The key that opened it closes it, too.
  await keyboard.press("Control+b");
  // Also while it is still fading out from the last time.
  await expect.poll(inside).toBe(true);
  await keyboard.press("Control+b");
  await expect(app.sidebar).toHaveCount(0);
  await expect(url).toBeFocused();

  // By button.
  const button = app.page.getByRole("button", { name: "Library sidebar" });
  await button.focus();
  await keyboard.press("Enter");
  await expect(row(app, "List people")).toBeFocused();
  await keyboard.press("Escape");
  await expect(app.sidebar).toHaveCount(0);
  await expect(button).toBeFocused();

  // An item opened from it: the editor is there for the keyboard again.
  await keyboard.press("Control+b");
  await row(app, "Add person").focus();
  await keyboard.press("Enter");
  await expect(app.sidebar).toHaveCount(0);
  await expect(main).not.toHaveAttribute("inert", "");
  expect(await app.page.evaluate(() => document.activeElement !== document.body)).toBe(true);
});

test("a double click on a row at 900x600 does nothing in the editor under it", async ({ app, api }) => {
  replies(api);
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open(seed);
  // Counts what of a second click arrives anywhere but in the sidebar.
  await app.page.evaluate(() => {
    const w = window as unknown as { __second: string[] };
    w.__second = [];
    for (const type of ["mousedown", "mouseup", "click", "dblclick"]) document.addEventListener(type, (e) => (e as MouseEvent).detail > 1 && !(e.target as Element).closest(".library-sidebar") && w.__second.push(`${type} ${(e.target as Element).className}`));
  });
  const stray = () => app.page.evaluate(() => ({ events: (window as unknown as { __second: string[] }).__second, selected: getSelection()!.toString() }));
  for (const name of ["Get person", "Add person", /^People checks/, /^Greet people/, /^Find a person/]) {
    await app.showSidebar();
    await openRow(app, name);
    await expect(app.sidebar).toHaveCount(0);
    expect(await stray(), String(name)).toEqual({ events: [], selected: "" });
    // The double click still means what it says: the tab stays.
    await expect(app.root.locator(".rtab-name.preview")).toHaveCount(0);
  }
  await expect(tabs(app)).toHaveCount(5);
  expect(api.calls).toEqual([]);
  // The same beside the sidebar, which only closes it.
  await app.showSidebar();
  await app.page.mouse.dblclick(500, 350);
  await expect(app.sidebar).toHaveCount(0);
  expect(await stray()).toEqual({ events: [], selected: "" });
  // The next click is an ordinary one, and so is a double click of its own.
  await app.root.getByText("Build", { exact: true }).click();
  await expect(app.root.locator(".library-main .seg .on, .library-main [aria-checked=true], .library-main [aria-pressed=true]").filter({ hasText: "Build" })).toBeVisible();
  await app.root.getByText("Build", { exact: true }).dblclick();
  expect((await stray()).events.length).toBeGreaterThan(0);
});

test("the items of a project stand beside its collections, not in the last one", async ({ app }) => {
  await app.open(seed);
  const left = (name: string | RegExp, part: string) => row(app, name).locator(`> .tree-row ${part}`).evaluate((el) => Math.round(el.getBoundingClientRect().left));
  const collection = await left("Orders", ".tree-label");
  for (const name of [/^People checks/, /^Greet people/, /^Find a person/]) expect(Math.abs((await left(name, ".tree-label")) - collection), String(name)).toBeLessThanOrEqual(1);
  expect(await left("List orders", ".tree-label")).toBeGreaterThan(collection + 20);
  // With one collection its level is left out, and every name starts in one column, as in the mockup.
  await app.open({ ...seed, collections: [people] });
  expect(await left(/^People checks/, ".tree-label")).toBe(await left("List people", ".tree-label"));
});

const many = (n: number): Seed => ({
  ...seed,
  suites: Array.from({ length: n }, (_, i): TestSuite => ({ ...checks, id: `s${i}`, name: `Suite ${i + 1}` })),
  more: { ...seed.more, tabs: { v: 2, activeId: "suite:s0", tabs: Array.from({ length: n }, (_, i) => ({ id: `suite:s${i}`, kind: "suite", itemId: `s${i}`, pinned: false, preview: false })) } },
});
for (const theme of ["light", "dark"] as const)
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }])
    test(`pictures, ${theme} at ${size.width}`, async ({ app, api }) => {
      const shot = (name: string) => app.shot(`${name}-${theme}-${size.width}`);
      const settle = async () => {
        await app.page.mouse.move(0, 0);
        await app.page.waitForTimeout(900);
      };
      replies(api);
      await app.page.setViewportSize(size);
      const wide = size.width > 1099;
      const show = async (name: string | RegExp) => {
        if (!wide) await app.page.keyboard.press("Control+b");
        await openRow(app, name);
      };
      await app.open({ ...seed, theme });
      await show("List people");
      await app.root.getByRole("button", { name: "Send", exact: true }).click();
      await settle();
      await shot("request");
      await show(/^People checks/);
      await app.root.getByRole("button", { name: "Run suite" }).click();
      await settle();
      await shot("suite");
      await show(/^Greet people/);
      await app.root.getByRole("button", { name: "Run", exact: true }).click();
      await settle();
      await shot("flow");
      await show(/^Find a person/);
      await app.root.getByRole("button", { name: "Look up" }).click();
      await settle();
      await shot("tool");
      if (!wide) await app.page.keyboard.press("Control+b");
      await row(app, "Orders").locator(".tree-row").first().click({ button: "right" });
      await app.page.getByRole("menuitem", { name: "Split into a project" }).click();
      await settle();
      await shot("projects");
      await app.sidebar.getByRole("textbox", { name: "Filter the library" }).fill("list");
      await settle();
      await shot("filter");
      await app.open({ ...many(14), theme });
      await settle();
      await shot("many-tabs");
      await app.open({ theme, collections: [] });
      if (!wide) await app.page.keyboard.press("Control+b");
      await settle();
      await shot("empty");
    });
