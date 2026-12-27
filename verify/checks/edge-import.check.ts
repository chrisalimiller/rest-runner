// Flows with nothing saved, and the lists in the top bar.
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
const none: Seed = { section: "flows", flows: [] };

for (const [w, h] of [[1920, 1080], [1280, 850], [1000, 700], [900, 600]] as const)
  test(`every Import on screen with no flows takes a file, by keyboard too, at ${w}x${h}`, async ({ app }) => {
    await size(app.page, w, h);
    await app.open(none);
    await app.shot(`none-${w}`);
    const main = app.root.locator("main").getByRole("button", { name: "Import", exact: true });
    const other = w > 1000 ? app.root.getByRole("navigation", { name: "Flows and flow runs" }).getByText("Import", { exact: true }) : app.root.getByRole("dialog", { name: "Flows" }).getByText("Import", { exact: true });
    const pick = async (act: () => Promise<void>) => {
      const [chooser] = await Promise.all([app.page.waitForEvent("filechooser"), act()]);
      await chooser.setFiles(file);
      await expect.poll(async () => (await app.stored<Flow[]>("flows")).map((f) => f.name)).toEqual([flow.name]);
    };
    await pick(async () => {
      await app.root.getByRole("button", { name: "Create a flow" }).focus();
      await app.page.keyboard.press("Tab");
      await expect(main).toBeFocused();
      await app.page.keyboard.press("Enter");
    });
    await expect(app.page.locator(".toast-text").filter({ hasText: "Imported sent.flow.json: flows: 1 added" }), "says what came in").toBeVisible();
    await app.shot(`imported-${w}`);
    await app.open(none);
    if (w <= 1000) await app.root.getByTitle("Switch flows").click();
    await app.shot(`list-${w}`);
    await pick(() => other.click());
  });

test("the rows of every list in the top bar fill it and stay inside", async ({ app }) => {
  const seed = { suites: [suite("one", LONG, []), suite("two", "Two", [])], flows: [{ ...flow, name: LONG }, { ...flow, id: "two", name: "Two" }], more: { "test-open-suite": "one", "flow-open": "sent" } };
  for (const [section, noun] of [["testing", "Suites"], ["flows", "Flows"]] as const) {
    for (const [w, h] of [[1280, 850], [900, 600]] as const) {
      await size(app.page, w, h);
      await app.open({ ...seed, section });
      await app.root.getByTitle(`Switch ${noun.toLowerCase()}`).click();
      const list = app.root.getByRole("dialog", { name: noun });
      await expect(list.locator(".nav-row")).toHaveCount(2);
      await app.page.waitForTimeout(200);
      await app.shot(`rows-${section}-${w}`);
      const fit = await list.locator(".tree-scroll").evaluate((e) => ({ over: e.scrollWidth - e.clientWidth, gaps: [...e.querySelectorAll(".nav-row")].map((r) => e.clientWidth - r.getBoundingClientRect().width) }));
      expect.soft(fit.over, `${section} at ${w} does not scroll sideways`).toBeLessThanOrEqual(0);
      for (const gap of fit.gaps) expect.soft(gap, `${section} at ${w}: a row is as wide as the list`).toBeLessThanOrEqual(20);
    }
  }
});
