import type { Flow } from "../../src/lib/flows/types";
import type { Tool } from "../../src/lib/tools/types";
import { expect, request, saved, suite, test, testCase, type App } from "../check";
import { addRows, at, count, csvFile, openAnswer, sendRows } from "../sheet";

const held = request("held", "{{baseUrl}}/held", { name: "Hold the queue" });
const reading = request("reading", "{{baseUrl}}/reading", { name: "Read stock" });
const stock = suite("stock", "Stock checks", [
  { ...testCase("wait", "Hold the queue", held.url, []), sourceRequestId: held.id, request: held },
  { ...testCase("read", "Read stock", reading.url, []), sourceRequestId: reading.id, request: reading },
]);
const stockFlow: Flow = {
  id: "stock-flow",
  name: "Stock flow",
  description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 0, y: 80 } },
    { id: "step-read", type: "run-request", position: { x: 240, y: 80 }, requestId: reading.id, retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
  ],
  edges: [{ id: "e1", source: "start", sourceHandle: "next", target: "step-read" }],
};
const stockTool: Tool = {
  id: "stock-tool",
  name: "Stock lookup",
  description: "",
  inputs: [],
  calls: [{ id: "c1", name: "Read stock", requestId: reading.id, mappings: {}, write: false }],
  blocks: [{ id: "b1", type: "fields", title: "Stock", callId: "c1", fields: [{ path: "$.stock", label: "Stock", format: "number" }], row: 0 }],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
};
const seed = {
  collections: [{ id: "warehouse", name: "Warehouse", items: [saved(held), saved(reading)] }],
  suites: [stock],
};
const fullSeed = {
  ...seed,
  flows: [stockFlow],
  tools: [stockTool],
};

async function deleteReading(app: App) {
  await app.showSidebar();
  await app.sidebar.getByRole("treeitem", { name: /Read stock/ }).press("Shift+F10");
  await app.page.getByRole("menuitem", { name: "Delete", exact: true }).press("Enter");
}

test("Runs keeps the suite that started, while Library saves and deletes the linked request", async ({ app, api }) => {
  api.on("GET /local/held", { json: { ready: true }, delayMs: 2500 });
  api.on("GET /local/reading", { json: { stock: 8 } });
  await app.open(seed);
  await app.openItem("Stock checks");
  await app.root.getByRole("button", { name: "Run suite" }).press("Enter");
  await expect.poll(() => api.calls).toEqual(["GET /local/held"]);
  await app.goTo("Runs");
  await expect(app.root.locator(".runs-row").filter({ hasText: "Stock checks" }).getByRole("button", { name: /Stop/ })).toBeVisible();
  await app.openItem("Read stock");
  const url = app.root.getByRole("textbox", { name: "URL" });
  await url.fill("{{baseUrl}}/reading?revision=2");
  await url.press("Control+s");
  await deleteReading(app);
  await app.goTo("Runs");
  await expect.poll(() => api.calls).toEqual(["GET /local/held", "GET /local/reading"]);
  await expect(app.root.locator(".runs-row").filter({ hasText: "Stock checks" }).getByRole("button", { name: /Stop/ })).toHaveCount(0);
  const deleteNotice = app.page.locator(".toast").filter({ hasText: /Deleted.*Read stock/ });
  await deleteNotice.getByRole("button", { name: "Undo" }).press("Enter");
  await app.openItem("Read stock");
  await expect(url).toHaveValue("{{baseUrl}}/reading?revision=2");
  await expect(app.root.getByRole("region", { name: "Where this request is used" })).toContainText("Stock checks");
  expect(api.calls).toHaveLength(2);
});

