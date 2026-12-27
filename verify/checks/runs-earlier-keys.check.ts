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
