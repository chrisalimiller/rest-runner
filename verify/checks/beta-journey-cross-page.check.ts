import { expect, request, saved, suite, test, testCase, type App } from "../check";

const held = request("held", "{{baseUrl}}/held", { name: "Hold the queue" });
const reading = request("reading", "{{baseUrl}}/reading", { name: "Read stock" });
const stock = suite("stock", "Stock checks", [
  { ...testCase("wait", "Hold the queue", held.url, []), sourceRequestId: held.id, request: held },
  { ...testCase("read", "Read stock", reading.url, []), sourceRequestId: reading.id, request: reading },
]);
const seed = { collections: [{ id: "warehouse", name: "Warehouse", items: [saved(held), saved(reading)] }], suites: [stock] };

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
