import { expect, request, saved, test } from "../check";

test("adding a request to a new tool waits for an explicit sample run", async ({ app, api }) => {
  const call = request("source", "{{baseUrl}}/source", { name: "Source request" });
  api.on("GET /local/source", { json: { name: "Synthetic answer" } });
  await app.open({
    collections: [{ id: "requests", name: "Requests", items: [saved(call)] }],
    more: { expanded: ["requests"] },
  });
  await app.openItem("Source request");
  await app.root.getByRole("button", { name: /Use this request in/ }).click();
  await app.page.getByRole("dialog", { name: "Use this request in" }).getByRole("button", { name: "+ New tool" }).click();
  const send = app.root.getByRole("button", { name: "Run with sample" });
  await expect(send).toBeEnabled();
  expect(api.calls).toEqual([]);
  await send.click();
  await expect(send).toBeEnabled();
  expect(api.calls).toEqual(["GET /local/source"]);
});
