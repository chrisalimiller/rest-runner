import { expect, test } from "../check";

test("sends a saved request and shows the answer", async ({ app, api }) => {
  api.on("GET /local/people", { json: [{ name: "Ada Example" }] });
  await app.open();
  await app.page.getByText("List people", { exact: true }).click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await expect(app.root.getByText(/200\s*OK/).first()).toBeVisible();
  await expect(app.root.getByText("Ada Example").first()).toBeVisible();
  expect(api.calls).toEqual(["GET /local/people"]);
  await app.shot("answer");
});
