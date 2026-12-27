import { expect, test } from "../check";
import { addRows, openAnswer, sendRows } from "../sheet";

test("opening a cut value keeps the focus in the answer, by keyboard and by mouse", async ({ app, api }) => {
  for (const id of [1, 2]) api.on(`GET /local/people/${id}`, { json: { first: "x".repeat(900), second: "y".repeat(520) } });
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open();
  await app.page.getByText("Get person", { exact: true }).click();
  await addRows(app, { name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2\n") });
  await sendRows(app).click();
  await openAnswer(app, 1);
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
