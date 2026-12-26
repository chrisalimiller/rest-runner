import type { Page } from "@playwright/test";
import { expect, test, type Seed } from "../check";

const rows = Array.from({ length: 10 }, (_, i) => i + 1);
const csv = {
  name: "people.csv",
  mimeType: "text/csv",
  buffer: Buffer.from("id,label\n" + rows.map((id) => `${id},Sample ${id}`).join("\n")),
};

test.beforeEach(async ({ api }) => {
  for (const id of rows) {
    api.on(`GET /local/people/${id}`, {
      ...(id === 3 || id === 10 ? { status: 404 } : {}),
      json: { id },
      headers: { "x-sample": "example" },
    });
  }
});

async function openBatch(
  app: { page: Page; open(seed: Seed): Promise<void>; command(name: string): Promise<void> },
  seed: Seed = { theme: "light" },
  size = { width: 1280, height: 850 },
) {
  await app.page.setViewportSize({ width: 1280, height: 850 });
  await app.open(seed);
  await app.page.getByText("Get person", { exact: true }).click();
  await app.page.setViewportSize(size);
  if (size.width === 900) {
    await expect(app.page.locator(".sb-sidebar:not(.docked)")).toHaveAttribute("aria-pressed", "false");
  }
  await app.command("Run with CSV");
  await app.page.locator(".batch input[type=file]").setInputFiles(csv);
}

for (const theme of ["light", "dark"] as const) {
  test(`R29-U07 draws proportional solid segments in ${theme}`, async ({ app, api }) => {
    api.on("GET /local/people/10", { json: { id: 10 }, status: 404, delayMs: 3000 });
    await openBatch(app, { theme, more: { "batch-options": { concurrency: 10 } } });
    await app.root.getByRole("button", { name: "Run 10 requests" }).click();
    const bar = app.root.getByRole("progressbar");
    const segments = () => bar.evaluate((track) => Array.from(track.children, (segment) => {
      const css = getComputedStyle(segment);
      const token = document.createElement("span");
      token.style.color = "var(--ok)";
      segment.append(token);
      const ok = getComputedStyle(token).color;
      token.style.color = "var(--bad)";
      const bad = getComputedStyle(token).color;
      token.remove();
      return {
        share: Math.round(100 * segment.getBoundingClientRect().width / track.getBoundingClientRect().width),
        color: css.backgroundColor === ok ? "ok" : css.backgroundColor === bad ? "bad" : css.backgroundColor,
        image: css.backgroundImage,
      };
    }));
    await expect(bar).toHaveAttribute("aria-valuenow", "90");
    const partial = await segments();
    await app.shot(`R29-U07-running-${theme}`);
    await expect(bar).toHaveAttribute("aria-valuenow", "100");
    await expect(app.root.getByRole("button", { name: /Open in run explorer/ })).toBeVisible();
    await app.shot(theme === "light" ? "R29-U07" : "R29-U07-dark");
    expect.soft(partial).toEqual([
      { share: 80, color: "ok", image: "none" },
      { share: 10, color: "bad", image: "none" },
    ]);
    expect(await segments()).toEqual([
      { share: 80, color: "ok", image: "none" },
      { share: 20, color: "bad", image: "none" },
    ]);
  });
}

test("U13 brings the request preview into view and focuses it", async ({ app }) => {
  await openBatch(app);
  await app.root.getByRole("button", { name: "Preview", exact: true }).click();
  const preview = app.root.locator(".batch-preview");
  await expect(preview).toBeAttached();
  // The unfilled mark in the URL bar is debounced: let it catch up with the loaded CSV.
  await app.page.waitForTimeout(400);
  await app.shot("U13");
  await expect(preview).toBeFocused();
  await expect(preview.locator(".code-view").first()).toBeInViewport({ ratio: 0.5 });
  await expect(preview.locator(".code-view").first()).toContainText("GET http://api.example.test/local/people/1");
});

