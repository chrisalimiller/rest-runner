// What the review of the Requests and batch changes found, apart from the checks it delivered itself.
import type { Page } from "@playwright/test";
import { expect, test } from "../check";
import { API, collections, request, saved } from "../data";

const entry = (id: string, url: string, sentAt: string, extra = {}) => {
  const def = request(id, url, { name: id, ...extra });
  return { id, method: "GET", url, def, status: 200, sentAt, durationMs: 12 };
};

async function openSidebar(page: Page) {
  const toggle = page.locator(".sb-sidebar");
  if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
}

test("history rows that differ at the end of a long path look different", async ({ app }) => {
  const base = `${API}/local/organisations/northern-region/customers/orders`;
  await app.open({ more: { history: [
    entry("first", `${base}/1001`, "2026-12-26T10:01:00.000Z"),
    entry("second", `${base}/1002`, "2026-12-26T10:00:00.000Z"),
  ] } });
  await openSidebar(app.page);
  await app.root.getByRole("tab", { name: "History", exact: true }).click();
  await app.shot("history-long-paths");
  for (const [index, id] of ["1001", "1002"].entries()) {
    const path = app.root.locator(".hist-path").nth(index);
    await expect(path).toContainText(id);
    // The end is inside the row, not behind the ellipsis.
    expect(await path.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
});

const apiKey = { auth: { type: "apikey", key: "api_key", value: "made-up-key-123", addTo: "query" } as const };

test("history masks an API key typed into Auth", async ({ app }) => {
  await app.open({ more: { history: [entry("keyed", `${API}/local/a?api_key=made-up-key-123`, "2026-12-26T10:00:00.000Z", apiKey)] } });
  await openSidebar(app.page);
  await app.root.getByRole("tab", { name: "History", exact: true }).click();
  await app.shot("history-api-key");
  const row = app.root.locator(".hist-row");
  await expect(row).toContainText("api_key=");
  await expect(row).not.toContainText("made-up-key");
  await expect(row).not.toHaveAttribute("title", /made-up-key/);
});

test("the bar above batch results masks an API key typed into Auth", async ({ app, api }) => {
  api.on("GET /local/people/1", { json: {} });
  const keyed = saved(request("keyed", "{{baseUrl}}/people/{{id}}", { name: "Keyed person", ...apiKey }));
  await app.open({ collections: [{ ...collections[0], items: [keyed] }] });
  await app.root.locator(".tree-main").filter({ hasText: "Keyed person" }).click();
  await app.command("Run with CSV");
  await app.page.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1") });
  await app.root.getByRole("button", { name: "Run 1 request" }).click();
  const bar = app.root.locator(".request-summary-url");
  await expect(bar).toContainText("api_key=");
  await app.shot("batch-bar-api-key");
  await expect(bar).not.toContainText("made-up-key");
  await expect(bar).not.toHaveAttribute("title", /made-up-key/);
});

test("the variable card says a CSV column wins", async ({ app }) => {
  await app.open();
  await app.root.locator(".tree-main").filter({ hasText: "Get person" }).click();
  await app.command("Run with CSV");
  await app.page.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1") });
  // The input takes the pointer and finds the placeholder drawn behind it.
  const at = (await app.root.locator(".url-var").filter({ hasText: "id" }).boundingBox())!;
  await app.page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  const card = app.page.getByRole("dialog", { name: "Variable id" });
  await expect(card).toBeVisible();
  await app.shot("variable-card-csv");
  await expect(card).toContainText("a CSV column named id wins");
});

test("a very long URL leaves the production question's method and host on screen", async ({ app }) => {
  await app.page.setViewportSize({ width: 900, height: 600 });
  const long = saved(request("long", `{{baseUrl}}/people?filter=${"abcdefghij".repeat(140)}`, { name: "Long target" }));
  await app.open({ environment: "production", collections: [{ ...collections[0], items: [long] }] });
  await openSidebar(app.page);
  await app.root.locator(".tree-main").filter({ hasText: "Long target" }).click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  const dialog = app.page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await app.shot("production-long-url");
  await expect(dialog.getByRole("heading")).toBeInViewport({ ratio: 1 });
  expect(await dialog.locator("code").evaluate((code) => code.getBoundingClientRect().top >= code.closest(".production-confirm")!.getBoundingClientRect().top)).toBe(true);
});

test("Undo after typing again keeps the newer text and says why", async ({ app }) => {
  await app.open();
  await app.root.locator(".tree-main").filter({ hasText: "List people" }).click();
  const url = app.root.getByRole("textbox", { name: "URL" });
  await url.fill(`${API}/local/first`);
  await app.root.getByRole("button", { name: /^Discard changes/ }).click();
  await url.fill(`${API}/local/newer`);
  await app.page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(url).toHaveValue(`${API}/local/newer`);
  await app.shot("undo-refused");
  await expect(app.page.getByText(/Undo did nothing/)).toBeVisible();
});

test("Undo restores discarded GraphQL variables", async ({ app }) => {
  const graph = saved(request("graph", "{{baseUrl}}/graphql", { name: "Graph", method: "POST", bodyMode: "graphql", body: "{ people { id } }", graphqlVariables: "{}" }));
  await app.open({ collections: [{ ...collections[0], items: [graph] }] });
  await app.root.locator(".tree-main").filter({ hasText: "Graph" }).click();
  await app.root.locator("#request-panel").getByRole("tab", { name: /^Body/ }).click();
  const variables = app.root.getByRole("textbox", { name: "GraphQL variables" });
  await variables.fill('{"id": 7}');
  await app.root.getByRole("button", { name: /^Discard changes/ }).click();
  await expect(variables).toHaveText("{}");
  await app.page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(variables).toHaveText('{"id": 7}');
});

test("the production Send button keeps its width while sending", async ({ app, api }) => {
  api.on("GET /production/people", { json: [], delayMs: 3000 });
  await app.open({ environment: "production" });
  await app.root.locator(".tree-main").filter({ hasText: "List people" }).click();
  const button = app.root.locator(".url-row .send");
  const idle = (await button.boundingBox())!.width;
  await button.click();
  await app.page.getByRole("dialog").getByRole("button", { name: /^Send to/ }).click();
  await expect(button).toHaveAccessibleName("Cancel");
  await app.shot("production-sending");
  expect((await button.boundingBox())!.width).toBe(idle);
});

test("row detail tabs with Scripts need no scrollbar at 900x600", async ({ app, api }) => {
  api.on("GET /local/people/1", { json: {}, headers: { "x-sample": "example" } });
  const scripted = saved(request("scripted", "{{baseUrl}}/people/{{id}}", { name: "Scripted person", postScript: 'rr.test("ok", () => {})' }));
  await app.open({ collections: [{ ...collections[0], items: [scripted] }] });
  await app.root.locator(".tree-main").filter({ hasText: "Scripted person" }).click();
  await app.command("Run with CSV");
  await app.page.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1") });
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.root.getByRole("button", { name: "Run 1 request" }).click();
  await app.root.locator(".batch-results tbody tr").click();
  const tabs = app.root.locator(".call-detail .tabs");
  await expect(tabs.getByRole("button", { name: /Scripts|Tests/ })).toBeVisible();
  await tabs.scrollIntoViewIfNeeded();
  await app.shot("row-detail-tabs");
  expect(await tabs.evaluate((el) => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight])).toEqual([0, 0]);
});

// One pane at a time: each tab keeps its own, and nothing that arrives later takes the user away.
test("each tab keeps its pane, also when its response arrives in the background", async ({ app, api }) => {
  api.on("GET /local/people", { json: [], delayMs: 1500 });
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open();
  const tree = async (name: string) => {
    await openSidebar(app.page);
    await app.root.locator(".requests-sidebar .tree-main").filter({ hasText: name }).dblclick();
    await expect(app.page.locator(".side-scrim")).toHaveCount(0);
  };
  const panes = app.root.getByRole("tablist", { name: "Request and results" });
  const selected = (name: string) => expect(panes.getByRole("tab", { name, exact: true })).toHaveAttribute("aria-selected", "true");
  const tab = (name: string) => app.root.locator(".rtab").filter({ hasText: name }).click();
  await tree("List people");
  await app.root.getByRole("button", { name: "Send", exact: true }).click();
  await selected("Response");
  await tree("Add person");
  await selected("Request");
  await expect.poll(() => api.calls.length).toBe(1);
  await app.page.waitForTimeout(2000);
  await selected("Request");
  await tab("List people");
  await selected("Response");
  await panes.getByRole("tab", { name: "Request", exact: true }).click();
  await tab("Add person");
  await selected("Request");
  await tab("List people");
  await selected("Request");
});
