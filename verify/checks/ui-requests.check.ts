import { expect, test } from "../check";
import { API, collections, environments, request, saved } from "../data";

test.beforeEach(async ({ app }) => {
  await app.page.setViewportSize({ width: 1280, height: 850 });
});

test("U35 uses the short URL placeholder", async ({ app }) => {
  await app.open();
  await app.shot("U35");
  await expect(app.root.getByRole("textbox", { name: "URL" })).toHaveAttribute("placeholder", "https://api.example.com/users");
});

test("R09 makes Batch run available before any send", async ({ app }) => {
  await app.open();
  await app.shot("R09");
  await expect(app.root.getByRole("tab", { name: "Batch run", exact: true })).toBeVisible();
});

for (const theme of ["dark", "light"] as const) {
  test(`U39 uses the static runner in the empty response in ${theme}`, async ({ app }) => {
    await app.open({ theme });
    await app.shot(theme === "dark" ? "U39" : "U39-light");
    await expect(app.root.locator(".response-body.state .runner:not(.live)")).toBeVisible();
  });
}

test("U38 omits the empty icon gutter in More actions", async ({ app }) => {
  await app.open();
  await app.root.getByRole("button", { name: "More actions", exact: true }).click();
  await app.shot("U38");
  await expect(app.root.getByRole("menu", { name: "More actions" }).locator(".overflow-icon")).toHaveCount(0);
});

for (const theme of ["dark", "light"] as const) {
  test(`R18-U23 draws one URL focus ring in ${theme}`, async ({ app }) => {
    await app.open({ theme });
    const url = app.root.getByRole("textbox", { name: "URL" });
    await url.focus();
    await app.shot(theme === "dark" ? "R18-U23" : "R18-U23-light");
    await expect(url).toHaveCSS("box-shadow", "none");
    await expect(app.root.locator(".url-bar")).not.toHaveCSS("box-shadow", "none");
  });
}

test("R01-U03 leaves the script editor usable at minimum window size", async ({ app }) => {
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open();
  await app.root.getByRole("tab", { name: "Scripts", exact: true }).click();
  await app.shot("R01-U03");
  // Only what can be seen counts: a tall editor behind a clipping pane is no use.
  const visible = await app.root.locator("#request-panel .code-editor-frame").evaluate((frame) => {
    let { top, bottom } = frame.getBoundingClientRect();
    bottom = Math.min(bottom, window.innerHeight);
    for (let el = frame.parentElement; el; el = el.parentElement) {
      if (getComputedStyle(el).overflowY === "visible") continue;
      const box = el.getBoundingClientRect();
      top = Math.max(top, box.top);
      bottom = Math.min(bottom, box.bottom);
    }
    return bottom - top;
  });
  expect(visible).toBeGreaterThan(140);
  await app.root.getByRole("tab", { name: "Response", exact: true }).click();
  await expect(app.root.locator(".response-body.state")).toBeVisible();
  await expect(app.root.getByRole("tab", { name: "Batch run", exact: true })).toBeVisible();
  await app.root.getByRole("tab", { name: "Request", exact: true }).click();
  await app.command("Run with CSV");
  await expect(app.root.getByRole("tab", { name: "Batch run", exact: true })).toHaveAttribute("aria-selected", "true");
});

test("U22 shows Unsaved changes once", async ({ app }) => {
  await app.open();
  await app.page.getByText("List people", { exact: true }).click();
  await app.root.getByRole("textbox", { name: "URL" }).fill(`${API}/local/changed`);
  await app.shot("U22");
  await expect(app.root.getByText("Unsaved changes", { exact: true })).toHaveCount(1);
});

