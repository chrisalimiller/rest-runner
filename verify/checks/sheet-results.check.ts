// What came back for rows: what a person sees, keeps in view and can do with it. It holds what "Batch run" promised.
import { collections, environments, expect, request, saved, test, type Api, type App, type Seed } from "../check";
import { addRows, cell, count, csvFile, ended, grid, openAnswer, openReport, panel, row, rows, sendRows, verdict } from "../sheet";

const TEN = Array.from({ length: 10 }, (_, i) => i + 1);
const ids = (list: readonly (number | string)[], name = "people.csv") => csvFile(`id\n${list.join("\n")}\n`, name);
const people = (api: Api, bad: readonly number[] = [], delayMs = 0) => {
  for (const id of TEN) api.on(`GET /local/people/${id}`, { status: bad.includes(id) ? 500 : 200, json: { id, label: `Sample ${id}` }, headers: { "x-sample": "example" }, delayMs });
};
async function open(app: App, seed: Seed = {}, name = "Get person") {
  await app.open(seed);
  await app.openItem(name);
  await expect(app.page.locator(".side-scrim")).toHaveCount(0);
}
const failedOnly = async (app: App, item: string) => {
  await app.page.locator(".rs-tools").getByRole("button", { name: /^Show:/ }).click();
  await app.page.getByRole("menuitem", { name: item }).or(app.page.getByRole("menuitemradio", { name: item })).click();
};

for (const [width, height] of [[900, 600], [1280, 850]])
  test(`the rows have the room, and Send and the last row stay in reach at ${width}x${height}`, async ({ app, api }) => {
    people(api, [10]);
    await app.page.setViewportSize({ width, height });
    await open(app);
    await addRows(app, ids(TEN));
    await sendRows(app).click();
    await ended(app);
    await expect(sendRows(app)).toBeInViewport({ ratio: 1 });
    expect((await grid(app).boundingBox())!.height, "most of the window, beside one line for where the request is used").toBeGreaterThan(height * 0.5);
    // Row 10 failed and opened. The rows on screen did not move for it.
    await expect(row(app, 1)).toBeInViewport({ ratio: 1 });
    await grid(app).focus();
    await app.page.keyboard.press("Control+End");
    await app.page.keyboard.press("ArrowUp");
    await expect(row(app, 10)).toBeInViewport({ ratio: 0.9 });
    await expect(panel(app, 10)).toContainText("Sample 10");
    await expect(sendRows(app)).toBeInViewport({ ratio: 1 });
    expect(await app.page.evaluate(() => document.documentElement.scrollWidth - innerWidth), "no sideways scroll").toBeLessThanOrEqual(0);
    await app.shot(`last-row-${width}`);
    // Closed, many rows are to be seen, and each cell can be typed in at once.
    await failedOnly(app, "Close all rows");
    await grid(app).focus();
    await app.page.keyboard.press("Control+Home");
    for (const n of [1, 2, 3, 4, 5, 6]) await expect(row(app, n)).toBeInViewport({ ratio: 1 });
  });

test("opening a row and its notices leaves Send and the buttons above the rows where they were", async ({ app, api }) => {
  people(api);
  await open(app);
  await addRows(app, ids(TEN));
  const where = async () => [(await sendRows(app).boundingBox())!, (await grid(app).boundingBox())!].map((box) => [Math.round(box.x), Math.round(box.y)]);
  const before = await where();
  // A row that was not sent shows what would be sent, with the keyboard too.
  await cell(app, 1, "1").click();
  await expect(panel(app, 1)).toContainText("Will be sent");
  await expect(panel(app, 1).getByLabel("Sent")).toContainText("GET http://api.example.test/local/people/1");
  await expect(panel(app, 1)).toContainText("Not sent yet.");
  expect(await where()).toEqual(before);
  await panel(app, 1).getByRole("button", { name: "Close row 1" }).click();
  await grid(app).focus();
  await app.page.keyboard.press("Enter");
  await expect(app.page.locator(".rs-panel-cell:focus")).toHaveCount(1);
  expect(await where()).toEqual(before);
  await sendRows(app).click();
  await ended(app);
  expect(await where()).toEqual(before);
  expect(api.calls).toHaveLength(10);
});