test("a refused linked delete rolls back the collection write and leaves the other notice available", async ({ app, api }) => {
  await app.open(seed);
  await app.openItem("Hold the queue");
  const url = app.root.getByRole("textbox", { name: "URL" });
  await url.fill("{{baseUrl}}/held?edited=1");
  await url.press("Control+s");
  const savedNotice = app.page.locator(".toast").filter({ hasText: /Saved "Hold the queue"/ });
  await expect(savedNotice).toBeVisible();
  const stored = () => Promise.all([app.stored("collections"), app.stored("test-suites")]);
  const before = await stored();
  await app.page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "rest-runner.test-suites") throw new DOMException("Synthetic refusal", "QuotaExceededError");
      return write.call(this, key, value);
    };
  });
  await deleteReading(app);
  const refusedNotice = app.page.locator(".toast").filter({ hasText: /Could not delete.*local storage has no room/ });
  await expect(refusedNotice).toBeVisible();
  await expect.poll(async () => {
    const [saved, refused] = await Promise.all([savedNotice.boundingBox(), refusedNotice.boundingBox()]);
    return !!saved && !!refused && (saved.y + saved.height <= refused.y || refused.y + refused.height <= saved.y);
  }).toBe(true);
  expect(await stored()).toEqual(before);
  await app.goTo("Runs");
  await savedNotice.getByRole("button", { name: "Undo" }).press("Enter");
  await app.openItem("Read stock");
  await expect(app.root.getByRole("region", { name: "Where this request is used" })).toContainText("Stock checks");
  expect(api.calls).toEqual([]);
});

test("Escape on Runs is not stolen by a hidden Library panel, and Library popovers do not float over Runs", async ({ app, api }) => {
  api.on("GET /local/reading", { json: { stock: 8 } });
  await app.open(fullSeed);
  // Open Flow on Map and select a step so NodeSettings registers useEscape in Library.
  await app.openItem("Stock flow");
  await app.root.locator(".react-flow__node").filter({ hasText: "Read stock" }).click();
  await expect(app.root.getByRole("complementary", { name: "Step settings" })).toBeVisible();

  // Switch to Runs with Ctrl+2, open Variables, and press Escape: Variables must close, not hidden Step settings.
  await app.page.keyboard.press("Control+2");
  await expect(app.root.getByRole("toolbar", { name: "Filter runs" })).toBeVisible();
  await app.page.getByRole("button", { name: /^Variables/ }).click();
  await expect(app.page.locator("#variables-panel")).toBeVisible();
  await app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: "All", exact: true }).focus();
  await app.page.keyboard.press("Escape");
  await expect(app.page.locator("#variables-panel")).toHaveCount(0);

  // Return to Library: Step settings must still be open because Escape belonged to Runs.
  await app.page.keyboard.press("Control+1");
  await expect(app.root.getByRole("complementary", { name: "Step settings" })).toBeVisible();

  // Open a portaled CopyMenu on Library, then switch to Runs: the popover must not stay over Runs.
  await app.openItem("Read stock");
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await expect(app.root.getByText("200").first()).toBeVisible();
  await app.root.getByRole("button", { name: "More copy options", exact: true }).click();
  await expect(app.page.getByRole("menu", { name: "Copy options" })).toBeVisible();
  await app.page.keyboard.press("Control+2");
  await expect(app.page.getByRole("menu", { name: "Copy options" })).toHaveCount(0);

  // Open Settings from Library, switch to Runs behind it, then close Settings with Escape: focus must stay visible on Runs.
  await app.page.keyboard.press("Control+1");
  await app.root.getByRole("textbox", { name: "URL" }).focus();
  await app.page.keyboard.press("Control+,");
  await expect(app.page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  await app.page.keyboard.press("Control+2");
  await app.page.keyboard.press("Escape");
  await expect(app.page.getByRole("dialog", { name: "Settings" })).toHaveCount(0);
  await expect.poll(() =>
    app.page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return !!el && el !== document.body && el.getClientRects().length > 0;
    }),
  ).toBe(true);
});

