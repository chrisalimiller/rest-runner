// A Tools table of 10,000 rows, timed. The limits are about three times the usual numbers: 41 ms to look up, 29 ms to sort.
import type { Tool } from "../../src/lib/tools/types";
import { expect, test } from "../measure";

const tool: Tool = {
  id: "people",
  name: "All people",
  description: "",
  inputs: [],
  calls: [{ id: "list-call", name: "List", requestId: "list-people", mappings: {}, write: false, lists: [{ id: "people", name: "People", path: "$.people", labelPath: "$.name", choose: { kind: "none" } }] }],
  blocks: [{ id: "people-table", type: "table", title: "People", callId: "list-call", listId: "people", fields: [{ path: "$.name", label: "Name", format: "text" }, { path: "$.id", label: "ID", format: "text" }], row: 0, span: 6 }],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: false },
};
// Out of order, so that sorting has work to do.
const people = Array.from({ length: 10_000 }, (_, i) => ({ id: i, name: `Person ${String((i * 7919 + 5000) % 10_000).padStart(4, "0")}` }));

test("a table of 10,000 rows is drawn, sorted and scrolled fast enough", async ({ app, api, measure }) => {
  test.setTimeout(90_000);
  api.on("GET /local/people", { json: { people } });
  const open = () => app.open({ section: "tools", tools: [tool], more: { "tool-open": tool.id, "tools-mode": "use" } });
  const lookUp = () => app.root.getByRole("button", { name: /^Look up/ }).click();

  await measure("look up 10,000 rows", {
    reset: open,
    run: lookUp,
    done: () => document.querySelector(".tool-table tbody td") !== null,
    count: ".tool-table tbody tr",
    // Only the first rows are in the page, however many there are.
    limits: { ms: 150, longTaskMs: 100, elements: 200 },
  });
  await measure("sort 10,000 rows", {
    reset: async () => {
      await open();
      await lookUp();
      await expect(app.root.getByRole("cell", { name: "Person 5000", exact: true })).toBeVisible();
    },
    run: () => app.root.locator(".tool-th-sort").first().click(),
    done: () => document.querySelector(".tool-table tbody td")?.textContent === "Person 0000",
    limits: { ms: 100, longTaskMs: 100 },
  });
  await measure("scroll the page over the table", {
    // The section scrolls, not the table.
    reset: () => app.root.locator(".tool-table tbody tr").first().scrollIntoViewIfNeeded(),
    run: () =>
      app.root.locator(".tool-table tbody tr").last().evaluate(async (row) => {
        let box = row.parentElement!;
        while (box.scrollHeight <= box.clientHeight || !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement!;
        const bottom = box.scrollHeight - box.clientHeight;
        for (let i = 0; i <= 60; i++) {
          box.scrollTop = (bottom * i) / 60;
          await new Promise(requestAnimationFrame);
        }
        if (box.scrollTop < bottom - 1) throw new Error("The table did not scroll.");
        box.scrollTop = 0;
      }),
    limits: { frameMs: 33, longTaskMs: 200 },
  });
  await app.shot("table");
});

test("fails on a limit that is too low", async ({ app, measure }) => {
  await app.open();
  const step = { times: 1, run: () => app.section("Tools"), count: "footer button", limits: { elements: 0 } };
  await expect(measure("switch to Tools with a limit of no buttons", step)).rejects.toThrow(/over the limit of 0/);
});