for (const theme of ["light", "dark"] as const)
  test(`the bar above the rows is drawn in shares of what passed and failed, in ${theme}`, async ({ app, api }) => {
    people(api, [3, 10]);
    api.on("GET /local/people/10", { status: 500, json: {}, delayMs: 2500 });
    await open(app, { theme, more: { "batch-options": { concurrency: 10 } } });
    await addRows(app, ids(TEN));
    await sendRows(app).click();
    const bar = app.root.getByRole("progressbar", { name: "Rows sent" });
    const parts = () =>
      bar.evaluate((track) =>
        [...track.children].map((part) => {
          const probe = part.appendChild(document.createElement("span"));
          const named = ["ok", "bad"].find((name) => ((probe.style.color = `var(--${name})`), getComputedStyle(probe).color === getComputedStyle(part).backgroundColor));
          probe.remove();
          return { share: Math.round((100 * part.getBoundingClientRect().width) / track.getBoundingClientRect().width), color: named };
        }),
      );
    await expect(bar).toHaveAttribute("aria-valuetext", "8 passed, 1 failed, of 10");
    await expect(count(app)).toHaveText("9 of 10 rows sent");
    await expect.poll(parts).toEqual([{ share: 80, color: "ok" }, { share: 10, color: "bad" }]);
    await app.shot(`running-${theme}`);
    await ended(app);
    await expect(bar).toHaveAttribute("aria-valuetext", "8 passed, 2 failed, of 10");
    await expect.poll(parts).toEqual([{ share: 80, color: "ok" }, { share: 20, color: "bad" }]);
  });

test("another tab and a smaller window during a run, then Stop: the share that was not sent stays empty", async ({ app, api }) => {
  await app.page.setViewportSize({ width: 1280, height: 850 });
  for (const id of TEN) api.on(`GET /local/people/${id}`, { status: id === 2 ? 500 : 200, json: { id }, delayMs: id > 4 ? 5000 : 0 });
  await open(app, { more: { "batch-options": { concurrency: 1 } } });
  await addRows(app, ids(TEN));
  await sendRows(app).click();
  await expect.poll(() => api.calls.length).toBe(5);
  await app.openItem("List people");
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.openItem("Get person");
  await expect(app.page.locator(".side-scrim")).toHaveCount(0);
  await expect(sendRows(app)).toHaveAccessibleName("Stop");
  await sendRows(app).click();
  await expect(count(app)).toHaveText("3 of 10 passed");
  await expect(app.root.locator(".rs-tools")).toContainText("6 not sent");
  await expect(app.root.getByRole("progressbar", { name: "Rows sent" })).toHaveAttribute("aria-valuetext", "3 passed, 1 failed, of 10");
  await expect(row(app, 1)).toBeInViewport({ ratio: 1 });
});

test("a row that cannot be prepared is not sent, says why everywhere, and the others go on", async ({ app, api }) => {
  api.on("POST /local/graphql", { json: { data: {} } });
  const query = saved(request("ask", "{{baseUrl}}/graphql", { name: "Ask", method: "POST", bodyMode: "graphql", body: "query($id: Int) { person(id: $id) { name } }", graphqlVariables: '{"id": {{id}}}' }));
  await open(app, { collections: [{ ...collections[0], items: [query] }] }, "Ask");
  await addRows(app, ids([1, "oops", 3]));
  await openAnswerOf(app, 2);
  await expect(panel(app, 2)).toContainText("It cannot be sent: GraphQL variables are not valid JSON.");
  await sendRows(app).click();
  await expect(count(app)).toHaveText("2 of 3 passed");
  expect(api.calls).toHaveLength(2);
  await expect(row(app, 2).locator(".rs-status")).toHaveText("Not sent");
  await expect(verdict(app, 2)).toHaveText("Not sent: GraphQL variables are not valid JSON.");
  await expect(panel(app, 2)).toContainText("GraphQL variables are not valid JSON.");
  await expect(app.root.getByRole("button", { name: "Send 1 failed row again" })).toHaveAttribute("aria-disabled", "false");
  await openReport(app);
  await expect(app.root.locator(".stat").first()).toHaveText(/2 \/ 3\s*sent · 1 not sent/);
  await expect(app.root.getByRole("button", { name: "Not sent × 1" })).toBeVisible();
  await app.root.getByRole("button", { name: /Show run log/ }).click();
  await expect(app.root.locator(".run-log")).toContainText("Finished: 2 of 3 sent, 2 passed, 1 failed.");
});
async function openAnswerOf(app: App, n: number) {
  await row(app, n).locator(".rs-status").click();
  await expect(panel(app, n)).toBeVisible();
}

