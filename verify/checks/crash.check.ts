import { expect, test } from "../check";

test("saved work is still there after the app is killed", async ({ separate, api }) => {
  api.on("GET /local/people", { json: [] });
  const before = await separate.launch();
  await before.open();
  await before.page.getByText("List people", { exact: true }).click();
  // Chrome writes local storage to disk a few seconds after a change.
  await before.page.waitForTimeout(6000);
  await separate.crash();

  const after = await separate.launch();
  await after.start();
  await after.page.getByText("List people", { exact: true }).first().click();
  await after.root.getByRole("button", { name: /^Send/ }).click();
  await expect(after.root.getByText(/200\s*OK/).first()).toBeVisible();
  await after.shot("after-crash");
});
