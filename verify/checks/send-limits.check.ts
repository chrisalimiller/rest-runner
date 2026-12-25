import { expect, request, saved, test } from "../check";

const people = (...items: Parameters<typeof request>[]) => [{ id: "c", name: "People", items: items.map((args) => saved(request(...args))) }];

test("closing Settings keeps a typed time limit, or says why it cannot", async ({ app }) => {
  await app.open();
  const open = () => app.page.getByRole("button", { name: "Settings and about" }).click();
  const limit = app.page.getByLabel("Request time limit (seconds)");
  await open();
  await limit.fill("7");
  await app.page.keyboard.press("Escape");
  await expect(limit).toHaveCount(0);
  expect(await app.stored("request-timeout-seconds")).toBe(7);

  await open();
  await limit.fill("-1");
  await app.page.keyboard.press("Escape");
  await expect(app.page.getByRole("alert").filter({ hasText: "Enter a whole number from 0 to" })).toBeVisible();
  await expect(limit).toBeVisible();
  expect(await app.stored("request-timeout-seconds")).toBe(7);
  await app.shot("limit-refused");
});

test("a refused Settings close brings the invalid time limit into view", async ({ app }) => {
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open();
  await app.page.getByRole("button", { name: "Settings and about" }).click();
  const settings = app.page.getByRole("dialog", { name: "Settings" });
  const limit = settings.getByLabel("Request time limit (seconds)");
  await limit.fill("");
  await settings.getByRole("button", { name: "Keyboard shortcuts" }).click();
  await settings.getByRole("button", { name: "Close", exact: true }).last().click();
  const error = settings.getByRole("alert").filter({ hasText: "Enter a whole number from 0 to" });
  await expect(error).toBeVisible();
  await app.shot("limit-refused-from-shortcuts");
  await expect.soft(limit).toBeFocused();
  await expect.soft(error).toBeInViewport();

  await limit.fill("");
  await settings.getByRole("button", { name: "Close", exact: true }).last().click();
  await expect(limit).toBeFocused();
});

test("a send over the time limit ends, names the limit, and the next one works", async ({ app, api }) => {
  let slow = true;
  api.on("GET /local/people", () => (slow ? { json: [], delayMs: 5000 } : { json: [{ name: "Ada Example" }] }));
  await app.open({ more: { "request-timeout-seconds": 1 } });
  await app.page.getByText("List people", { exact: true }).click();
  const send = app.root.getByRole("button", { name: /^Send/ });
  await send.click();
  await expect(app.root.locator(".error-title")).toHaveText("The request timed out after 1 second.");
  slow = false;
  await send.click();
  await expect(app.root.getByText("Ada Example").first()).toBeVisible();
});

test("waiting for a free slot does not use up a row's time limit", async ({ app, api }) => {
  const ids = ["1", "2", "3", "4", "5", "6", "7", "8"];
  for (const id of ids) api.on(`GET /local/people/${id}`, { json: {}, delayMs: 1300 });
  await app.open({ more: { "request-timeout-seconds": 2, "batch-options": { concurrency: 8, delayMs: 0, stopOnFailure: false, httpErrorsFail: true } } });
  await app.page.getByText("Get person", { exact: true }).click();
  await app.command("Run with CSV");
  await app.root.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from(["id", ...ids].join("\n")) });
  await app.root.getByRole("button", { name: "Run 8 requests" }).click();
  await expect(app.root.getByText("Finished").first()).toBeVisible();
  // Four go out at once, so the last four answer 2.6 s after Run.
  await expect(app.root.locator(".batch-tile").filter({ hasText: "Passed" }).locator("strong")).toHaveText("8");
});

test("a request that was never sent does not blame the server, now or from history", async ({ app, api }) => {
  await app.open({ collections: people(["ask", "{{baseUrl}}/graphql", { name: "Ask", method: "POST", bodyMode: "graphql", body: "{ people { name } }", graphqlVariables: '{"id": ' }]) });
  await app.page.getByText("Ask", { exact: true }).click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  const box = app.root.locator(".error-box");
  await expect(box).toContainText("GraphQL variables are not valid JSON.");
  await expect(box).not.toContainText("server is reachable");

  await app.root.getByRole("button", { name: "More actions" }).click();
  const copy = app.page.getByRole("menuitem", { name: "Copy as cURL (Bash)" });
  await expect(copy).toBeDisabled();
  await expect(copy).toHaveAttribute("title", "GraphQL variables are not valid JSON.");
  await app.page.keyboard.press("Escape");

  await app.start();
  await app.root.getByRole("combobox", { name: "Earlier sends of this request" }).click();
  await app.root.getByRole("option", { name: /ERR/ }).click();
  await expect(box).toContainText("GraphQL variables are not valid JSON.");
  await expect(box).not.toContainText("server is reachable");
  await app.shot("not-sent-from-history");
  expect(api.calls).toEqual([]);
});

test("Stop during the post-response script keeps the answer and does not call it a failure", async ({ app, api }) => {
  api.on("GET /local/people", { json: [{ name: "Ada Example" }] });
  await app.open({ collections: people(["list", "{{baseUrl}}/people", { name: "List people", postScript: "while (true) {}" }]) });
  await app.page.getByText("List people", { exact: true }).click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await expect.poll(() => api.calls).toEqual(["GET /local/people"]);
  await app.page.waitForTimeout(700); // The answer is in and its script is running. Nothing on screen says so.
  await app.root.getByRole("button", { name: /^(Cancel|Stop)/ }).first().click();
  await expect(app.root.getByText(/200\s*OK/).first()).toBeVisible();
  await expect(app.root.getByText("Ada Example").first()).toBeVisible();
  await app.root.getByRole("tab", { name: /Scripts/ }).last().click();
  await expect(app.root.getByText("Post-response script stopped.")).toBeVisible();
  await expect(app.root.getByText("script error")).toHaveCount(0);
  await app.shot("stopped-script");
});