test("a stopped run does not call a row unsent when the server got it", async ({ app, api }) => {
  api.on("POST /local/orders/1", { json: {} });
  for (const n of [2, 3, 4]) api.on(`POST /local/orders/${n}`, { json: {}, delayMs: 4000 });
  await open(app, { collections: [{ id: "c", name: "Orders", items: [saved(request("o", "{{baseUrl}}/orders/{{id}}", { name: "Create order", method: "POST", bodyMode: "json", body: "{}" }))] }], more: { "batch-options": { concurrency: 3 } } }, "Create order");
  await addRows(app, ids([1, 2, 3, 4, 5, 6], "orders.csv"));
  await sendRows(app).click();
  await expect.poll(() => api.calls.length).toBe(4);
  await expect(verdict(app, 1)).toHaveText("Passed");
  await sendRows(app).click();
  await ended(app);
  await openReport(app);
  await expect(app.root.locator(".stat").first()).not.toContainText("not sent");
  await app.root.getByRole("button", { name: /Show run log/ }).click();
  await expect(app.root.locator(".run-log")).toContainText("Stopped by you.");
  // Compared with a run of all six, the rows without a result say so.
  for (const n of [2, 3, 4, 5, 6]) api.on(`POST /local/orders/${n}`, { json: {} });
  await app.root.getByRole("button", { name: /Back to request/ }).click();
  await sendRows(app).click();
  await expect(count(app)).toHaveText("6 of 6 passed");
  await openReport(app);
  await app.root.getByRole("button", { name: /Compare with/ }).click();
  const comparison = app.root.getByRole("region", { name: "Compare runs" });
  await comparison.getByRole("row").filter({ hasText: "New row" }).first().click();
  await expect(comparison.locator('[aria-label="Baseline run"]')).toContainText("No result was recorded for this row in the baseline run.");
});

test("rows with the same URL show what differs, and never a secret", async ({ app, api }) => {
  const target = saved(request("body", "{{baseUrl}}/people?key={{tok}}", { name: "Body only", method: "POST", bodyMode: "json", body: '{"name":"{{name}}"}' }));
  const local = { ...environments[0], vars: [...environments[0].vars, { id: "tok", key: "tok", value: "synthetic-secret-value", enabled: true, secret: true }] };
  api.on("POST /local/people", { json: {} });
  await open(app, { environments: [local], collections: [{ ...collections[0], items: [target] }] }, "Body only");
  await addRows(app, csvFile("name,copy\nAda,synthetic-secret-value\nGrace,x\n"));
  const html = () => app.root.locator(".rs").evaluate((el) => el.outerHTML);
  expect(await html(), "before it is sent").not.toContain("synthetic-secret-value");
  await openAnswerOf(app, 1);
  expect(await html(), "what would be sent").not.toContain("synthetic-secret-value");
  await sendRows(app).click();
  await expect(count(app)).toHaveText("2 of 2 passed");
  await expect(rows(app).locator(".rs-first")).toHaveText(["Ada", "Grace"]);
  await expect(panel(app, 1).getByLabel("Sent")).toContainText('"name":"Ada"');
  expect(await html(), "what was sent").not.toContain("synthetic-secret-value");
});

