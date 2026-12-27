import type { Flow } from "../../src/lib/flows/types";
import type { Tool } from "../../src/lib/tools/types";
import { expect, request, saved, test } from "../check";

const flow: Flow = { id: "flow", name: "Flow destination", description: "", nodes: [{ id: "start", type: "start", position: { x: 80, y: 160 } }], edges: [] };
const tool: Tool = { id: "tool", name: "Tool destination", description: "", inputs: [], calls: [], blocks: [], settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true } };

for (const [key, target] of [["flows", "Flow destination"], ["tools", "Tool destination"]] as const) {
  test(`adding to ${key} waits until storage accepts the link`, async ({ app, api }) => {
    await app.open({
      collections: [{ id: "requests", name: "Requests", items: [saved(request("source", "{{baseUrl}}/source", { name: "Source request" }))] }],
      flows: [flow], tools: [tool],
      more: { expanded: ["requests"] },
    });
    await app.openItem("Source request");
    const before = await app.stored<unknown>(key);
    await app.page.evaluate((refused) => {
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function (name, text) {
        if (name === `rest-runner.${refused}`) throw new DOMException("Synthetic refusal", "QuotaExceededError");
        return write.call(this, name, text);
      };
    }, key);
    const button = app.root.getByRole("button", { name: /Use this request in/ });
    await button.press("Enter");
    await app.page.getByRole("dialog", { name: "Use this request in" }).getByRole("button", { name: new RegExp(`^${target}`) }).press("Enter");
    await expect(app.page.locator(".toast-text")).toHaveText(`Could not add to "${target}": local storage is full.`);
    await expect(button).toBeFocused();
    await expect(app.root.getByRole("region", { name: "Where this request is used" })).toContainText("Nothing uses this request yet.");
    expect(await app.stored<unknown>(key)).toEqual(before);
    expect(api.calls).toEqual([]);
  });
}
