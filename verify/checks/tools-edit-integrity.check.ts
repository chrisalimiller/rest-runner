import type { Tool } from "../../src/lib/tools/types";
import { expect, test } from "../check";

const tool: Tool = {
  id: "edit-review",
  name: "Inventory lookup",
  description: "",
  inputs: [{ name: "id", label: "Item ID", kind: "text", default: "7" }],
  calls: [
    { id: "read", name: "Read item", requestId: "get-person", mappings: { id: { input: "id" } }, write: false },
    { id: "write", name: "Add item", requestId: "add-person", mappings: {}, write: true },
  ],
  blocks: [
    { id: "item", type: "fields", title: "Item", callId: "read", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, span: 12 },
    { id: "add", type: "action", title: "Add item", callId: "write", fields: [], row: 1, span: 12 },
  ],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
};

for (const trigger of ["button", "input"] as const) {
  test(`editing Look up from the ${trigger} sends only reads to the confirmed environment`, async ({ app, api }) => {
    api.on("GET /production/people/7", { json: { name: "Production item" } });
    api.on("GET /local/people/7", { json: { name: "Local item" } });
    api.on("POST /production/people", { json: {} });
    api.on("POST /local/people", { json: {} });
    await app.page.setViewportSize({ width: 1280, height: 820 });
    await app.open({ section: "tools", environment: "production", tools: [tool] });
    await app.root.getByRole("button", { name: "Edit", exact: true }).click();
    const input = app.root.getByRole("textbox", { name: "Item ID" });
    await input.fill("7");
    if (trigger === "input") await input.press("Enter");
    else await app.root.getByRole("button", { name: /^Look up/ }).click();
    const dialog = app.page.getByRole("dialog", { name: /on Production\?$/ });
    await expect(dialog).toBeVisible();
    await app.command("Environment: Local");
    expect(api.calls).toEqual([]);
    await dialog.getByRole("button", { name: "Look up on Production" }).click();
    await expect.poll(() => api.calls).toEqual(["GET /production/people/7"]);
  });
}

test("Retry sends only the failed read", async ({ app, api }) => {
  api.on("GET /local/people/7", { status: 500, json: {} });
  api.on("GET /local/people", { json: [{ name: "Other item" }] });
  api.on("POST /local/people", { json: {} });
  const twoReads = {
    ...tool,
    calls: [...tool.calls, { id: "other", name: "Other items", requestId: "list-people", mappings: {}, write: false }],
  };
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ section: "tools", tools: [twoReads] });
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  await expect(app.root.getByText("Returned 500")).toBeVisible();
  api.on("GET /local/people/7", { json: { name: "Recovered item" } });
  await app.root.getByRole("button", { name: "Retry", exact: true }).first().click();
  await expect(app.root.locator('[data-block-id="item"]')).toContainText("Recovered item");
  expect(api.calls).toEqual(["GET /local/people/7", "GET /local/people", "GET /local/people/7"]);
});

test("Undo discard preserves a new draft", async ({ app }) => {
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ section: "tools", tools: [tool] });
  const edit = () => app.root.getByRole("button", { name: "Edit", exact: true }).click();
  const rename = async (name: string) => {
    await app.root.locator('[data-block-id="item"]').press("Enter");
    await app.page.getByRole("textbox", { name: "Block title" }).fill(name);
    await app.page.keyboard.press("Escape");
  };
  await edit();
  await rename("First draft");
  await app.root.getByRole("button", { name: "Discard", exact: true }).click();
  await edit();
  await rename("Second draft");
  await app.page.locator(".toast").getByRole("button", { name: "Undo", exact: true }).click();
  await expect(app.root.locator('[data-block-id="item"]')).toContainText("Second draft");
});

test("a refused Save and finish leaves the draft open and available to retry", async ({ app }) => {
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ section: "tools", tools: [tool] });
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  const block = app.root.locator('[data-block-id="item"]');
  await block.press("Enter");
  const name = "Long draft " + "inventory ".repeat(120);
  await app.page.getByRole("textbox", { name: "Block title" }).fill(name);
  await app.page.keyboard.press("Escape");
  await app.page.evaluate(() => {
    let fill = "";
    for (let size = 4_000_000; size > 100; size = Math.floor(size / 2)) {
      for (;;) {
        try {
          localStorage.setItem("review-filler", fill + "x".repeat(size));
          fill += "x".repeat(size);
        } catch {
          break;
        }
      }
    }
  });
  const finish = app.root.getByRole("button", { name: "Save and finish", exact: true });
  await finish.click();
  expect(await app.stored("tools")).toMatchObject([{ blocks: [{ title: "Item" }, {}] }]);
  await expect(finish).toBeVisible();
  await expect(block).toContainText(name.trim());
  await expect(app.page.getByText(/Could not save the tool/)).toBeVisible();
  await app.page.evaluate(() => localStorage.removeItem("review-filler"));
  await finish.click();
  await expect(app.root.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  expect(await app.stored("tools")).toMatchObject([{ blocks: [{ title: name.trim() }, {}] }]);
});

