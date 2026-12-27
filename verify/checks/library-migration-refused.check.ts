import { expect, request, saved, suite, test } from "../check";
import type { Flow } from "../../src/lib/flows/types";
import type { Seed } from "../check";

const requestA = request("example-a", "{{baseUrl}}/example-a", { name: "Example A" });
const requestB = request("example-b", "{{baseUrl}}/example-b", { name: "Example B" });
const seed: Seed = {
  collections: [{ id: "work", name: "Work", items: [saved(requestA), saved(requestB)] }],
  more: { expanded: ["work"] },
};

test("legacy tabs survive a refused migration and recover on the second start", async ({ app }) => {
  const flow: Flow = { id: "sample-flow", name: "Sample flow", description: "", nodes: [], edges: [] };
  await app.page.addInitScript(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (location.pathname === "/" && localStorage.getItem("rest-runner.review-full") === "true" && key !== "rest-runner.review-full") throw new DOMException("full", "QuotaExceededError");
      return write.call(this, key, value);
    };
  });
  await app.open({
    ...seed, section: "flows", flows: [flow], suites: [suite("example-suite", "Example suite", [])],
    more: {
      ...seed.more, "review-full": true, "test-open-suite": "example-suite",
      tabs: { v: 1, activeId: "tab-a", tabs: [{ id: "tab-a", def: { ...requestA, url: requestA.url + "?draft=1" }, pinned: true, preview: false }] },
    },
  });
  const tabs = app.root.getByRole("tablist", { name: "Open tabs" });
  await expect(tabs.getByRole("tab")).toHaveCount(3);
  expect(await app.stored<string>("flow-open")).toBe("sample-flow");
  expect((await app.stored<{ v: number }>("tabs")).v).toBe(1);
  await app.page.evaluate(() => localStorage.removeItem("rest-runner.review-full"));
  await app.start();
  await expect(tabs.getByRole("tab")).toHaveCount(3);
  await expect(tabs.getByRole("tab", { selected: true })).toContainText("Sample flow");
  await expect.poll(() => app.stored("flow-open")).toBeNull();
  await tabs.getByRole("tab", { name: /Example A/ }).click();
  await expect(app.root.getByRole("textbox", { name: "URL" })).toHaveValue(requestA.url + "?draft=1");
});
