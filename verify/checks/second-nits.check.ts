// The two nits of the second review of the Requests and batch changes, and what its Cancel fix must not add.
import { expect, test } from "../check";
import { API, collections, request, saved } from "../data";

for (const width of [1100, 1200, 1300, 1400]) {
  test(`row detail tabs with Scripts need no scrollbar at ${width} wide with Variables open`, async ({ app, api }) => {
    api.on("GET /local/people/1", { json: {}, headers: { "x-sample": "example" } });
    const scripted = saved(request("scripted", "{{baseUrl}}/people/{{id}}", { name: "Scripted person", postScript: 'rr.test("ok", () => {})' }));
    await app.page.setViewportSize({ width, height: 800 });
    await app.open({ collections: [{ ...collections[0], items: [scripted] }] });
    await app.root.locator(".tree-main").filter({ hasText: "Scripted person" }).click();
    await app.command("Run with CSV");
    await app.page.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1") });
    await app.root.getByRole("button", { name: "Run 1 request" }).click();
    await app.root.locator(".batch-results tbody tr").click();
    const tabs = app.root.locator(".call-detail .tabs");
    await expect(tabs.getByRole("button", { name: /Scripts|Tests/ })).toBeVisible();
    const overflow = () => tabs.evaluate((el) => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight]);
    expect(await overflow(), "without Variables").toEqual([0, 0]);
    await app.page.getByRole("button", { name: "Variables", exact: true }).click();
    await expect.poll(overflow, "with Variables").toEqual([0, 0]);
    await tabs.scrollIntoViewIfNeeded();
    await app.shot(`row-detail-tabs-${width}`);
  });
}

test("history hides an Auth key whose name and value both come from variables", async ({ app }) => {
  const def = request("keyed", `${API}/local/a`, { auth: { type: "apikey", key: "{{keyName}}", value: "{{keyValue}}", addTo: "query" } });
  const history = [{ id: "keyed", method: "GET", url: `${API}/local/a?page=2&api_key=made-up-key-123`, def, status: 200, sentAt: new Date().toISOString(), durationMs: 12 }];
  await app.open({ more: { history } });
  await app.root.getByRole("tab", { name: "History", exact: true }).click();
  await app.shot("history-variable-key");
  const row = app.root.locator(".hist-row");
  await expect(row.locator(".hist-path")).toHaveText("/local/a?page=2&api_key=••••••");
  await expect(row).not.toHaveAttribute("title", /made-up-key/);
});

test("with room for both panes there is one Cancel", async ({ app, api }) => {
  api.on("GET /local/people", { json: [], delayMs: 3000 });
  await app.page.setViewportSize({ width: 1280, height: 850 });
  await app.open();
  await app.root.locator(".tree-main").filter({ hasText: "List people" }).click();
  await app.root.getByRole("button", { name: "Send", exact: true }).click();
  await expect(app.root.getByText("Sending request…")).toBeVisible();
  await app.shot("sending-wide");
  await expect(app.root.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(1);
});

test("Cancel on the sending screen of a small window cancels the send", async ({ app, api }) => {
  api.on("GET /local/people", { json: [], delayMs: 4000 });
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open();
  await app.page.locator(".sb-sidebar").click();
  await app.root.locator(".tree-main").filter({ hasText: "List people" }).click();
  await app.root.getByRole("button", { name: "Send", exact: true }).click();
  await expect(app.root.getByText("Sending request…")).toBeVisible();
  await app.page.waitForTimeout(600);
  await app.shot("cancel-900");
  await app.root.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(app.root.getByText("You cancelled this request.")).toBeVisible();
});