test("drag data from a removed or different call does not create a disconnected block", async ({ app, api }) => {
  api.on("GET /local/people/7", { json: { name: "Sample item" } });
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ section: "tools", tools: [tool] });
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  const field = app.root.locator('[data-answer-path="$.name"]');
  await expect(field).toBeVisible();
  const data = await app.page.evaluateHandle(() => new DataTransfer());
  await field.dispatchEvent("dragstart", { dataTransfer: data });
  await app.root.getByRole("button", { name: "Call actions: Read item" }).click();
  await app.page.getByRole("menuitem", { name: "Remove call" }).click();
  const blocks = app.root.locator(".build-block");
  const count = await blocks.count();
  await app.root.locator("[data-drop-here]").dispatchEvent("drop", { dataTransfer: data });
  await expect(blocks).toHaveCount(count);
});

test("an older saved answer read on entry cannot replace a completed editing lookup", async ({ app, api }) => {
  api.on("GET /local/people/7", { json: { name: "Original saved result" } });
  api.on("GET /local/people/8", { json: { name: "New result while editing" } });
  await app.page.clock.install();
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ section: "tools", tools: [tool] });
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  await expect(app.root.getByRole("button", { name: /Recent lookups \(1\)/ })).toBeVisible();
  await app.goTo("Runs");
  await app.page.clock.fastForward(121_000);
  await app.page.waitForTimeout(150);
  await app.page.evaluate(() => {
    const descriptor = Object.getOwnPropertyDescriptor(IDBRequest.prototype, "onsuccess")!;
    const delayed: (() => void)[] = [];
    Reflect.set(window, "reviewDelayedReads", delayed);
    Reflect.set(window, "reviewResumeReads", () => {
      Object.defineProperty(IDBRequest.prototype, "onsuccess", descriptor);
      for (const callback of delayed.splice(0)) callback();
    });
    Object.defineProperty(IDBRequest.prototype, "onsuccess", {
      ...descriptor,
      set(this: IDBRequest, handle: ((event: Event) => void) | null) {
        const stores = this.transaction?.objectStoreNames;
        if (handle && this.source instanceof IDBObjectStore && this.source.name === "runs" && stores?.contains("pieces") && this.transaction?.mode === "readonly") {
          descriptor.set!.call(this, (event: Event) => delayed.push(() => handle.call(this, event)));
        } else {
          descriptor.set!.call(this, handle);
        }
      },
    });
  });
  await app.goTo("Library");
  await app.root.getByRole("button", { name: "Edit", exact: true }).click();
  await expect.poll(() => app.page.evaluate(() => Reflect.get(window, "reviewDelayedReads").length)).toBeGreaterThan(0);
  const input = app.root.getByRole("textbox", { name: "Item ID" });
  await input.fill("8");
  await input.press("Enter");
  const card = app.root.locator('[data-block-id="item"]');
  await expect(card).toContainText("New result while editing");
  await app.page.evaluate(() => Reflect.get(window, "reviewResumeReads")());
  await app.page.waitForTimeout(150);
  expect(api.calls).toEqual(["GET /local/people/7", "GET /local/people/8"]);
  await expect(card).toContainText("New result while editing");
});

for (const initiallyWrite of [false, true]) {
  test(`editing an in-flight lookup from write=${initiallyWrite} never sends an unapproved downstream call`, async ({ app, api }) => {
    api.on("GET /local/people/7", { json: { name: "Sample item", managerId: "8" }, delayMs: 1800 });
    api.on("GET /local/people/8", { json: { name: "Downstream item" } });
    const downstream = {
      id: "downstream", name: "Downstream", requestId: "get-person",
      mappings: { id: { call: { callId: "read", path: "$.managerId" } } }, write: initiallyWrite,
    };
    await app.page.setViewportSize({ width: 1280, height: 820 });
    await app.open({ section: "tools", tools: [{ ...tool, calls: [tool.calls[0], downstream] }] });
    await app.root.getByRole("button", { name: "Edit", exact: true }).click();
    await app.root.getByRole("button", { name: "Look up", exact: true }).click();
    await expect.poll(() => api.calls).toEqual(["GET /local/people/7"]);
    await app.root.getByRole("button", { name: "Downstream", exact: true }).click();
    const settings = app.page.getByRole("dialog", { name: "Call settings: Downstream" });
    await settings.getByRole("checkbox", { name: /^Write call/ }).setChecked(!initiallyWrite);
    await settings.getByRole("button", { name: "Done" }).click();
    await expect(app.root.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
    expect(api.calls).toEqual(["GET /local/people/7"]);
  });
}
