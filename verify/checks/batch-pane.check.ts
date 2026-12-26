import type { Locator } from "@playwright/test";
import { expect, request, saved, test } from "../check";

const csv = (name: string, rows: string[]) => ({ name, mimeType: "text/csv", buffer: Buffer.from(["id", ...rows].join("\n")) });
const ten = Array.from({ length: 10 }, (_, i) => String(i + 1));
const get = saved(request("get", "{{baseUrl}}/people/{{id}}", { name: "Get person" }));
const collections = [{ id: "c", name: "People", items: [get] }];
const height = async (part: Locator) => (await part.boundingBox())!.height;

for (const [width, tall] of [[900, 600], [1280, 850]])
  test(`results and Run both keep their room at ${width}x${tall}`, async ({ app, api }) => {
    for (const id of ten) api.on(`GET /local/people/${id}`, id === "10" ? { status: 500, json: { error: "down" } } : { json: { id } });
    await app.open({ collections });
    await app.page.getByText("Get person", { exact: true }).click();
    // The sidebar with the requests folds away in the small window.
    await app.page.setViewportSize({ width, height: tall });
    await app.command("Run with CSV");
    await app.root.locator(".batch input[type=file]").setInputFiles(csv("people.csv", ten));
    await app.root.getByRole("button", { name: "Run 10 requests" }).click();
    await expect(app.root.getByText("Finished").first()).toBeVisible();
    await expect(app.root.getByRole("button", { name: "Open in run explorer" })).toBeAttached();
    await app.shot(`finished-${width}x${tall}`);

    // The folded request leaves the whole height to the batch, also where the panes stack.
    const inspector = app.root.locator(".inspector");
    expect(Math.abs((await height(inspector)) - (await height(app.root.locator(".response-col"))))).toBeLessThan(2);
    // Run stays put: only the part above it scrolls.
    const run = app.root.getByRole("button", { name: "Run 10 requests" });
    await expect(run).toBeInViewport({ ratio: 1 });
    expect(await app.root.locator(".batch").evaluate((e) => e.scrollHeight - e.clientHeight), "the pane itself does not scroll").toBeLessThanOrEqual(1);

    const list = app.root.locator(".results-scroll");
    const last = list.getByRole("row").last();
    await last.click();
    await expect(last).toBeInViewport({ ratio: 0.9 });
    await expect(app.root.locator(".result-detail")).toContainText("Row 10");
    expect(await height(list), "several rows fit in the list").toBeGreaterThan(130);
    await expect(run).toBeInViewport({ ratio: 1 });
    for (const part of [app.page.locator("html"), app.root.locator(".batch-scroll")])
      expect(await part.evaluate((e) => e.scrollWidth - e.clientWidth), "no sideways scroll").toBeLessThanOrEqual(0);
    await app.shot(`last-row-${width}x${tall}`);
  });

test("a row that cannot be prepared is not sent, says why everywhere, and the others go on", async ({ app, api }) => {
  api.on("POST /local/graphql", { json: { data: {} } });
  const query = saved(request("ask", "{{baseUrl}}/graphql", { name: "Ask", method: "POST", bodyMode: "graphql", body: "query($id: Int) { person(id: $id) { name } }", graphqlVariables: '{"id": {{id}}}' }));
  await app.open({ collections: [{ id: "c", name: "People", items: [query] }] });
  await app.page.getByText("Ask", { exact: true }).click();
  await app.command("Run with CSV");
  await app.root.locator(".batch input[type=file]").setInputFiles(csv("people.csv", ["1", "oops", "3"]));
  await app.root.getByRole("button", { name: "Run 3 requests" }).click();
  await expect(app.root.getByText("Finished").first()).toBeVisible();
  expect(api.calls).toHaveLength(2);

  await app.root.locator(".results-scroll").getByRole("row").filter({ hasText: "Not sent" }).click();
  const detail = app.root.locator(".result-detail");
  await expect(detail).toContainText("Not sent: GraphQL variables are not valid JSON.");
  await expect(detail).not.toContainText("Nothing unusual");
  await expect(app.root.getByRole("button", { name: /Re-run 1 failed/ })).toBeEnabled();
  await app.shot("not-sent-row");

  await app.root.getByRole("button", { name: "Open in run explorer" }).click();
  await expect(app.root.locator(".stat").first()).toHaveText(/2 \/ 3\s*sent · 1 not sent/);
  await expect(app.root.getByRole("button", { name: "Not sent × 1" })).toBeVisible();
  await app.root.getByRole("button", { name: /Show run log/ }).click();
  await expect(app.root.locator(".run-log")).toContainText("Some rows could not be sent.");
  await expect(app.root.locator(".run-log")).toContainText("Finished: 2 of 3 sent, 2 passed, 1 failed.");
  await app.shot("not-sent-explorer");
});

