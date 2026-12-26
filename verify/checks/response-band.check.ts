import { expect, test } from "../check";
import { environments } from "../data";

for (const [width, height] of [[900, 600], [1000, 700], [1280, 850], [1920, 1080]]) {
  test(`a long environment name stays whole and the earlier sends open over the answer at ${width}x${height}`, async ({ app, api }) => {
    await app.page.setViewportSize({ width: 1280, height: 850 });
    const name = "Sample-Integration-Environment-For-The-Northern-Region-Second-Data-Centre-2026";
    api.on("GET /local/people", { status: 422, json: Array.from({ length: 30 }, (_, id) => ({ id })) });
    await app.open({ theme: "light", environments: [{ ...environments[0], name }] });
    await app.root.locator(".tree-main").filter({ hasText: "List people" }).click();
    const send = app.root.getByRole("button", { name: "Send", exact: true });
    for (let i = 1; i <= 3; i++) {
      await send.click();
      await expect.poll(() => api.calls.length).toBe(i);
      await expect(send).toBeVisible();
    }
    await app.page.setViewportSize({ width, height });
    const panes = app.root.getByRole("tablist", { name: "Request and results" });
    if (await panes.isVisible()) await panes.getByRole("tab", { name: "Response", exact: true }).click();
    const cut = await app.root.locator(".status-field .run-environment-name").evaluate((el) => {
      const field = el.closest(".status-field")!.getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(el);
      return [...text.getClientRects()].some((r) => r.left < field.left || r.right > field.right || r.bottom > field.bottom);
    });
    expect(cut).toBe(false);
    await app.root.getByRole("combobox", { name: "Earlier sends of this request" }).click();
    const options = app.root.locator(".earlier-option");
    await expect(options).toHaveCount(3);
    await expect.poll(() => options.evaluateAll((all) => all.filter((o) => {
      const r = o.getBoundingClientRect();
      return !o.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    }).length)).toBe(0);
    await app.shot(`band-${width}`);
  });
}
