// The 220 px card minimum in Tools: error cards, tables and long titles stay readable at the window sizes people use.
import type { BlockSpan, Tool, ToolBlock, ToolCall } from "../../src/lib/tools/types";
import { expect, test } from "../check";

const settings: Tool["settings"] = { environment: { kind: "follow" }, runOnOpen: false, keepHistory: false };
const call = (id: string, requestId: string, extra: Partial<ToolCall> = {}): ToolCall => ({ id, name: id, requestId, mappings: {}, write: false, ...extra });
const block = (id: string, type: ToolBlock["type"], title: string, callId: string, row: number, span: BlockSpan, extra: Partial<ToolBlock> = {}): ToolBlock => ({ id, type, title, callId, row, span, fields: [{ path: "$.name", label: "Name", format: "text" }], ...extra });
const columns = ["name", "email", "plan", "createdAt"].map((key) => ({ path: `$.${key}`, label: key, format: "text" as const }));
const LONG = "Customer account profile, billing status and recent support history";
const UNBROKEN = "customer_account_profile_billing_status_and_support_history";

const tool: Tool = {
  id: "widths",
  name: "Widths",
  description: "",
  inputs: [],
  calls: [
    call("failed", "get-person", { mappings: { id: { fixed: "7" } } }),
    call("reader", "get-person", { mappings: { id: { call: { callId: "failed", path: "$.managerId" } } } }),
    call("rows", "list-people", { lists: [{ id: "people", name: "People", path: "$.people", labelPath: "$.name", choose: { kind: "none" } }] }),
  ],
  blocks: [
    block("e1", "fields", LONG, "failed", 0, 3),
    block("e2", "json", UNBROKEN, "failed", 0, 3),
    block("e3", "fields", "Person", "failed", 0, 3),
    block("e4", "fields", LONG, "reader", 0, 3),
    block("t1", "table", LONG, "rows", 1, 3, { listId: "people", fields: columns }),
    block("t2", "table", "People", "rows", 1, 3, { listId: "people", fields: columns }),
    block("t3", "table", UNBROKEN, "rows", 1, 6, { listId: "people", fields: columns }),
    block("w1", "fields", "Three quarters", "failed", 2, 9),
    block("w2", "fields", LONG, "failed", 2, 3),
  ],
  settings,
};

const sizes = [
  { name: "900x600", width: 900, height: 600, variables: false },
  { name: "900x600-variables", width: 900, height: 600, variables: true },
  { name: "1280x820", width: 1280, height: 820, variables: false },
  { name: "1280x820-variables", width: 1280, height: 820, variables: true },
];

for (const mode of ["use", "build"] as const) {
  for (const size of sizes) {
    test(`${mode}: cards are readable at ${size.name}`, async ({ app, api }) => {
      api.on("GET /local/people/7", { status: 404, json: { error: "Person not found", detail: UNBROKEN } });
      api.on("GET /local/people", { json: { people: [1, 2, 3].map((i) => ({ name: `Person number ${i}`, email: `person.${i}@example.test`, plan: "Business yearly", createdAt: "2026-12-25T10:00:00Z" })) } });
      await app.page.setViewportSize(size);
      await app.open({ section: "tools", theme: "light", tools: [tool], more: { "tool-open": tool.id, "tools-mode": mode } });
      await app.root.getByRole("button", { name: mode === "use" ? "Look up" : "Run with sample", exact: true }).click();
      if (mode === "build" && size.height === 600) await app.root.getByRole("tab", { name: "Page" }).click();
      await expect(app.root.getByRole("cell", { name: "Person number 3" }).first()).toBeAttached();
      if (size.variables) await app.page.getByRole("button", { name: "Variables", exact: true }).click();
      await app.page.waitForTimeout(300);
      await app.shot(`${mode}-${size.name}`);
      const seen = await app.root.locator(".tool-block").evaluateAll((cards, mode) => {
        const textBox = (el: Element) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return range.getBoundingClientRect();
        };
        const problems: string[] = [];
        for (const card of cards) {
          const name = card.closest("[data-block-id]")?.getAttribute("data-block-id") ?? card.querySelector(".tool-block-title")?.textContent ?? "?";
          const box = card.getBoundingClientRect();
          const inner = box.right - parseFloat(getComputedStyle(card).paddingRight);
          const out = (what: string, right: number) => right > inner + 1 && problems.push(`${name}: ${what} passes the card's padding by ${Math.round(right - inner)} px`);
          const title = card.querySelector(".tool-block-title");
          if (title) {
            const text = textBox(title);
            out("the title", text.right);
            for (const other of card.querySelectorAll(".tool-block-head-actions > *")) {
              const o = other.getBoundingClientRect();
              if (o.width && o.left < text.right - 1 && o.right > text.left + 1 && o.top < text.bottom - 1 && o.bottom > text.top + 1) problems.push(`${name}: the title is under ${other.className || other.tagName}`);
            }
          }
          for (const button of card.querySelectorAll<HTMLElement>(".tool-problem-actions button")) {
            out(`"${button.textContent}"`, button.getBoundingClientRect().right);
            if (mode === "use" && button.scrollWidth > button.clientWidth + 1) problems.push(`${name}: "${button.textContent}" is cut at ${button.clientWidth} of ${button.scrollWidth} px`);
          }
          for (const body of card.querySelectorAll<HTMLElement>(".tool-error-body, .tool-table-scroll")) {
            out(body.className, body.getBoundingClientRect().right);
            if (body.scrollWidth > body.clientWidth + 1 && !/auto|scroll/.test(getComputedStyle(body).overflowX)) problems.push(`${name}: ${body.className} is cut and does not scroll`);
          }
        }
        const pane = document.querySelector(".root-section:not([hidden]) .tool-pane")!;
        return { problems, widths: [...new Set(cards.map((c) => Math.round(c.getBoundingClientRect().width)))].sort((a, b) => a - b), sideways: pane.scrollWidth - pane.clientWidth };
      }, mode);
      expect(seen.sideways).toBeLessThanOrEqual(0);
      if (mode === "use") expect(seen.widths[0]).toBeGreaterThanOrEqual(220);
      expect(seen.problems).toEqual([]);
    });
  }
}
