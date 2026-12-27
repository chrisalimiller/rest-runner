import type { Locator } from "@playwright/test";
import { expect, request, test } from "../check";

test("the active send stays in view at both ends of a long list", async ({ app }) => {
  const history = Array.from({ length: 30 }, (_, i) => ({
    id: "h" + i,
    method: "GET",
    url: "http://api.example.test/local/people",
    status: 200,
    sentAt: new Date(Date.now() - 60000 * (i + 1)).toISOString(),
    def: request("list-people", "{{baseUrl}}/people", { name: "List people" }),
  }));
  await app.open({ more: { history } });
  await expect.poll(() => app.stored("history")).toBeNull();
  await app.root.getByText("List people", { exact: true }).first().click();
  const earlier = app.root.getByRole("combobox", { name: "Earlier sends of this request" });
  await earlier.press("Enter");
  const options = app.root.locator(".earlier-option");
  await expect(options).toHaveCount(30);
  await earlier.press("End");
  await app.page.waitForTimeout(350);
  await app.shot("earlier-end");
  for (const row of [options.last(), options.first()]) {
    await expect(earlier).toBeFocused();
    await expect(earlier).toHaveAttribute("aria-activedescendant", (await row.getAttribute("id"))!);
    await expect(row).toBeInViewport({ timeout: 1000 });
    await earlier.press("Home");
  }
  await earlier.press("Escape");
  await expect(earlier).toHaveAttribute("aria-expanded", "false");
});

test("Earlier sends lets you load older sends past the first 500", async ({ app, api }) => {
  api.on("GET /local/people", { json: { ok: true } });
  await app.open();
  await app.root.getByText("List people", { exact: true }).first().click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await expect.poll(() => app.page.evaluate(async () => {
    const res = <T>(req: IDBRequest<T>) => new Promise<T>((resolve) => (req.onsuccess = () => resolve(req.result)));
    const db = await res(indexedDB.open("rest-runner-runs"));
    try { return await res(db.transaction("runs").objectStore("runs").count()); } finally { db.close(); }
  })).toBe(1);
  await app.page.evaluate(async () => {
    const res = <T>(req: IDBRequest<T>) => new Promise<T>((resolve) => (req.onsuccess = () => resolve(req.result)));
    const db = await res(indexedDB.open("rest-runner-runs"));
    const stores = ["runs", "listings", "pieces"];
    const read = db.transaction(stores);
    const [[run], [listing], [piece]] = await Promise.all(stores.map((s) => res(read.objectStore(s).getAll())));
    const head = JSON.parse(new TextDecoder().decode(piece.json));
    const tx = db.transaction(stores, "readwrite");
    const done = new Promise<void>((r, j) => { tx.oncomplete = () => r(); tx.onabort = () => j(tx.error); });
    for (let n = 1; n < 520; n++) {
      const startedAt = new Date(Date.now() - n * 60000).toISOString();
      const id = "old" + n;
      tx.objectStore("runs").put({ ...run, id, startedAt, keptFrom: startedAt, trimAt: startedAt, summary: { ...run.summary, id, startedAt } });
      tx.objectStore("listings").put({ ...listing, runId: id, row: { ...listing.row, id, sentAt: startedAt }, lists: listing.lists.map(([list]: string[]) => [list, startedAt, id, -1]) });
      head.entry.id = id;
      head.entry.sentAt = startedAt;
      tx.objectStore("pieces").put({ ...piece, runId: id, json: new TextEncoder().encode(JSON.stringify(head)) });
    }
    await done;
    db.close();
  });
  await app.start();
  const earlier = app.root.getByRole("combobox", { name: "Earlier sends of this request" });
  await expect(earlier).toBeVisible();
  await earlier.press("Enter");
  const options = app.root.locator(".earlier-option");
  await expect(options).toHaveCount(500);
  const more = app.root.getByRole("option", { name: "Show older sends" });
  const activeIs = async (row: Locator) => {
    await expect(earlier).toHaveAttribute("aria-activedescendant", (await row.getAttribute("id"))!);
    await expect(row).toBeInViewport({ timeout: 1000 });
  };
  await earlier.press("End");
  await activeIs(more);
  await earlier.press("ArrowUp");
  await activeIs(options.nth(499));
  await earlier.press("ArrowDown");
  await activeIs(more);
  await app.page.waitForTimeout(350);
  await app.shot("older");
  await earlier.press("Enter");
  await expect(options).toHaveCount(520);
  await expect(earlier).toHaveAttribute("aria-expanded", "true");
  await expect(earlier).toBeFocused();
  await expect(more).toHaveCount(0);
  await activeIs(options.nth(500));
  await earlier.press("End");
  await activeIs(options.last());
  await earlier.press("Escape");
  await expect(earlier).toHaveAttribute("aria-expanded", "false");
});

for (const theme of ["light", "dark"] as const)
  for (const [width, height] of [[1280, 820], [900, 600]] as const)
    test(`more than 500 earlier sends, ${theme} at ${width}`, async ({ app }) => {
      const history = Array.from({ length: 520 }, (_, i) => ({
        id: "h" + i,
        method: "GET",
        url: "http://api.example.test/local/people",
        status: 200,
        sentAt: new Date(Date.now() - 60_000 * (i + 1)).toISOString(),
        def: request("list-people", "{{baseUrl}}/people", { name: "List people" }),
      }));
      await app.open({ theme, more: { history } });
      // For the picture before: older versions keep the history where it is.
      await app.page.waitForFunction(() => !localStorage.getItem("rest-runner.history"), null, { timeout: 8000 }).catch(() => {});
      await app.root.getByText("List people", { exact: true }).first().click();
      await app.page.setViewportSize({ width, height });
      if (width < 1000) await app.root.locator(".compact-pane-switch").getByRole("tab", { name: "Response", exact: true }).click();
      const earlier = app.root.getByRole("combobox", { name: "Earlier sends of this request" });
      await expect(earlier).toBeVisible();
      await earlier.press("Enter");
      await app.root.locator(".earlier-more").waitFor({ timeout: 3000 }).catch(() => {});
      await earlier.press("End");
      await app.page.waitForTimeout(350);
      await app.shot(`earlier-sends-${theme}-${width}`);
      await expect(app.root.locator(".earlier-more.active")).toBeInViewport();
    });
