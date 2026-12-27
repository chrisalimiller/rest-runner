import type { Page } from "@playwright/test";
import type { Flow } from "../../src/lib/flows/types";
import type { TestSuite } from "../../src/lib/testing/types";
import type { Tool } from "../../src/lib/tools/types";
import { assertion, expect, suite, test, testCase, type App, type Seed } from "../check";

const smoke = suite("smoke", "Smoke", [testCase("ada", "Ada is found", "{{baseUrl}}/people/1", [assertion("a1", "status", "", "eq", "200")])]);
const other = suite("other", "Second suite", [testCase("all", "Everyone is listed", "{{baseUrl}}/people", [assertion("a2", "status", "", "eq", "200")])]);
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
const tool = (id: string, name: string): Tool => ({
  id,
  name,
  description: "",
  inputs: [{ name: "id", label: "Person ID", kind: "text", default: "7" }],
  calls: [{ id: "c1", name: "Person", requestId: "get-person", mappings: { id: { input: "id" } }, write: false }],
  blocks: [{ id: "b1", type: "fields", title: "Person", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, callId: "c1" }],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
});
const seed = (section: Seed["section"], more: Record<string, unknown> = {}): Seed => ({
  section,
  suites: [smoke, other],
  flows: [flow],
  tools: [tool("person", "Find a person"), tool("second", "Second tool")],
  more: { "test-open-suite": "smoke", "flow-open": "greet", "tool-open": "person", expanded: ["people"], ...more },
});

const file = (name: string, content: object) => ({ name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(content)) });

/** Fills the browser's storage, so the next larger save is refused. */
const fillStorage = (page: Page) =>
  page.evaluate(() => {
    let filler = "";
    for (let n = 4_000_000; n > 0; n = Math.floor(n / 2))
      for (;;) {
        try {
          localStorage.setItem("filler", filler + "x".repeat(n));
          filler += "x".repeat(n);
        } catch {
          break;
        }
      }
  });

const openSettings = async (app: App) => {
  await app.root.getByRole("button", { name: "Settings", exact: true }).click();
  return app.page.getByRole("dialog").locator("input[type=text]").first();
};

for (const section of ["requests", "testing", "flows", "tools"] as const)
  test(`${section} looks as it did`, async ({ app }) => {
    await app.page.setViewportSize({ width: 1280, height: 820 });
    await app.open(seed(section));
    if (section === "requests") await app.root.getByRole("treeitem", { name: /List people/ }).click();
    await app.page.mouse.move(0, 0);
    await app.page.waitForTimeout(900);
    await app.shot(section);
  });

/** Counts how often React renders the components that put `selectors` on the page, through the hook React gives its developer tools. It works in production builds. */
async function countRenders(page: Page, selectors: string[]) {
  await page.addInitScript((selectors) => {
    interface Fiber {
      stateNode: unknown;
      flags: number;
      type: unknown;
      return: Fiber | null;
      child: Fiber | null;
      sibling: Fiber | null;
    }
    const PERFORMED_WORK = 1;
    const last: (Fiber | null)[] = [];
    const counts = selectors.map(() => 0);
    const find = (fiber: Fiber | null, el: Element): Fiber | null => {
      for (let f = fiber; f; f = f.sibling) {
        if (f.stateNode === el) return f;
        const inside = f.stateNode instanceof Element && !f.stateNode.contains(el) ? null : find(f.child, el);
        if (inside) return inside;
      }
      return null;
    };
    Object.assign(window, {
      __renders: counts,
      __REACT_DEVTOOLS_GLOBAL_HOOK__: {
        supportsFiber: true,
        inject: () => 1,
        checkDCE() {},
        onCommitFiberUnmount() {},
        onPostCommitFiberRoot() {},
        onCommitFiberRoot(_id: number, root: { current: Fiber }) {
          selectors.forEach((selector, i) => {
            const el = document.querySelector(selector);
            if (!el) return;
            // The component that puts it on the page.
            let owner = find(root.current, el)?.return ?? null;
            while (owner && (typeof owner.type === "string" || owner.type === null)) owner = owner.return;
            // One that was skipped is the same object as before, or a copy without this flag.
            if (owner && owner !== last[i] && owner.flags & PERFORMED_WORK) counts[i]++;
            last[i] = owner;
          });
        },
      },
    });
  }, selectors);
  return async (act: () => Promise<void>) => {
    await page.waitForTimeout(500);
    await page.evaluate(() => (window as unknown as { __renders: number[] }).__renders.fill(0));
    await act();
    await page.waitForTimeout(300);
    return page.evaluate(() => [...(window as unknown as { __renders: number[] }).__renders]);
  };
}

test("typing in an editor renders neither the other page nor the bars, and the sidebar only for a name it lists", async ({ app }) => {
  const [RUNS, TOP, STATUS, SIDEBAR, FIELD] = [0, 1, 2, 3, 4];
  const during = await countRenders(app.page, [".runs-layout", ".topbar", ".status-bar", ".library-sidebar", "[data-typed]"]);
  const fields = {
    requests: async () => app.root.getByRole("textbox", { name: "URL" }),
    testing: async () => app.root.getByRole("textbox", { name: "Suite name" }),
    flows: async () => app.root.getByRole("textbox", { name: "Flow name" }),
    tools: () => openSettings(app),
  };
  for (const section of ["requests", "testing", "flows", "tools"] as const) {
    await app.open(seed(section, { "tools-mode": "build" }));
    await app.goTo("Runs");
    await app.goTo("Library");
    const field = await fields[section]();
    await field.evaluate((el) => (el.dataset.typed = ""));
    await field.focus();
    const renders = await during(() => app.page.keyboard.type("abcde"));
    await expect(field).toHaveValue(/abcde/);
    expect(renders[FIELD], `${section} itself`).toBeGreaterThanOrEqual(5);
    expect([renders[RUNS], renders[TOP]], `the rest while typing in ${section}`).toEqual([0, 0]);
    // The status bar names the certificate of the address, once the typing rests.
    expect(renders[STATUS], `the status bar while typing in ${section}`).toBeLessThanOrEqual(section === "requests" ? 1 : 0);
    const listed = section === "testing" || section === "flows";
    if (listed) expect(renders[SIDEBAR], `the sidebar follows the name in ${section}`).toBeGreaterThanOrEqual(1);
    else expect(renders[SIDEBAR], `the sidebar while typing in ${section}`).toBe(0);
  }
});