test("R01-U03 fits four result rows at 900×600 and keeps setup editable", async ({ app }) => {
  await openBatch(app, { theme: "light" }, { width: 900, height: 600 });
  await app.root.getByRole("button", { name: "Run 10 requests" }).click();
  await expect(app.root.getByRole("button", { name: /Open in run explorer/ })).toBeVisible();
  await app.shot("R01-U03");
  const edit = app.root.getByRole("button", { name: "Edit setup" });
  await expect(edit).toBeInViewport({ ratio: 1 });
  await expect(app.root.locator(".batch-results tbody tr").nth(3)).toBeInViewport({ ratio: 1 });
  await edit.click();
  await expect(app.root.getByRole("button", { name: /Change CSV/ })).toBeInViewport({ ratio: 1 });
  await expect(app.root.getByText("Concurrent requests", { exact: true })).toBeVisible();
  await expect(app.root.locator(".batch-results tbody tr")).toHaveCount(10);
  await app.shot("R01-U03-editing");
  await app.root.getByRole("button", { name: "Hide setup" }).click();
  await expect(edit).toBeFocused();
  await expect(app.root.locator(".batch-results tbody tr").nth(3)).toBeInViewport({ ratio: 1 });
});

test("U32 uses short single-line row detail tabs", async ({ app }) => {
  await openBatch(app);
  await app.root.getByRole("button", { name: "Run 10 requests" }).click();
  await app.root.locator(".batch-results tbody tr.failed").first().click();
  const detail = app.root.locator(".call-detail");
  const tabs = detail.locator(".tabs");
  await expect(detail.getByText("Row 3", { exact: true })).toBeVisible();
  await app.shot("U32");
  await expect(tabs.getByRole("button", { name: "Notes", exact: true })).toHaveCSS("white-space", "nowrap");
  const headers = tabs.getByRole("button", { name: /^Headers [1-9][0-9]*$/ });
  await expect(headers).toHaveCSS("white-space", "nowrap");
  await headers.click();
  await expect(detail.getByText("x-sample", { exact: true })).toBeVisible();
});

for (const size of [{ width: 900, height: 600 }, { width: 1280, height: 850 }]) {
  test(`batch result URLs show each row's ID on one line at ${size.width}×${size.height}`, async ({ app }) => {
    await openBatch(app, { theme: "light" }, size);
    await app.root.getByRole("button", { name: "Run 10 requests" }).click();
    await expect(app.root.getByRole("button", { name: /Open in run explorer/ })).toBeVisible();
    const cells = app.root.locator(".batch-results td.url-cell");
    await expect(cells).toHaveCount(rows.length);
    for (const [index, id] of rows.entries()) {
      const label = await cells.nth(index).evaluate((cell) => {
        const text = cell.querySelector('[aria-hidden="true"]') ?? cell;
        const range = document.createRange();
        range.selectNodeContents(text);
        const rect = range.getBoundingClientRect();
        const clip = cell.getBoundingClientRect();
        const css = getComputedStyle(cell);
        return {
          text: range.toString().trim(),
          fitsOnOneLine: range.getClientRects().length === 1 &&
            rect.left >= clip.left + parseFloat(css.paddingLeft) - 1 &&
            rect.right <= clip.right - parseFloat(css.paddingRight) + 1,
        };
      });
      expect.soft(label.text, `row ${id}`).toMatch(new RegExp(`(?:^|/)${id}$`));
      expect.soft(label.fitsOnOneLine, `row ${id}: ${label.text}`).toBe(true);
    }
  });
}

test("R30 keeps row numbers plain while failure notes remain in the explorer", async ({ app }) => {
  await openBatch(app);
  await app.root.getByRole("button", { name: "Run 10 requests" }).click();
  await app.root.getByRole("button", { name: /Open in run explorer/ }).click();
  const failed = app.root.locator(".run-explorer tbody tr.failed").first();
  await failed.click();
  await expect(app.root.getByText("HTTP 404 counted as a failure.", { exact: true })).toBeVisible();
  await app.shot("R30");
  await expect(failed.getByRole("cell").first()).toHaveText("3");
});