test("returning to Library preserves Escape order for a flow panel and its menu", async ({ app }) => {
  await app.open(fullSeed);
  await app.openItem("Stock flow");
  await app.root.locator(".react-flow__node").filter({ hasText: "Read stock" }).click();
  const settings = app.root.getByRole("complementary", { name: "Step settings" });
  await expect(settings).toBeVisible();
  await app.root.getByRole("button", { name: "Flow actions" }).click();
  const menu = app.root.getByRole("menu", { name: "Flow actions" });
  await expect(menu).toBeVisible();

  await app.page.keyboard.press("Control+2");
  await expect(app.root.getByRole("toolbar", { name: "Filter runs" })).toBeVisible();
  await app.page.keyboard.press("Control+1");
  await expect(menu).toBeVisible();
  await app.page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(settings).toBeVisible();
  await app.page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
});

test("deleting a run on one page closes its open report on the other page", async ({ app, api }) => {
  api.on("GET /local/held", { json: { ready: true } });
  api.on("GET /local/reading", { json: { stock: 8 } });
  await app.open(fullSeed);
  // Run suite and open its report in Library.
  await app.openItem("Stock checks");
  const runSuite = app.root.getByRole("button", { name: "Run suite" });
  await runSuite.click();
  await expect(runSuite).toBeEnabled();
  await app.root.getByRole("button", { name: "Open report", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Back to suite" })).toBeVisible();

  // Switch to Runs and delete that suite run.
  await app.goTo("Runs");
  await app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: "Suites", exact: true }).click();
  await app.root.locator(".runs-row").filter({ hasText: "Stock checks" }).first().click();
  await app.root.locator(".runs-panel").getByRole("button", { name: "Delete", exact: true }).click();
  // Return to Library within the 8s Undo window: the deleted run's report must be closed.
  await app.goTo("Library");
  await expect(app.root.getByRole("button", { name: "Back to suite" })).toHaveCount(0);

  // Now run the flow, open its report on Runs, delete it from Library, and switch back to Runs.
  await app.openItem("Stock flow");
  const runFlow = app.root.locator(".flow-head").getByRole("button", { name: /^Run/ });
  await runFlow.click();
  await expect(runFlow).toBeVisible();
  await app.goTo("Runs");
  await app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: "Flows", exact: true }).click();
  await app.root.locator(".runs-row").filter({ hasText: "Stock flow" }).first().click();
  await app.root.locator(".runs-panel").getByRole("button", { name: "Open report", exact: true }).click();
  await expect(app.root.getByRole("button", { name: "Back to runs" })).toBeVisible();

  await app.goTo("Library");
  await app.openItem("Stock flow");
  await (await app.earlierRuns()).first().click();
  await app.root.getByRole("button", { name: "Run actions" }).click();
  await app.page.getByRole("menuitem", { name: "Delete run", exact: true }).click();
  await app.goTo("Runs");
  await expect(app.root.getByRole("button", { name: "Back to runs" })).toHaveCount(0);
});

test("clearing a tool's lookups hides them on Runs immediately and persists across reload within 8 seconds", async ({ app, api }) => {
  api.on("GET /local/reading", { json: { stock: 8 } });
  await app.open(fullSeed);
  await app.openItem("Stock lookup");
  await app.root.getByRole("button", { name: /^Look up/ }).click();
  await expect(app.root.getByText("8", { exact: true })).toBeVisible();

  await app.goTo("Runs");
  await app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: "Lookups", exact: true }).click();
  await expect(app.root.locator(".runs-row").filter({ hasText: "Stock lookup" })).toHaveCount(1);

  await app.goTo("Library");
  await app.root.getByRole("button", { name: /^Recent lookups/ }).click();
  await app.root.getByRole("dialog", { name: "Recent lookups" }).getByRole("button", { name: "Clear history", exact: true }).click();

  // Immediately hidden on Runs during the 8s Undo window.
  await app.goTo("Runs");
  await expect(app.root.locator(".runs-row").filter({ hasText: "Stock lookup" })).toHaveCount(0);

  // Reloading within the 8s Undo window must keep the lookup deleted.
  await app.start();
  await app.goTo("Runs");
  await app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: "Lookups", exact: true }).click();
  await expect(app.root.locator(".runs-row").filter({ hasText: "Stock lookup" })).toHaveCount(0);
});