test("a change in one section is there when another is opened", async ({ app }) => {
  await app.open(seed("flows"));
  await app.section("Requests");
  await app.root.getByRole("treeitem", { name: /List people/ }).hover();
  await app.root.getByRole("button", { name: "Actions for List people" }).click();
  await app.page.getByRole("menuitem", { name: "Rename" }).click();
  const name = app.root.getByRole("textbox", { name: "New name" });
  await name.fill("Everyone");
  await name.press("Enter");
  await app.section("Flows");
  await expect(app.root.locator(".react-flow__node").filter({ hasText: "Everyone" })).toBeVisible();
  // Schedule… in Testing makes a flow, and Flows opens it.
  await app.section("Testing");
  await app.root.getByRole("button", { name: "Suite actions" }).click();
  await app.page.getByRole("menuitem", { name: "Schedule…" }).click();
  await expect(app.root.getByRole("textbox", { name: "Flow name" })).toHaveValue("Smoke schedule");
  expect((await app.stored<Flow[]>("flows")).map((f) => f.name)).toEqual(["Greet people", "Smoke schedule"]);
});

test("a refused save keeps the change on screen, says so, and is stored with the next one that fits", async ({ app }) => {
  await app.open(seed("testing"));
  await fillStorage(app.page);
  const name = app.root.getByRole("textbox", { name: "Suite name" });
  await name.fill("A much longer name for this suite");
  await expect(app.page.getByText("Could not save suites: local storage is full.")).toBeVisible();
  await expect(name).toHaveValue("A much longer name for this suite");
  await app.section("Requests");
  await app.section("Testing");
  await expect(name).toHaveValue("A much longer name for this suite");
  expect((await app.stored<TestSuite[]>("test-suites"))[0].name).toBe("Smoke");
  await app.page.evaluate(() => localStorage.removeItem("filler"));
  await app.root.getByRole("textbox", { name: "Suite description" }).fill("Runs every night");
  expect((await app.stored<TestSuite[]>("test-suites"))[0]).toMatchObject({ name: "A much longer name for this suite", description: "Runs every night" });
});

test("Undo of a delete keeps a change made after it", async ({ app }) => {
  await app.open(seed("testing"));
  await app.root.getByRole("button", { name: "Suite actions" }).click();
  await app.page.getByRole("menuitem", { name: "Delete suite" }).click();
  await app.root.getByRole("button", { name: /^Second suite/ }).click();
  await app.root.getByRole("textbox", { name: "Suite name" }).fill("Second suite, edited");
  await app.page.locator(".toast").filter({ hasText: "Deleted the suite" }).getByRole("button", { name: "Undo" }).click();
  await expect(app.root.getByRole("textbox", { name: "Suite name" })).toHaveValue("Smoke");
  expect((await app.stored<TestSuite[]>("test-suites")).map((s) => s.name)).toEqual(["Smoke", "Second suite, edited"]);
});

test("an import keeps unsaved edits, except in a tool it replaces, after a question", async ({ app }) => {
  await app.open(seed("tools", { "tools-mode": "build" }));
  await (await openSettings(app)).fill("Edited, not saved");
  await app.page.keyboard.press("Escape");
  const title = app.root.locator(".tool-title h2");
  await expect(title).toHaveText("Edited, not saved");

  const bringIn = async (tools: Tool[], answer?: string, unsaved?: string) => {
    await app.command("Import…");
    const dialog = app.page.getByRole("dialog", { name: "Import" });
    await dialog.locator("input[type=file]").setInputFiles(file("workspace.json", { app: "rest-runner", kind: "workspace", version: 4, collections: [], environments: [], suites: [], flows: [], tools }));
    await dialog.getByRole("button", { name: "Review" }).click();
    if (answer) await dialog.getByText(answer, { exact: true }).click();
    await dialog.getByRole("button", { name: /^Import \d/ }).click();
    if (unsaved) await app.page.getByRole("dialog", { name: "Unsaved changes" }).getByRole("button", { name: unsaved }).click();
    await expect(dialog.getByRole("heading", { name: "Import finished" })).toBeVisible();
    await dialog.getByRole("button", { name: "Done" }).click();
  };
  await bringIn([tool("third", "Third tool")]);
  await expect(title).toHaveText("Edited, not saved");
  await expect(app.root.getByText("Third tool").first()).toBeVisible();
  await bringIn([{ ...tool("second", "Second tool"), description: "From the file" }], "Replace");
  await expect(title).toHaveText("Edited, not saved");
  await bringIn([{ ...tool("person", "Find a person"), description: "From the file" }], "Replace", "Discard");
  await expect(title).toHaveText("Find a person");
  expect((await app.stored<Tool[]>("tools")).map((t) => [t.name, t.description])).toEqual([["Find a person", "From the file"], ["Second tool", "From the file"], ["Third tool", ""]]);
});
