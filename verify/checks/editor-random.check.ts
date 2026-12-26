// Random typing, Discard, Undo, saving, snippets and switching. After every few steps the editor, the stored request
// and what a person would expect must be the same text: nothing lost and nothing doubled.
import type { Locator } from "@playwright/test";
import { expect, suite, test, testCase } from "../check";
import { API, collections, request, saved } from "../data";
import type { RequestDef } from "../../src/lib/types";

function random(seed: number) {
  let s = seed * 7919;
  return (n: number) => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return Math.floor((s / 0x80000000) * n);
  };
}

/** The whole text, read from the editor itself: long texts are only partly on the page. */
const text = (editor: Locator) =>
  editor.evaluate((el) => {
    const tile = (el as unknown as { cmTile?: { root: { view: { state: { doc: object } } } } }).cmTile;
    if (!tile) throw new Error("The editor keeps its view somewhere else now. Update this check.");
    return String(tile.root.view.state.doc);
  });

const parts: Record<string, { tab: RegExp; name: string; field: keyof RequestDef; start: string; def: Partial<RequestDef> }> = {
  Body: { tab: /^Body/, name: "Request body", field: "body", start: "seed", def: { method: "POST", bodyMode: "text", body: "seed" } },
  Scripts: { tab: /^Scripts/, name: "Pre-request script", field: "preScript", start: "let seed", def: { preScript: "let seed" } },
  "GraphQL variables": { tab: /^Body/, name: "GraphQL variables", field: "graphqlVariables", start: "1", def: { method: "POST", bodyMode: "graphql", body: "{ a }", graphqlVariables: "1" } },
};

for (const [part, { tab, name, field, start, def }] of Object.entries(parts)) {
  for (const seed of [1, 2]) {
    test(`${part} keeps every edit through random steps (${seed})`, async ({ app }) => {
      const next = random(seed);
      const { keyboard } = app.page;
      await app.open({ collections: [{ ...collections[0], items: [saved(request("target", `${API}/local/t`, { name: "Target", ...def })), ...collections[0].items] }] });
      const tree = (item: string) => app.root.locator(".tree-main").filter({ hasText: item });
      const tabs = app.root.locator("#request-panel");
      const editor = tabs.getByRole("textbox", { name });
      await tree("Target").dblclick();
      await tabs.getByRole("tab", { name: tab }).click();
      let expected = start;
      let kept = start;
      let discarded: string | null = null;
      const steps: string[] = [];
      for (let i = 0; i < 45; i++) {
        const step = next(10);
        if (step < 5) {
          const typed = step === 4 ? "" : `${"abcdefgh"[next(8)]}${i}`;
          steps.push(typed ? `type ${typed}` : "Backspace");
          await editor.click();
          await keyboard.press("Control+End");
          if (typed) await keyboard.type(typed);
          else await keyboard.press("Backspace");
          expected = typed ? expected + typed : expected.slice(0, -1);
          discarded = null;
        } else if (step === 5 && expected !== kept) {
          steps.push("Discard");
          await app.root.getByRole("button", { name: /^Discard changes/ }).click();
          [discarded, expected] = [expected, kept];
        } else if (step === 6 && discarded !== null) {
          steps.push("Undo");
          await app.page.getByRole("button", { name: "Undo", exact: true }).last().click();
          [expected, discarded] = [discarded, null];
        } else if (step === 7) {
          steps.push("another request and back");
          await tree("List people").click();
          await tree("Target").click();
        } else if (step === 8) {
          steps.push("Headers and back");
          await tabs.getByRole("tab", { name: /^Headers/ }).click();
          await tabs.getByRole("tab", { name: tab }).click();
        } else if (step === 9) {
          steps.push("save");
          await keyboard.press("Control+s");
          kept = expected;
        }
        if (i % 3 !== 2) continue;
        const stored = async () => (await app.stored<{ tabs: { def: RequestDef }[] }>("tabs")).tabs.find((t) => t.def.name === "Target")?.def[field];
        await expect.poll(async () => [await text(editor), await stored()], { message: steps.slice(-8).join(", "), timeout: 2000 }).toEqual([expected, expected]);
      }
    });
  }
}

test("Testing scripts keep every edit through random steps", async ({ app }) => {
  const next = random(11);
  const { keyboard } = app.page;
  const cases = ["one", "two"].map((id) => ({ ...testCase(id, `Case ${id}`, `${API}/local/${id}`, []), preScript: `let ${id}`, postScript: `let ${id}Post` }));
  await app.open({ section: "testing", suites: [suite("s", "S", cases)], more: { "test-open-suite": "s" } });
  const expected: Record<string, string> = Object.fromEntries(cases.flatMap((c) => [[`${c.id} pre`, c.preScript], [`${c.id} post`, c.postScript]]));
  const editor = app.root.getByRole("textbox", { name: /script$/ });
  let [open, phase] = ["one", "pre"];
  const steps: string[] = [];
  const show = async () => {
    const closed = app.root.locator(`.case-open[title^="Open Case ${open}"]`);
    if (await closed.count()) await closed.click();
    await app.root.getByRole("tab", { name: phase === "pre" ? /^Pre-request/ : /^Post-response/ }).click();
  };
  await show();
  for (let i = 0; i < 40; i++) {
    const step = next(7);
    const at = `${open} ${phase}`;
    if (step < 5) {
      if (step > 2) {
        const snippet = app.root.locator(".script-snippets .link-btn").nth(next(2));
        expected[at] = `${expected[at].trimEnd()}\n\n${await snippet.getAttribute("title")}\n`;
        steps.push("snippet");
        await snippet.click();
      }
      steps.push(`type //${i}`);
      await editor.click();
      await keyboard.press("Control+End");
      await keyboard.type(`//${i}`);
      expected[at] += `//${i}`;
    } else {
      if (step === 5) phase = phase === "pre" ? "post" : "pre";
      else open = open === "one" ? "two" : "one";
      steps.push(`${open} ${phase}`);
      await show();
    }
    if (i % 3 !== 2) continue;
    const stored = async () => Object.fromEntries((await app.stored<{ cases: typeof cases }[]>("test-suites"))[0].cases.flatMap((c) => [[`${c.id} pre`, c.preScript], [`${c.id} post`, c.postScript]]));
    await expect.poll(async () => [await text(editor), await stored()], { message: steps.slice(-8).join(", "), timeout: 2000 }).toEqual([expected[`${open} ${phase}`], expected]);
  }
});
