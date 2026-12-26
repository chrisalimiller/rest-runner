// Problems the second review of the Requests and batch changes proved. Each fails until its fix is in.
import { expect, test } from "../check";
import { API, environments, request } from "../data";

const entry = (id: string, path: string, name = id) => ({ id, method: "GET", url: `${API}${path}`, def: request("same", `${API}${path}`, { name }), status: 200, sentAt: new Date().toISOString(), durationMs: 12 });

test("a masked secret in a history path reads as dots", async ({ app }) => {
  const secret = { id: "local-s", key: "token", value: "made-up-secret-9", enabled: true, secret: true };
  await app.open({ environments: environments.map((e) => (e.id === "local" ? { ...e, vars: [...e.vars, secret] } : e)), more: { history: [entry("a", "/local/a?token=made-up-secret-9&page=2")] } });
  await app.root.getByRole("tab", { name: "History", exact: true }).click();
  await app.shot("history-mask");
  await expect(app.root.locator(".hist-path")).toHaveText("/local/a?token=••••••&page=2");
});

test("history rows for the same order number of two customers look different", async ({ app }) => {
  const paths = ["/api/customers/41/orders/1", "/api/customers/41/orders/2", "/api/customers/57/orders/1", "/api/customers/57/orders/2"];
  await app.open({ more: { history: paths.map((path, i) => entry(`h${i}`, path, "Get order")) } });
  await app.root.getByRole("tab", { name: "History", exact: true }).click();
  await app.shot("history-nested-paths");
  const shown = await app.root.locator(".hist-path").allInnerTexts();
  expect(new Set(shown).size, shown.join("  ")).toBe(4);
});

for (const size of [{ width: 900, height: 600 }, { width: 1000, height: 700 }]) {
  test(`a send can be cancelled from the screen it shows at ${size.width}x${size.height}`, async ({ app, api }) => {
    api.on("GET /local/people", { json: [], delayMs: 4000 });
    await app.page.setViewportSize(size);
    await app.open();
    await app.page.locator(".sb-sidebar").click();
    await app.root.locator(".tree-main").filter({ hasText: "List people" }).click();
    await expect(app.page.locator(".side-scrim")).toHaveCount(0);
    await app.root.getByRole("button", { name: "Send", exact: true }).click();
    await expect(app.root.getByText("Sending request…")).toBeVisible();
    await app.shot(`sending-${size.width}`);
    await expect(app.root.getByRole("button", { name: "Cancel", exact: true })).toBeVisible({ timeout: 1000 });
  });
}

test("a running batch is still on screen after coming back to its request through the tree", async ({ app, api }) => {
  for (const id of [1, 2, 3]) api.on(`GET /local/people/${id}`, { json: { id }, delayMs: 1500 });
  await app.page.setViewportSize({ width: 1280, height: 850 });
  await app.open();
  const tree = (name: string) => app.root.locator(".tree-main").filter({ hasText: name });
  await tree("Get person").click();
  await app.command("Run with CSV");
  await app.page.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2\n3") });
  await app.root.getByRole("button", { name: "Run 3 requests" }).click();
  await expect(app.root.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await tree("List people").click();
  await tree("Get person").click();
  await app.shot("batch-through-tree");
  await expect(app.root.getByRole("button", { name: "Stop", exact: true })).toBeVisible({ timeout: 1000 });
});

test("Cancel stays inside the Send button with a long environment name", async ({ app, api }) => {
  api.on("GET /production/people", { json: [], delayMs: 3000 });
  const name = "Production for the northern region customers, second cluster, read and write";
  await app.open({ environment: "production", environments: environments.map((e) => (e.id === "production" ? { ...e, name } : e)) });
  await app.root.locator(".tree-main").filter({ hasText: "List people" }).click();
  await app.root.locator(".url-row .send").click();
  await app.page.getByRole("dialog").getByRole("button", { name: /^Send to/ }).click();
  const button = app.root.locator(".url-row .send");
  await expect(button).toHaveAccessibleName("Cancel");
  await app.shot("cancel-long-name");
  const [box, text] = [(await button.boundingBox())!, (await button.getByText("Cancel", { exact: true }).boundingBox())!];
  expect(text.x + text.width).toBeLessThanOrEqual(box.x + box.width);
});