test("R19 discards only the target draft and restores it from another tab", async ({ app }) => {
  await app.open();
  const url = app.root.getByRole("textbox", { name: "URL" });
  await app.page.getByText("List people", { exact: true }).click();
  await url.fill(`${API}/local/first-edit`);
  await app.page.getByText("Add person", { exact: true }).click();
  await url.fill(`${API}/local/second-edit`);
  await app.root.getByRole("button", { name: /^Discard changes/ }).click();
  await app.shot("R19");
  await expect(url).toHaveValue("{{baseUrl}}/people");
  await app.root.locator(".tree-main").filter({ hasText: "List people" }).click();
  await expect(url).toHaveValue(`${API}/local/first-edit`);
  await app.page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(url).toHaveValue(`${API}/local/first-edit`);
  await app.root.locator(".tree-main").filter({ hasText: "Add person" }).click();
  await expect(url).toHaveValue(`${API}/local/second-edit`);
});

test("R07 navigates and expands the collection tree with arrows", async ({ app }) => {
  await app.open();
  const collection = app.root.locator(".tree-main").filter({ hasText: "People" }).first();
  await collection.focus();
  if (await collection.getAttribute("aria-expanded") === "false") await collection.click();
  await collection.press("ArrowDown");
  await app.shot("R07");
  const tree = app.root.getByRole("tree");
  await expect(tree.getByRole("treeitem", { name: /Get person/ })).toBeFocused();
  await app.page.keyboard.press("ArrowLeft");
  await expect(tree.getByRole("treeitem", { name: /^People/ })).toBeFocused();
  await app.page.keyboard.press("ArrowLeft");
  await expect(tree.getByRole("treeitem", { name: /Get person/ })).toHaveCount(0);
  await app.page.keyboard.press("ArrowRight");
  await expect(tree.getByRole("treeitem", { name: /Get person/ })).toBeVisible();
});

for (const theme of ["dark", "light"] as const) {
  test("U04 marks only supplied CSV columns and preserves the single Send warning in " + theme, async ({ app }) => {
    await app.open({ theme });
    await app.page.getByText("Get person", { exact: true }).click();
    await app.command("Run with CSV");
    const csv = app.root.locator(".batch input[type=file]");
    await csv.setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2\n") });
    await expect(app.root.getByRole("button", { name: "Run 2 requests" })).toBeVisible();
    const warning = app.root.locator(".unfilled-dot");
    try {
      await expect(warning).toHaveCount(0);
    } finally {
      await app.shot(theme === "dark" ? "U04" : "U04-light");
    }
    await expect(app.root.getByRole("button", { name: "Send", exact: true })).toHaveAttribute("title", /Single send.*id/);
    await expect(app.page.getByRole("button", { name: "Variables", exact: true })).toBeVisible();
    await app.root.getByRole("tab", { name: "Response", exact: true }).click();
    await expect(warning).toBeVisible();
    await app.root.getByRole("tab", { name: "Batch run", exact: true }).click();
    await expect(warning).toHaveCount(0);
    await csv.setInputFiles({ name: "unrelated.csv", mimeType: "text/csv", buffer: Buffer.from("unused\na\n") });
    await expect(warning).toBeVisible();
  });
}

test("U09 includes the dispatched path and query in history", async ({ app, api }) => {
  api.on("GET /local/people", { json: [] });
  await app.open();
  await app.page.getByText("List people", { exact: true }).click();
  await app.root.getByRole("textbox", { name: "URL" }).fill("{{baseUrl}}/people?view=short");
  await app.root.getByRole("button", { name: "Send", exact: true }).click();
  await expect(app.root.locator(".hero-code")).toHaveText("200");
  await app.root.getByRole("tab", { name: "History", exact: true }).click();
  await app.shot("U09");
  await expect(app.root.locator(".hist-row").getByText("/local/people?view=short", { exact: true })).toBeVisible();
});

test("R11 shows the prepared method and URL in the production dialog", async ({ app }) => {
  const target = saved(request("production-request", "{{baseUrl}}/people", {
    name: "Review target", method: "POST", params: [{ id: "view", key: "view", value: "short", enabled: true }],
  }));
  await app.open({ environment: "production", collections: [{ ...collections[0], items: [target] }] });
  await app.page.getByText("Review target", { exact: true }).click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await app.shot("R11");
  await expect(app.page.getByRole("dialog")).toContainText(`POST ${API}/production/people?view=short`);
});