test("deleting runs across all five kinds supports immediate hiding, Undo, two deletes, page switches, and reload within 8 seconds", async ({ app, api }) => {
  test.setTimeout(60_000);
  const byBin = request("by-bin", "{{baseUrl}}/bins/{{bin}}", { name: "Read stock by bin" });
  api.on("GET /local/held", { json: { ready: true } });
  api.on("GET /local/reading", { json: { stock: 8 } });
  api.on("GET /local/bins/A1", { json: { stock: 3 } });
  api.on("GET /local/bins/B3", { json: { stock: 12 } });
  await app.open({
    ...fullSeed,
    collections: [{ id: "warehouse", name: "Warehouse", items: [saved(held), saved(reading), saved(byBin)] }],
  });

  // Produce one run of each of the five kinds: send, csv, suite, flow, lookup.
  await app.openItem("Read stock");
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await expect(app.root.getByText("200").first()).toBeVisible();
  await app.openItem("Read stock by bin");
  await addRows(app, csvFile("bin\nA1\nB2\n", "bins.csv"));
  const bin = await at(app, 2, "bin");
  await bin.dblclick();
  const editor = app.root.locator(".rs-editor");
  await editor.fill("B3");
  await editor.press("Enter");
  await expect(bin).toHaveText("B3");
  expect(api.calls).toEqual(["GET /local/reading"]);
  await sendRows(app).click();
  await expect(count(app)).toHaveText("2 of 2 passed");
  expect(api.calls.slice(1).sort()).toEqual(["GET /local/bins/A1", "GET /local/bins/B3"]);
  await expect(await openAnswer(app, 2)).toContainText('"stock": 12');
  await app.shot("csv-sheet");

  await app.openItem("Stock checks");
  const runSuite = app.root.getByRole("button", { name: "Run suite" });
  await runSuite.click();
  await expect(runSuite).toBeEnabled();

  await app.openItem("Stock flow");
  const runFlow = app.root.locator(".flow-head").getByRole("button", { name: /^Run/ });
  await runFlow.click();
  await expect(runFlow).toBeVisible();

  await app.openItem("Stock lookup");
  await app.root.getByRole("button", { name: /^Look up/ }).click();
  await expect(app.root.getByText("8", { exact: true })).toBeVisible();

  await app.goTo("Runs");
  const filters = app.root.getByRole("toolbar", { name: "Filter runs" });
  const delBtn = app.root.locator(".runs-panel").getByRole("button", { name: "Delete", exact: true });

  // Verify all 5 kinds are present.
  for (const label of ["Sends", "CSV runs", "Suites", "Flows", "Lookups"]) {
    await filters.getByRole("button", { name: label, exact: true }).click();
    await expect(app.root.locator(".runs-row"), label).toHaveCount(1);
  }

  const callsBeforeReport = api.calls.length;
  await filters.getByRole("button", { name: "CSV runs", exact: true }).click();
  await app.root.locator(".runs-row").filter({ hasText: "Read stock by bin" }).click();
  await app.root.locator(".runs-panel").getByRole("button", { name: "Open report", exact: true }).click();
  const report = app.root.locator(".runs-subview .run-explorer");
  const reportRows = report.locator(".results-scroll tbody tr");
  await expect(reportRows).toHaveCount(2);
  await reportRows.nth(1).click();
  const details = report.locator(".call-detail");
  await details.getByRole("button", { name: "Response", exact: true }).click();
  await expect(details).toContainText('"stock": 12');
  await app.shot("csv-report-from-runs");
  await report.getByRole("button", { name: /Back to request/ }).click();
  expect(api.calls).toHaveLength(callsBeforeReport);

  // Delete send + csv (two deletes), switch to Library, verify hidden, Undo send, verify send returns while csv stays hidden.
  await filters.getByRole("button", { name: "Sends", exact: true }).click();
  await app.root.locator(".runs-row").first().click();
  await delBtn.click();
  await expect(app.root.locator(".runs-row")).toHaveCount(0);

  await filters.getByRole("button", { name: "CSV runs", exact: true }).click();
  await app.root.locator(".runs-row").first().click();
  await delBtn.click();
  await expect(app.root.locator(".runs-row")).toHaveCount(0);

  await app.goTo("Library");
  // Undo the send delete from Library; leave the CSV delete pending.
  await app.page.locator(".toast").filter({ hasText: /Deleted "Read stock"/ }).first().getByRole("button", { name: "Undo" }).click();

  // Also delete suite, flow, and lookup, then reload immediately within the 8-second Undo window.
  await app.goTo("Runs");
  await filters.getByRole("button", { name: "Sends", exact: true }).click();
  await expect(app.root.locator(".runs-row")).toHaveCount(1);
  for (const label of ["Suites", "Flows", "Lookups"]) {
    await filters.getByRole("button", { name: label, exact: true }).click();
    await app.root.locator(".runs-row").first().click();
    await delBtn.click();
    await expect(app.root.locator(".runs-row"), `hidden ${label}`).toHaveCount(0);
  }
  await app.goTo("Library");
  await app.showSidebar();
  // Sidebar results for suite, flow and tool must be hidden immediately during Undo.
  for (const name of ["Stock checks", "Stock flow", "Stock lookup"]) {
    await expect(app.sidebar.locator(".tree-row").filter({ hasText: name }).locator(".tree-result")).toHaveCount(0);
  }
  // Reload while Undo toasts are still open: pending deletes must hold (send kept, other 4 gone).
  await app.start();
  await app.goTo("Runs");
  for (const [label, count] of [["Sends", 1], ["CSV runs", 0], ["Suites", 0], ["Flows", 0], ["Lookups", 0]] as const) {
    await filters.getByRole("button", { name: label, exact: true }).click();
    await expect(app.root.locator(".runs-row"), `after reload ${label}`).toHaveCount(count);
  }
});