test("a changed file starts over once, and the original contents bring their rows and marks back", async ({ app, api }) => {
  for (const id of ten) api.on(`GET /local/people/${id}`, { json: { id } });
  // A selection saved by 0.3.10 is stored by file name.
  await app.open({ collections, more: { "batch-selection": { "people.csv": { rows: 5, ranges: [[0, 0]] } } } });
  await app.page.getByText("Get person", { exact: true }).click();
  await app.command("Run with CSV");
  const file = app.root.locator(".batch input[type=file]");
  const pick = (rows: string[]) => file.setInputFiles(csv("people.csv", rows));
  const notice = app.root.getByText("people.csv changed.");
  const run = (n: number) => app.root.getByRole("button", { name: `Run ${n} request${n === 1 ? "" : "s"}` });
  const original = ["1", "2", "3", "4", "5"];

  await pick(original);
  await expect(notice).toHaveText("people.csv changed. The previous selection was cleared. All rows are selected.");
  await expect(run(5)).toBeVisible();
  await pick(original);
  await expect(notice).toHaveCount(0);

  for (const n of [1, 2, 3]) await app.root.getByLabel(`Select row ${n}`, { exact: true }).uncheck();
  await run(2).click();
  await expect(app.root.getByText("Finished").first()).toBeVisible();
  expect([...api.calls].sort()).toEqual(["GET /local/people/4", "GET /local/people/5"]);

  await pick(["1", "2", "3", "4", "6"]);
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("All rows are selected.");
  await expect(run(5)).toBeVisible();
  await expect(app.root.getByText("Last run:")).toHaveCount(0);
  await app.root.getByLabel("Select row 1", { exact: true }).uncheck();
  await expect(notice).toHaveText("people.csv changed. The previous selection was cleared.");
  await app.shot("changed-file");

  await pick(original);
  await expect(notice).toHaveCount(0);
  await expect(run(2)).toBeVisible();
  await expect(app.root.getByText("Last run: 2 passed, 0 failed, 3 not run")).toBeVisible();
});

test("a retry says what it sends, and sends the request the run started with", async ({ app, api }) => {
  api.on("GET /local/people/1", { status: 500, json: {} });
  api.on("GET /production/people/1", { json: {} });
  await app.open({ collections });
  await app.page.getByText("Get person", { exact: true }).click();
  await app.command("Run with CSV");
  await app.root.locator(".batch input[type=file]").setInputFiles(csv("people.csv", ["1"]));
  await app.root.getByRole("button", { name: "Run 1 request" }).click();
  await expect(app.root.getByText("Finished").first()).toBeVisible();
  const start = "Sends the failed rows again with the request, row values, and options from the start of this run.";
  await expect(app.root.locator(".retry-note")).toHaveText(`${start} Uses the current environment (Local) and script variables.`);

  await app.page.locator(".env-picker-btn:visible").click();
  await app.page.getByRole("option", { name: /Production/ }).click();
  const changed = `${start} Uses the current script variables and environment (now Production, previously Local).`;
  await expect(app.root.locator(".retry-note")).toHaveText(changed);
  await app.root.getByRole("button", { name: /Re-run 1 failed/ }).click();
  const question = app.page.getByRole("dialog").or(app.page.getByRole("alertdialog"));
  await expect(question).toContainText(changed);
  await app.shot("retry-question");
  expect(api.calls).toEqual(["GET /local/people/1"]);
  await question.getByRole("button", { name: /Run 1 failed request again/ }).click();
  await expect.poll(() => api.calls).toEqual(["GET /local/people/1", "GET /production/people/1"]);
});
