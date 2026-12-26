// While a request or a batch runs, there is one way to stop it on screen, whatever happens to the window, the panes and the tabs.
import type { Page } from "@playwright/test";
import { expect, test } from "../check";

const SIZES = [[900, 600], [1000, 700], [1280, 850], [1920, 1080]] as const;

/** The Cancel and Stop buttons a person can see and click. */
const stops = (page: Page) =>
  page.locator(".root-section:not([hidden]) .requests-main").evaluate((main) =>
    [...main.querySelectorAll("button")].flatMap((button) => {
      // The batch button keeps its other label in the page, hidden.
      const label = button.getAttribute("aria-label") ?? [...button.childNodes].filter((n) => (n as Element).ariaHidden !== "true").map((n) => n.textContent).join("").trim();
      if (!["Cancel", "Stop"].includes(label) || !button.checkVisibility()) return [];
      const box = button.getBoundingClientRect();
      const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return button.contains(top) ? [label] : [`${label}, covered or outside the window`];
    }),
  );

/** Every button Tab reaches, once around the page. */
async function tabStops(page: Page) {
  const seen: string[] = [];
  await page.evaluate(() => document.querySelectorAll("[data-seen]").forEach((e) => e.removeAttribute("data-seen")));
  for (let i = 0; i < 150; i++) {
    await page.keyboard.press("Tab");
    const name = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      if (el === document.body) return "";
      if (el.dataset.seen) return null;
      el.dataset.seen = "1";
      return el.getAttribute("aria-label") ?? el.textContent!.trim();
    });
    if (name === null) break;
    seen.push(name);
  }
  return seen;
}

async function openFromTree(page: Page, name: string, double = false) {
  const toggle = page.locator(".sb-sidebar");
  if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
  const row = page.locator(".requests-sidebar .tree-main").filter({ hasText: name }).first();
  await (double ? row.dblclick() : row.click());
  await expect(page.locator(".side-scrim")).toHaveCount(0);
}

for (const [width, height] of SIZES) {
  test(`one Cancel while sending at ${width}x${height}, by keyboard too`, async ({ app, api }) => {
    api.on("GET /local/people", { json: [], delayMs: 15_000 });
    await app.page.setViewportSize({ width, height });
    await app.open();
    await openFromTree(app.page, "List people");
    await app.root.getByRole("textbox", { name: "URL" }).press("Enter");
    await expect(app.root.getByText("Sending request…")).toBeVisible();
    expect(await stops(app.page)).toEqual(["Cancel"]);
    await app.shot(`sending-${width}`);
    expect((await tabStops(app.page)).filter((n) => n === "Cancel")).toEqual(["Cancel"]);
    const cancel = app.root.getByRole("button", { name: "Cancel", exact: true });
    await cancel.focus();
    await app.page.keyboard.press("Enter");
    await expect(app.root.getByText("You cancelled this request.")).toBeVisible();
    expect(await stops(app.page)).toEqual([]);
  });
}

/** The columns on screen. */
const shown = (page: Page) =>
  page.locator(".root-section:not([hidden]) .requests-main").evaluate((main) => {
    const parts = { Request: ".request-col", Response: ".response-main", "Batch run": ".batch-main:not([hidden])" };
    return Object.entries(parts).flatMap(([name, selector]) => (main.querySelector(selector)?.checkVisibility() ? [name] : []));
  });

// The four sizes, and both sides of the lines between one pane, two stacked and two side by side.
const ALL = [...SIZES, [900, 701], [1000, 701], [1261, 700], [1262, 700]] as const;

for (const run of ["request", "batch"] as const)
  for (const pane of ["Request", "Response", "Batch run"] as const)
    test(`a running ${run} with ${pane} chosen keeps its pane and one way to stop it, at every size and after another tab`, async ({ app, api }) => {
      test.setTimeout(60_000);
      api.on("GET /local/people", { json: [], delayMs: 100_000 });
      for (const id of [1, 2]) api.on(`GET /local/people/${id}`, { json: { id }, delayMs: 100_000 });
      const { page } = app;
      const name = run === "request" ? "List people" : "Get person";
      await app.open();
      await openFromTree(page, "Add person", true);
      await openFromTree(page, name, true);
      await page.setViewportSize({ width: 900, height: 600 });
      if (run === "request") await app.root.getByRole("button", { name: "Send", exact: true }).click();
      else {
        await app.command("Run with CSV");
        await page.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2") });
        await app.root.getByRole("button", { name: "Run 2 requests" }).click();
      }
      await expect.poll(() => stops(page)).toEqual([run === "request" ? "Cancel" : "Stop"]);
      if (pane === "Request" && run === "batch") await app.root.getByRole("button", { name: "Edit request" }).click();
      else await app.root.locator(".compact-pane-switch, .pane-switch").getByRole("tab", { name: pane }).filter({ visible: true }).click();
      await expect.poll(() => shown(page)).toEqual([pane]);

      for (const variables of ["closed", "open"]) {
        if (variables === "open") await page.locator('footer button[title^="Variables"]').click();
        for (const [width, height] of ALL) {
          await page.setViewportSize({ width, height });
          const look = async () => ({ shown: await shown(page), stops: await stops(page) });
          const at = `${width}x${height}, Variables ${variables}`;
          await page.waitForTimeout(150);
          const before = await look();
          expect(before.shown, at).toContain(pane);
          const stop = run === "request" ? (before.shown.some((p) => p !== "Batch run") ? ["Cancel"] : []) : before.shown.includes("Batch run") ? ["Stop"] : [];
          expect(before.stops, at).toEqual(stop);
          await app.root.locator(".rtab").filter({ hasText: "Add person" }).click();
          await expect.poll(() => stops(page), `${at}, a tab with nothing running`).toEqual([]);
          await openFromTree(page, name);
          await expect.poll(look, `${at}, back through the tree`).toEqual(before);
        }
      }
    });
