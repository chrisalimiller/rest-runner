// Typing, pasting and dropping into a suite's description, each with Undo and Redo. What is saved is always what the box shows.
import type { Locator } from "@playwright/test";
import { expect, suite, test, type Seed } from "../check";

const TEXT = "Runs once for each row of the CSV.";
const seed: Seed = {
  section: "testing",
  suites: [{ ...suite("first", "First suite", []), description: TEXT }, { ...suite("second", "Second suite", []), description: "The other one." }],
  more: { "test-open-suite": "first" },
};
type App = Parameters<Parameters<typeof test>[2]>[0]["app"];

const description = (root: Locator) => root.getByRole("textbox", { name: "Suite description" });
const caret = (field: Locator) => field.evaluate((el) => (el as HTMLTextAreaElement).selectionStart);
/** The box shows `text`, and so do the saved suites. */
async function shows(app: App, text: string, what: string) {
  await expect.soft(description(app.root), `${what}: on screen`).toHaveValue(text, { timeout: 1000 });
  await expect.soft.poll(async () => (await app.stored<{ description: string }[]>("test-suites"))[0].description, { message: `${what}: saved`, timeout: 1000 }).toBe(text);
}
/** Presses a key until the text stops changing, and returns each text on the way. */
async function walk(app: App, key: string): Promise<string[]> {
  const field = description(app.root);
  const seen = [await field.inputValue()];
  for (let i = 0; i < 40; i++) {
    await app.page.keyboard.press(key);
    await app.page.waitForTimeout(60);
    const now = await field.inputValue();
    if (now === seen.at(-1)) break;
    seen.push(now);
  }
  return seen;
}
/** Selects `text` on the page and drags it with the mouse to the end of the description. */
async function drop(app: App, text: string) {
  await app.page.evaluate((t) => {
    const from = document.body.appendChild(Object.assign(document.createElement("pre"), { id: "drag-from", textContent: t }));
    from.style.cssText = "position:fixed;left:8px;bottom:60px;margin:0;z-index:99999;background:#fff;color:#000;font:16px monospace;user-select:text";
    getSelection()!.selectAllChildren(from);
  }, text);
  const from = (await app.page.locator("#drag-from").boundingBox())!;
  const field = description(app.root);
  const to = (await field.boundingBox())!;
  await app.page.mouse.move(from.x + 8, from.y + 8);
  await app.page.mouse.down();
  await app.page.mouse.move(from.x + 40, from.y - 20, { steps: 4 });
  await app.page.mouse.move(to.x + to.width - 6, to.y + to.height / 2, { steps: 8 });
  await app.page.mouse.up();
  await app.page.evaluate(() => document.getElementById("drag-from")!.remove());
}

for (const [what, pasted, clean] of [
  ["one line", "one two ", "one two "],
  ["several lines", "one\ntwo\n\nthree ", "one two three "],
  ["a line break at each end", "\none\n", " one "],
  ["only a line break", "\n", " "],
] as const) {
  test(`pasting ${what}, then Undo and Redo`, async ({ app }) => {
    await app.open(seed);
    const field = description(app.root);
    const done = TEXT.slice(0, 5) + clean + TEXT.slice(5);
    await app.paste(field, pasted, 5);
    await shows(app, done, "pasted");
    expect.soft(await caret(field), "the caret is after it").toBe(5 + clean.length);
    await app.page.keyboard.press("Control+z");
    await shows(app, TEXT, "undone");
    expect.soft(await caret(field), "the caret is back").toBe(5);
    await app.page.keyboard.press("Control+y");
    await shows(app, done, "redone");
    await app.page.keyboard.type("XY");
    await shows(app, TEXT.slice(0, 5) + clean + "XY" + TEXT.slice(5), "typed on");
  });
}

test("pasting several lines over a selection, then Undo and Redo", async ({ app }) => {
  await app.open(seed);
  const field = description(app.root);
  await app.paste(field, "every\nsingle", 10, 18);
  const done = "Runs once every single row of the CSV.";
  await shows(app, done, "pasted");
  await app.page.keyboard.press("Control+z");
  await shows(app, TEXT, "undone");
  await app.page.keyboard.press("Control+Shift+z");
  await shows(app, done, "redone");
});

test("typing around a paste of several lines: Undo walks back to the start and Redo to the end", async ({ app }) => {
  await app.open(seed);
  const field = description(app.root);
  await field.focus();
  await app.page.keyboard.press("End");
  await app.page.keyboard.type(" Then");
  await app.paste(field, " it\nstops", TEXT.length + 5);
  await app.page.keyboard.type(", mostly");
  await app.page.keyboard.press("Enter");
  const done = `${TEXT} Then it stops, mostly`;
  await shows(app, done, "typed and pasted");
  const back = await walk(app, "Control+z");
  await shows(app, TEXT, `undone, by way of ${back.join(" | ")}`);
  for (const text of back) expect.soft(done.startsWith(text), `"${text}" is a step on the way`).toBe(true);
  const forth = await walk(app, "Control+y");
  await shows(app, done, `redone, by way of ${forth.join(" | ")}`);
});

test("a very long paste is quick, and Undo takes all of it back", async ({ app }) => {
  await app.open(seed);
  const field = description(app.root);
  const lines = Array.from({ length: 1000 }, (_, i) => `Line ${i} of a very long text`);
  await app.paste(field, lines.join("\n"), 0, TEXT.length);
  await shows(app, lines.join(" "), "pasted");
  await app.page.keyboard.press("Control+z");
  await shows(app, TEXT, "undone");
});

test("dropping one line, then Undo and Redo", async ({ app }) => {
  await app.open(seed);
  await drop(app, " Twice.");
  await shows(app, `${TEXT} Twice.`, "dropped");
  await app.page.keyboard.press("Control+z");
  await shows(app, TEXT, "undone");
  await app.page.keyboard.press("Control+y");
  await shows(app, `${TEXT} Twice.`, "redone");
});

test("dropping several lines puts them on one line, and typing goes on in it", async ({ app }) => {
  await app.open(seed);
  await drop(app, " Twice\nor more.");
  await shows(app, `${TEXT} Twice or more.`, "dropped");
  await app.page.keyboard.press("End");
  await app.page.keyboard.type(" Yes.");
  await shows(app, `${TEXT} Twice or more. Yes.`, "typed on");
});

test("Undo in another suite does not bring back the first suite's text", async ({ app }) => {
  await app.open(seed);
  const field = description(app.root);
  await app.paste(field, "one\ntwo ", 5);
  await shows(app, "Runs one two once for each row of the CSV.", "pasted");
  await app.root.getByRole("navigation", { name: "Suites and test runs" }).getByRole("button", { name: /Second suite/ }).click();
  await expect(field).toHaveValue("The other one.");
  await field.focus();
  await app.page.keyboard.press("Control+z");
  await app.page.waitForTimeout(300);
  await app.shot("undo-in-another-suite");
  expect.soft(await field.inputValue()).toBe("The other one.");
  const saved = await app.stored<{ description: string }[]>("test-suites");
  expect(saved.map((s) => s.description)).toEqual(["Runs one two once for each row of the CSV.", "The other one."]);
});
