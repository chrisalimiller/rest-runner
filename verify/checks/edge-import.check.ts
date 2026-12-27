// Import into a library with nothing in it, and long names in the sidebar.
import type { Page } from "@playwright/test";
import type { Flow } from "../../src/lib/flows/types";
import { expect, suite, test, type Seed } from "../check";

const LONG = "A very long name that a person really could give to something they run every night on every environment";
const flow: Flow = {
  id: "sent",
  name: "Sent by a colleague",
  description: "",
  nodes: [{ id: "start", type: "start", position: { x: 80, y: 160 } }, { id: "w", type: "wait", position: { x: 340, y: 160 }, ms: 1 }],
  edges: [{ id: "e", source: "start", sourceHandle: "next", target: "w" }],
};
const file = { name: "sent.flow.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ app: "rest-runner", kind: "flows", version: 1, exportedAt: "2026-12-25T00:00:00.000Z", flows: [flow], suites: [], requests: [] })) };
const size = (page: Page, width: number, height: number) => page.setViewportSize({ width, height });
const none: Seed = { collections: [], flows: [] };

for (const [w, h] of [[1920, 1080], [1280, 850], [1000, 700], [900, 600]] as const)
  test(`the Import of an empty library takes a file, by keyboard too, at ${w}x${h}`, async ({ app }) => {
    await size(app.page, w, h);
    const finish = async () => {
      const dialog = app.page.getByRole("dialog", { name: "Import" });
      const [chooser] = await Promise.all([app.page.waitForEvent("filechooser"), dialog.getByRole("button", { name: "Choose files…" }).press("Enter")]);
      await chooser.setFiles(file);
      await expect(dialog.getByRole("button", { name: "Review" })).toBeEnabled();
      await dialog.getByRole("button", { name: "Review" }).press("Enter");
      await dialog.getByRole("button", { name: /^Import \d/ }).press("Enter");
      await expect(dialog.getByText('Added flow "Sent by a colleague"'), "says what came in").toBeVisible();
      await app.shot(`imported-${w}`);
      await expect.poll(async () => (await app.stored<Flow[]>("flows")).map((f) => f.name)).toEqual([flow.name]);
      await dialog.getByRole("button", { name: "Done" }).press("Enter");
      await expect(app.sidebar.or(app.root).getByText(flow.name).first()).toBeAttached();
    };
    const button = app.sidebar.getByRole("button", { name: "Import", exact: true });
    await app.open(none);
    if (!(await app.sidebar.isVisible())) await app.page.keyboard.press("Control+b");
    await app.shot(`none-${w}`);
    await app.sidebar.getByRole("button", { name: "New", exact: true }).focus();
    await app.page.keyboard.press("Tab");
    await expect(button).toBeFocused();
    await app.page.keyboard.press("Enter");
    await finish();
    await app.open(none);
    await app.showSidebar();
    await button.click();
    await finish();
  });

test("the rows of the sidebar fill it and stay inside, also with long names", async ({ app }) => {
  const suites = [suite("one", LONG, []), suite("two", "Two", [])];
  const flows = [{ ...flow, name: LONG }, { ...flow, id: "two", name: "Two" }];
  for (const [w, h] of [[1280, 850], [900, 600]] as const) {
    await size(app.page, w, h);
    await app.open({ suites, flows });
    await app.showSidebar();
    await expect(app.sidebar.locator('[data-kind="suite"], [data-kind="flow"]')).toHaveCount(4);
    await app.page.waitForTimeout(300);
    await app.shot(`rows-${w}`);
    const fit = await app.sidebar.locator(".side-body").evaluate((e) => ({ over: e.scrollWidth - e.clientWidth, gaps: [...e.querySelectorAll(".tree-row")].map((r) => e.getBoundingClientRect().right - r.getBoundingClientRect().right) }));
    expect.soft(fit.over, `at ${w} it does not scroll sideways`).toBeLessThanOrEqual(0);
    for (const gap of fit.gaps) {
      expect.soft(gap, `at ${w}: a row is as wide as the sidebar`).toBeLessThanOrEqual(20);
      expect.soft(gap, `at ${w}: a row stays inside`).toBeGreaterThanOrEqual(0);
    }
  }
});
