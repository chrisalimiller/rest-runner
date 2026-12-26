// Keeping your place in a suite, and the caret in its description.
import type { Locator, Page } from "@playwright/test";
import { assertion, expect, suite, test, testCase, type Seed } from "../check";

const cases = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => testCase(`${prefix}${i}`, `Case ${i}`, "{{baseUrl}}/people", [assertion(`${prefix}s${i}`, "status", "", "eq", "200")]));
const TEXT = "Runs once for each row of the CSV.";
const first = { ...suite("first", "First suite", cases(25, "a")), description: TEXT };
const seed: Seed = { section: "testing", suites: [first, suite("second", "Second suite", cases(25, "b"))], more: { "test-open-suite": "first" } };
const size = (page: Page, width: number, height: number) => page.setViewportSize({ width, height });
const nav = (root: Locator) => root.getByRole("navigation", { name: "Suites and test runs" });

// In a short window the whole suite scrolls, in a tall one only its cases.
for (const [w, h, part] of [[900, 600, "main.suite-doc"], [1280, 850, ".suite-steps"]] as const) {
  test(`editing, reordering and running a suite keep your place at ${w}x${h}`, async ({ app, api }) => {
    api.on("GET /local/people", { json: [] });
    await size(app.page, w, h);
    await app.open(seed);
    const scroller = app.root.locator(part);
    const top = () => scroller.evaluate((e) => Math.round(e.scrollTop));
    const stays = async (what: string) => {
      await app.page.waitForTimeout(300);
      expect.soft(await top(), what).toBeGreaterThan(450);
      await scroller.evaluate((e) => (e.scrollTop = 500));
    };
    await scroller.evaluate((e) => (e.scrollTop = 500));
    expect(await top()).toBe(500);

    // In a short window the browser itself scrolls to a name being typed in.
    if (h > 700) {
      await app.root.getByRole("textbox", { name: "Suite name" }).fill("Renamed suite");
      await stays("after renaming the suite");
    }

    const handles = app.root.getByRole("button", { name: /^Reorder case/ });
    const visible = await handles.evaluateAll((all) => all.findIndex((e) => e.getBoundingClientRect().top > 300));
    const handle = handles.nth(visible);
    await handle.evaluate((e) => (e as HTMLElement).focus({ preventScroll: true }));
    await app.page.keyboard.press("Space");
    await app.page.keyboard.press("ArrowDown");
    await app.page.keyboard.press("Space");
    await stays("after reordering");

    await app.root.getByRole("button", { name: "Run suite" }).evaluate((e) => (e as HTMLElement).click());
    await expect(app.root.getByRole("complementary", { name: "Last run" }).getByRole("button", { name: "Open report" })).toBeVisible();
    await stays("after a run");

    await nav(app.root).getByRole("button", { name: /Second suite/ }).click();
    await expect(app.root.getByRole("textbox", { name: "Suite name" })).toHaveValue("Second suite");
    await expect.poll(top, "another suite starts at its top").toBe(0);
  });
}

const description = (root: Locator) => root.getByRole("textbox", { name: "Suite description" });
const state = (field: Locator) => field.evaluate((el) => ({ value: (el as HTMLTextAreaElement).value, caret: (el as HTMLTextAreaElement).selectionStart }));
/** Copies text from a plain text box and pastes it over [from, to], as a person does. */
async function paste(field: Locator, text: string, from: number, to = from) {
  const keyboard = field.page().keyboard;
  await field.page().evaluate((t) => {
    const box = document.body.appendChild(Object.assign(document.createElement("textarea"), { id: "copy-from", value: t }));
    box.focus();
    box.select();
  }, text);
  await keyboard.press("Control+c");
  await field.page().evaluate(() => document.getElementById("copy-from")!.remove());
  await field.focus();
  await field.evaluate((el, [a, b]) => (el as HTMLTextAreaElement).setSelectionRange(a, b), [from, to]);
  await keyboard.press("Control+v");
}

test("typing goes on after a paste of several lines", async ({ app }) => {
  await app.open(seed);
  const field = description(app.root);
  await paste(field, "one\ntwo\n\nthree ", 5);
  await expect(field).toHaveValue("Runs one two three once for each row of the CSV.");
  expect.soft((await state(field)).caret, "the caret is after the paste").toBe(19);
  await app.page.keyboard.type("XY");
  await expect(field).toHaveValue("Runs one two three XYonce for each row of the CSV.", { timeout: 1000 });
});

test("Undo takes back a paste of one line and typing, with the caret where it was", async ({ app }) => {
  await app.open(seed);
  const field = description(app.root);
  await paste(field, "one two ", 5);
  await expect(field).toHaveValue("Runs one two once for each row of the CSV.");
  await app.page.keyboard.press("Control+z");
  await expect(field).toHaveValue(TEXT);
  expect((await state(field)).caret).toBe(5);
});
