import { expect, test } from "../check";

const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
for (const [width, height] of [[900, 600], [1000, 700], [1280, 850], [1920, 1080]]) {
  for (const ran of [false, true]) {
    test(`Preview ${ran ? "after" : "before"} a run leaves the pane switch and the buttons where they were at ${width}x${height}`, async ({ app, api }) => {
      for (const id of ids) api.on(`GET /local/people/${id}`, { json: { id } });
      await app.page.setViewportSize({ width: 1280, height: 850 });
      await app.open();
      await app.root.locator(".tree-main").filter({ hasText: "Get person" }).click();
      await app.command("Run with CSV");
      await app.page.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from(["id", ...ids].join("\n")) });
      await app.page.setViewportSize({ width, height });
      const run = app.root.getByRole("button", { name: "Run 10 requests" });
      if (ran) {
        await run.click();
        await expect(app.root.getByRole("button", { name: /Open in run explorer/ })).toBeVisible();
      }
      const where = () => Promise.all([app.root.getByRole("tab", { name: "Batch run", exact: true }), run].map(async (l) => Math.round((await l.boundingBox())!.y)));
      const before = await where();
      await app.root.getByRole("button", { name: "Preview", exact: true }).click();
      await expect(app.root.locator(".batch-preview")).toBeVisible();
      await app.shot(`preview-${width}-${ran ? "after" : "before"}-run`);
      const open = await where();
      await app.root.getByRole("button", { name: "Hide preview", exact: true }).click();
      const closed = await where();
      console.log(`PREVIEW ${width} ${ran ? "after run" : "before run"}: switch and Run at ${before}, preview open ${open}, hidden again ${closed}`);
      if (ran) await app.shot(`preview-${width}-hidden-again`);
      expect(open).toEqual(before);
      expect(closed).toEqual(before);
    });
  }
}
