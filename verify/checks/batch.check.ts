import { expect, test } from "../check";

test("sends one request per CSV row and reports the failed one", async ({ app, api }) => {
  api.on("GET /local/people/1", { json: { name: "Ada" } });
  api.on("GET /local/people/2", { status: 500, json: { error: "down" } });
  api.on("GET /local/people/3", { json: { name: "Grace" } });
  await app.open();
  await app.page.getByText("Get person", { exact: true }).click();
  await app.command("Run with CSV");
  await app.root.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2\n3\n") });
  await app.root.getByRole("button", { name: "Run 3 requests" }).click();

  const tile = (name: string) => app.root.locator(".batch-tile").filter({ hasText: name }).locator("strong");
  await expect(tile("Finished")).toHaveText("3 / 3");
  await expect(tile("Passed")).toHaveText("2");
  await expect(tile("Failed")).toHaveText("1");
  // Rows are sent at the same time, so their order is not fixed.
  expect([...api.calls].sort()).toEqual(["GET /local/people/1", "GET /local/people/2", "GET /local/people/3"]);
  await app.shot("finished");
});