test("two pages editing environment and running items stay in sync, block deleting a running item, and stack notices cleanly", async ({ app, api }) => {
  api.on("GET /local/held", { json: { ready: true }, delayMs: 2500 });
  api.on("GET /local/reading", { json: { stock: 8 } });
  await app.open(fullSeed);

  // Run suite once so it appears in Runs, then start a slow Re-run from Runs.
  await app.openItem("Stock checks");
  const runSuite = app.root.getByRole("button", { name: "Run suite" });
  await runSuite.click();
  await expect.poll(() => api.calls).toEqual(["GET /local/held", "GET /local/reading"]);
  await expect(runSuite).toBeEnabled();

  await app.goTo("Runs");
  await app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: "Suites", exact: true }).click();
  await app.root.locator(".runs-row").filter({ hasText: "Stock checks" }).first().click();
  await app.root.locator(".runs-panel").getByRole("button", { name: "Run suite again", exact: true }).click();
  await expect.poll(() => api.calls.length).toBe(3);

  // While Runs is running Stock checks, Library refuses to delete Stock checks ("Stop the run first").
  await app.goTo("Library");
  await app.showSidebar();
  await app.sidebar.getByRole("treeitem", { name: /Stock checks/ }).press("Shift+F10");
  const deleteSuiteItem = app.page.getByRole("menuitem", { name: "Delete", exact: true });
  await expect(deleteSuiteItem).toBeDisabled();
  await app.page.keyboard.press("Escape");

  // Edit the suite description in Library while the run from Runs is still going; run finishes cleanly.
  await app.openItem("Stock checks");
  await app.root.getByPlaceholder("Add a description").fill("Edited during run");
  await expect.poll(() => api.calls.length).toBe(4);

  // Refused storage during Undo keeps the toast open and preserves state.
  await app.openItem("Hold the queue");
  const url = app.root.getByRole("textbox", { name: "URL" });
  await url.fill("{{baseUrl}}/held?v=2");
  await url.press("Control+s");
  const saveToast = app.page.locator(".toast").filter({ hasText: /Saved "Hold the queue"/ });
  await expect(saveToast).toBeVisible();
  await app.goTo("Runs");
  await app.page.evaluate(() => {
    const write = Storage.prototype.setItem;
    (window as unknown as { __restoreStorage?: () => void }).__restoreStorage = () => {
      Storage.prototype.setItem = write;
    };
    Storage.prototype.setItem = function (key, value) {
      if (key === "rest-runner.collections") throw new DOMException("Quota full", "QuotaExceededError");
      return write.call(this, key, value);
    };
  });
  await saveToast.getByRole("button", { name: "Undo" }).click();
  // Storage refused Undo: failure notice appears alongside the original save toast without overlapping.
  await expect(app.page.locator(".toast")).toHaveCount(2);
  await expect.poll(async () => {
    const boxes = await app.page.locator(".toast").evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
    if (boxes.length < 2) return false;
    return boxes.every((a, i) => boxes.slice(i + 1).every((b) => a.bottom <= b.top + 1 || b.bottom <= a.top + 1));
  }).toBe(true);
  await app.page.evaluate(() => (window as unknown as { __restoreStorage?: () => void }).__restoreStorage?.());
});