test("results from another environment say so, and the failed rows ask before production", async ({ app, api }) => {
  api.on("GET /local/people/1", { status: 500, json: {} });
  api.on("GET /production/people/1", { json: {} });
  await open(app);
  await addRows(app, ids([1]));
  await sendRows(app).click();
  await ended(app);
  await app.page.locator(".env-picker-btn:visible").click();
  await app.page.getByRole("option", { name: /Production/ }).click();
  await expect(app.root.locator(".rs-tools")).toContainText("sent to Local");
  await expect(sendRows(app)).toHaveText("Send 1 row to Production");
  await app.root.getByRole("button", { name: "Send 1 failed row again" }).click();
  const question = app.page.getByRole("dialog", { name: /Send 1 failed row of .Get person. to Production/ });
  await expect(question).toBeVisible();
  expect(api.calls).toEqual(["GET /local/people/1"]);
  await question.getByRole("button", { name: /^Send 1 failed row/ }).click();
  await expect.poll(() => api.calls).toEqual(["GET /local/people/1", "GET /production/people/1"]);
  await expect(count(app)).toHaveText("1 of 1 passed");
  await expect(app.root.locator(".rs-tools")).not.toContainText("sent to");
});

test("Details shows all of an answer: its headers and notes, and the report keeps the row numbers", async ({ app, api }) => {
  people(api, [3]);
  await open(app);
  await addRows(app, ids(TEN));
  await sendRows(app).click();
  await ended(app);
  await panel(app, 3).getByRole("button", { name: "Details" }).click();
  const detail = app.page.getByRole("dialog", { name: "Row 3" });
  await expect(detail.getByRole("button", { name: "Notes", exact: true })).toHaveCSS("white-space", "nowrap");
  await detail.getByRole("button", { name: /^Headers [1-9][0-9]*$/ }).click();
  await expect(detail.getByText("x-sample", { exact: true })).toBeVisible();
  await app.shot("details");
  await app.page.keyboard.press("Escape");
  await expect(detail).toHaveCount(0);
  await openReport(app);
  const failed = app.root.locator(".run-explorer tbody tr.failed").first();
  await failed.click();
  await expect(app.root.getByText("HTTP 500 counted as a failure.", { exact: true })).toBeVisible();
  await expect(failed.getByRole("cell").first()).toHaveText("3");
});

test("one row, no answer, all failed: each says what happened", async ({ app, api }) => {
  await open(app);
  await addRows(app, ids([1]));
  await expect(sendRows(app)).toHaveText("Send 1 row");
  api.on("GET /local/people/1", { status: 204, body: "" });
  await sendRows(app).click();
  await expect(count(app)).toHaveText("1 of 1 passed");
  await expect(await openAnswer(app, 1)).toContainText("The answer has no body.");
  // No server is there.
  await app.page.route("http://api.example.test/**", (route) => route.abort());
  await app.page.locator(".rs-file").setInputFiles(ids([1, 2, 3]));
  await app.page.getByRole("button", { name: "Replace the 1 row" }).click();
  await sendRows(app).click();
  await expect(count(app)).toHaveText("0 of 3 passed");
  await expect(app.root.getByRole("button", { name: "Send 3 failed rows again" })).toBeVisible();
  for (const n of [1, 2, 3]) await expect(row(app, n)).toHaveClass(/failed/);
  await app.shot("all-failed");
});

test("the columns and options of Batch run come with the first rows", async ({ app, api }) => {
  people(api);
  await open(app, { more: { "batch-options": { concurrency: 3, delayMs: 100, stopOnFailure: true, httpErrorsFail: false }, "batch-captures": [["get-person", [{ id: "r1", label: "Label", path: "$.label" }]]] } });
  await addRows(app, ids([1, 2]));
  await expect(app.root.locator(".rs-foot")).toContainText("3 at a time · 100 ms between requests · stop at the first failure");
  await expect(grid(app).getByRole("columnheader").last()).toHaveText("Check: any answer");
  await sendRows(app).click();
  await expect(count(app)).toHaveText("2 of 2 passed");
  await expect(rows(app).locator(".rs-pick")).toHaveText(["Sample 1", "Sample 2"]);
});
