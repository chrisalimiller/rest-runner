import { expect, test } from "../check";

test("opening a cut value keeps the focus in the answer, by keyboard and by mouse", async ({ app, api }) => {
  for (const id of [1, 2]) api.on(`GET /local/people/${id}`, { json: { first: "x".repeat(900), second: "y".repeat(520) } });
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open();
  await app.page.getByText("Get person", { exact: true }).click();
  await app.command("Run with CSV");
  await app.root.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2\n") });
  await app.root.getByRole("button", { name: "Run 2 requests" }).click();
  await app.root.locator(".batch-results tbody tr").first().click();
  await app.root.locator(".call-detail .tabs").getByRole("button", { name: "Response" }).click();
  const answer = app.root.getByRole("listbox", { name: "Answer" });

  await answer.focus();
  await app.page.keyboard.press("Enter");
  await expect(app.root.getByRole("button", { name: "Make a column" })).toBeFocused();
  await app.page.keyboard.press("Shift+Tab");
  await expect(app.root.getByRole("button", { name: "Show it all" })).toBeFocused();
  await app.page.keyboard.press("Enter");
  await expect(answer.getByRole("option", { name: /^first/ })).toHaveText(`"${"x".repeat(900)}"`);
  await expect.soft(answer).toBeFocused();

  await answer.getByRole("button", { name: /more characters/ }).click();
  await expect(answer.getByRole("option", { name: /^second/ })).toHaveText(`"${"y".repeat(520)}"`);
  await expect.soft(answer).toBeFocused();
});