test("U40 keeps the moving runner inside Cancel and left of the label", async ({ app, api }) => {
  api.on("GET /local/people", { json: [], delayMs: 3000 });
  await app.open();
  await app.page.getByText("List people", { exact: true }).click();
  await app.root.getByRole("button", { name: "Send", exact: true }).click();
  const cancel = app.root.getByRole("button", { name: "Cancel", exact: true });
  await expect(cancel).toBeVisible();
  await app.shot("U40");
  const button = (await cancel.boundingBox())!;
  const runner = (await cancel.locator(".runner").boundingBox())!;
  const label = (await cancel.getByText("Cancel", { exact: true }).boundingBox())!;
  expect(runner.x).toBeGreaterThanOrEqual(button.x);
  expect(runner.y).toBeGreaterThanOrEqual(button.y);
  expect(runner.x + runner.width).toBeLessThanOrEqual(label.x);
  expect(runner.y + runner.height).toBeLessThanOrEqual(button.y + button.height);
});

for (const { width, height, theme, shot } of [
  { width: 900, height: 600, theme: "dark", shot: "R03-U11-900" },
  { width: 1280, height: 850, theme: "dark", shot: "R03-U11" },
  { width: 1280, height: 850, theme: "light", shot: "R03-U11-light" },
  { width: 1440, height: 900, theme: "dark", shot: "R03-U11-1440" },
] as const) {
  test(`R03-U11 keeps response metadata readable at ${width} x ${height} in ${theme}`, async ({ app, api }) => {
    await app.page.setViewportSize({ width, height });
    const name = "Sample Integration Environment";
    api.on("GET /local/people/%7B%7Bid%7D%7D", { json: { result: "sample response with a measured body" } });
    await app.open({ theme, environments: [{ ...environments[0], name }] });
    await app.root.getByRole("textbox", { name: "URL" }).fill("{{baseUrl}}/people/{{id}}");
    await app.root.getByRole("button", { name: "Send", exact: true }).click();
    const compact = app.root.getByRole("tablist", { name: "Request and results" });
    if (await compact.isVisible()) await compact.getByRole("tab", { name: "Response", exact: true }).click();
    const field = app.root.locator(".status-field");
    await expect(field.locator(".unfilled-tag")).toBeVisible();
    await app.shot(shot);
    await expect(field.locator(".run-environment-name")).toHaveText(name);
    const clipped = await field.locator(".hero-meta, .run-environment-name, .unfilled-tag").evaluateAll((values) =>
      values.flatMap((value) => {
        if (!value.getClientRects().length) return [];
        const text = document.createRange();
        text.selectNodeContents(value);
        const parent = value.closest(".field-main") ?? value.closest(".status-field")!;
        const band = parent.getBoundingClientRect();
        return [...text.getClientRects()].some((rect) => rect.left < band.left - 1 || rect.right > band.right + 1)
          || value.scrollWidth > value.clientWidth + 1 ? [value.textContent] : [];
      }),
    );
    expect(clipped).toEqual([]);
  });
}

test("PR1-4 labels a reopened preparation failure as not sent", async ({ app, api }) => {
  const def = request("invalid-target", `${API}/local/invalid`, { name: "Invalid target" });
  await app.open({ more: { history: [{
    id: "unsent", method: "GET", url: def.url, def, status: null, sentAt: new Date().toISOString(),
    durationMs: 0, error: "The request could not be prepared.", notSent: true,
  }] } });
  await app.root.getByRole("tab", { name: "History", exact: true }).click();
  await app.root.locator(".hist-row").filter({ hasText: "Invalid target" }).click();
  await app.shot("PR1-4");
  await expect(app.root.locator(".status-field .viewing-tag")).toHaveText("Not sent");
  await expect(app.page.getByText("Loaded the unsent request.", { exact: true })).toBeVisible();
  expect(api.calls).toEqual([]);
});