test("Runs detail panel does not steal focus from an Undo toast while the next run loads", async ({ app, api }) => {
  api.on("GET /local/reading", { json: { stock: 8 } });
  await app.open(fullSeed);
  await app.openItem("Stock lookup");
  for (let i = 0; i < 2; i++) {
    await app.root.getByRole("button", { name: /^Look up/ }).click();
    await expect.poll(() => api.calls.length).toBe(i + 1);
    await expect(app.root.getByRole("button", { name: /^Look up/ })).toBeEnabled();
  }
  await app.goTo("Runs");
  await app.root.getByRole("toolbar", { name: "Filter runs" }).getByRole("button", { name: "Lookups", exact: true }).click();
  await expect(app.root.locator(".runs-row")).toHaveCount(2);
  await app.root.locator(".runs-row").first().click();
  const del = app.root.locator(".runs-panel").getByRole("button", { name: "Delete", exact: true });
  await expect(del).toBeEnabled();

  // Delay the next run's detail read so it arrives after focus moves to the Undo button.
  await app.page.evaluate(() => {
    const orig = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function (...args: Parameters<IDBObjectStore["getAll"]>) {
      const req = orig.apply(this, args);
      if (this.name === "pieces") {
        const proxy = new Proxy(req, {
          set(target, prop, value) {
            if (prop === "onsuccess" && typeof value === "function") {
              target.onsuccess = function (ev) {
                setTimeout(() => value.call(this, ev), 250);
              };
              return true;
            }
            return Reflect.set(target, prop, value);
          },
          get(target, prop) {
            const v = Reflect.get(target, prop, target);
            return typeof v === "function" ? v.bind(target) : v;
          },
        });
        return proxy;
      }
      return req;
    };
  });

  await del.press("Enter");
  const undoBtn = app.page.locator(".toast").filter({ hasText: /Deleted "Stock lookup"/ }).getByRole("button", { name: "Undo" });
  await expect(undoBtn).toBeVisible();
  await undoBtn.focus();
  await expect(undoBtn).toBeFocused();
  // Wait for the delayed detail load to complete: focus must stay on Undo, not jump to "Look up again".
  await expect(app.root.locator(".runs-panel").getByRole("button", { name: "Look up again" })).toBeVisible();
  await expect(undoBtn).toBeFocused();
  await app.page.keyboard.press("Enter");
  await expect(app.root.locator(".runs-row")).toHaveCount(2);
  expect(api.calls).toHaveLength(2);
});
