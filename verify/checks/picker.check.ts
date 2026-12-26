import type { Locator } from "@playwright/test";
import { expect, test, type App } from "../check";
import type { Tool } from "../../src/lib/tools/types";

const person = (id: number) => ({
  person: { id, name: id === 1 ? "Ada Lovelace" : "Grace Hopper", city: id === 1 ? "London" : "New York", note: "", middle: null },
  orders: [{ total: 40.5 }, { total: 12 }, { total: 3 }, { total: id * 100 }],
});

async function runTwo(app: App, theme: "dark" | "light" = "dark") {
  await app.open({ theme });
  await app.page.getByText("Get person", { exact: true }).click();
  await app.command("Run with CSV");
  await app.root.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2\n") });
  await app.root.getByRole("button", { name: "Run 2 requests" }).click();
  await expect(app.root.getByRole("button", { name: /run explorer/ })).toBeVisible();
  await app.root.locator(".batch-results tbody tr").first().click();
  await app.root.locator(".call-detail .tabs").getByRole("button", { name: "Response" }).click();
}

/** The value the arrow keys are on: the answer has the focus and points at it. */
async function on(answer: Locator, value: Locator) {
  await expect(answer).toBeFocused();
  await expect(answer).toHaveAttribute("aria-activedescendant", (await value.getAttribute("id"))!);
}

/** The cells of one captured column, in row order. */
const column = (app: App, i: number) => app.root.locator(".batch-results tbody tr").locator(`td.capture-cell:nth-child(${5 + i})`);

for (const theme of ["dark", "light"] as const) {
  test(`a column by mouse and one by keyboard, ${theme}`, async ({ app, api }) => {
    for (const id of [1, 2]) api.on(`GET /local/people/${id}`, { json: person(id) });
    await app.page.setViewportSize({ width: 1280, height: 820 });
    await runTwo(app, theme);
    // Taken before anything that needs the picker, so `--base` has the same two pictures.
    await app.shot(`answer-${theme}`);
    await app.page.setViewportSize({ width: 900, height: 600 });
    await app.root.locator(".call-detail-body").scrollIntoViewIfNeeded();
    await app.shot(`small-answer-${theme}`);
    await app.page.setViewportSize({ width: 1280, height: 820 });
    const answer = app.root.getByRole("listbox", { name: "Answer" });
    await expect(answer).toBeVisible();

    const city = answer.getByRole("option", { name: "person.city" });
    await city.hover();
    await app.shot(`hover-${theme}`);
    await city.click();
    await app.shot(`chosen-${theme}`);
    await app.root.getByRole("button", { name: "Make a column" }).click();
    await expect(column(app, 0)).toHaveText(["London", "New York"]);
    await expect(app.root.locator("th.capture-col")).toHaveText(["City"]);

    // By keyboard from here: the focus is back on the value, and four more arrows reach the second total.
    await on(answer, city);
    for (let i = 0; i < 4; i++) await app.page.keyboard.press("ArrowDown");
    const total = answer.getByRole("option", { name: "orders[1].total" });
    await on(answer, total);
    await app.shot(`focus-${theme}`);
    await app.page.keyboard.press("Enter");
    await expect(app.root.getByRole("button", { name: "Make a column" })).toBeFocused();
    await expect(app.root.locator(".vp-said")).toContainText("Total, item 2");
    await app.page.keyboard.press("Enter");
    await on(answer, total);
    await expect(column(app, 1)).toHaveText(["12", "12"]);
    await expect(app.root.locator("th.capture-col")).toHaveText(["City", "Total, item 2"]);
    await app.shot(`columns-${theme}`);

    await app.page.keyboard.press("Enter");
    await expect(app.root.locator(".vp-said")).toContainText("This is already a column.");
    await expect(app.root.getByRole("button", { name: "Make a column" })).toHaveCount(0);

    // Escape leaves the answer, and Tab does not fall back into it.
    await answer.focus();
    await app.page.keyboard.press("Escape");
    await expect(answer).not.toBeFocused();
    await app.page.keyboard.press("Tab");
    expect(await answer.evaluate((el) => el.contains(document.activeElement))).toBe(false);
    await app.page.keyboard.press("Shift+Tab");
    await expect(answer).toBeFocused();

    await app.page.setViewportSize({ width: 900, height: 600 });
    await answer.scrollIntoViewIfNeeded();
    await city.click();
    await expect(app.root.locator(".vp-bar")).toBeInViewport({ ratio: 1 });
    await app.shot(`small-${theme}`);
    await city.hover();
    await app.shot(`small-hover-${theme}`);
    await app.page.keyboard.press("ArrowDown");
    await app.shot(`small-focus-${theme}`);
    await app.root.locator(".batch-results .results-scroll").evaluate((el) => (el.scrollLeft = el.scrollWidth));
    await expect(app.root.locator(".batch-results th.capture-col").last()).toBeInViewport({ ratio: 1 });
    await app.shot(`small-columns-${theme}`);

    // The columns are in the saved run and in the request's rules.
    await app.root.getByRole("button", { name: /run explorer/ }).click();
    await expect(app.root.locator(".run-explorer th.capture-col")).toHaveText(["City", "Total, item 2"]);
    await expect(app.root.locator(".run-explorer tbody tr").first().locator("td.capture-cell")).toHaveText(["London", "12"]);
    const rules = await app.stored<[string, { label: string; path: string }[]][]>("batch-captures");
    expect(rules[0][1].map((r) => r.path)).toEqual(["$.person.city", "$.orders[1].total"]);
  });
}

test("a drag across values copies the text as shown and picks nothing", async ({ app, api }) => {
  for (const id of [1, 2]) api.on(`GET /local/people/${id}`, { json: person(id) });
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await runTwo(app);
  const answer = app.root.getByRole("listbox", { name: "Answer" });
  const from = (await answer.getByRole("option", { name: "person.name" }).boundingBox())!;
  const to = (await answer.getByRole("option", { name: "person.city" }).boundingBox())!;
  await app.page.mouse.move(from.x + 1, from.y + from.height / 2);
  await app.page.mouse.down();
  await app.page.mouse.move(to.x + to.width - 1, to.y + to.height / 2, { steps: 8 });
  await app.page.mouse.up();
  const selected = await app.page.evaluate(() => window.getSelection()!.toString().replaceAll("\r\n", "\n"));
  expect(selected).toBe('"Ada Lovelace",\n    "city": "London"');
  // The keys themselves copy. The shared clipboard is left alone, so what the keys would copy is read from the event.
  const copied = await app.page.evaluate(() => {
    let text = "";
    const read = (e: ClipboardEvent) => {
      text = window.getSelection()!.toString();
      e.preventDefault();
    };
    document.addEventListener("copy", read, { once: true });
    document.execCommand("copy");
    return text.replaceAll("\r\n", "\n");
  });
  expect(copied).toBe(selected);
  await expect(app.root.getByRole("button", { name: "Make a column" })).toHaveCount(0);
  await expect(answer.locator(".vp-chosen")).toHaveCount(0);
  await app.shot("selected");

  // A drag inside one value selects it and picks nothing either.
  const city = answer.getByRole("option", { name: "person.city" });
  await app.page.mouse.click(5, 5);
  await app.page.mouse.move(to.x + 10, to.y + to.height / 2);
  await app.page.mouse.down();
  await app.page.mouse.move(to.x + to.width - 10, to.y + to.height / 2, { steps: 5 });
  await app.page.mouse.up();
  await expect(city).not.toHaveClass(/vp-chosen/);
});

test("a 1 MB answer opens fast, scrolls, and copies as a whole", async ({ app, api }) => {
  const rows = Array.from({ length: 14000 }, (_, i) => ({ id: i, name: `Person ${i}`, tags: ["a", "b"], active: i % 2 === 0, note: null }));
  const big = { big: "9007199254740993", items: rows, long: "x".repeat(3000), wide: "漢".repeat(300) };
  const body = JSON.stringify(big).replace('"9007199254740993"', "9007199254740993");
  expect(body.length).toBeGreaterThan(1_000_000);
  api.on("GET /local/people/1", { body, headers: { "content-type": "application/json" } });
  api.on("GET /local/people/2", { body: "<p>not json</p>" });
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await runTwo(app);
  await app.root.locator(".batch-results tbody tr").nth(1).click();
  const rowOne = app.root.locator(".batch-results tbody tr").filter({ has: app.page.locator("td:first-child", { hasText: /^1$/ }) });
  await expect(app.root.locator(".vp-why")).toContainText("not JSON");
  await app.shot("not-json");

  // From the click to the answer being drawn.
  const ms = await rowOne.evaluate(
    (row) =>
      new Promise<number>((done) => {
        const t0 = performance.now();
        (row as HTMLElement).click();
        const look = () => (document.querySelector(".vp-chunk") ? requestAnimationFrame(() => done(performance.now() - t0)) : requestAnimationFrame(look));
        look();
      }),
  );
  console.log(`1 MB answer (${body.length} characters) drawn in ${Math.round(ms)} ms`);
  expect(ms).toBeLessThan(300);

  const answer = app.root.getByRole("listbox", { name: "Answer" });
  const whole = await answer.evaluate((el) => {
    window.getSelection()!.selectAllChildren(el);
    const text = window.getSelection()!.toString().replaceAll("\r\n", "\n");
    window.getSelection()!.removeAllRanges();
    return text;
  });
  expect(whole.split("\n").length).toBe(JSON.stringify(big, null, 2).split("\n").length);
  expect(whole).toContain('"name": "Person 13999"');
  expect(whole).toContain("9007199254740993");

  // Frames while the whole answer is scrolled past.
  const worst = await answer.evaluate(
    (el) =>
      new Promise<number>((done) => {
        const gaps: number[] = [];
        let last = performance.now();
        const step = () => {
          const now = performance.now();
          gaps.push(now - last);
          last = now;
          el.scrollTop += 600;
          if (gaps.length < 90) requestAnimationFrame(step);
          else done(gaps.sort((a, b) => a - b)[Math.floor(gaps.length * 0.95)]);
        };
        requestAnimationFrame(step);
      }),
  );
  console.log(`scrolling: 95th percentile frame ${Math.round(worst)} ms`);
  expect(worst).toBeLessThan(50);

  // The end of the list is as usable as the start, and the number too large to read exactly is refused.
  const first = answer.getByRole("option", { name: /^big:/ });
  await answer.evaluate((el) => (el.scrollTop = 0));
  await first.click();
  await expect(app.root.locator(".vp-said")).toContainText("more digits");
  // No line is wider than its chunk, which would cut it off: wide characters, then a long value opened.
  const clipped = () => answer.evaluate((el) => [...el.querySelectorAll(".vp-chunk")].filter((c) => c.scrollWidth > c.clientWidth).length);
  await answer.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(answer.getByRole("option", { name: /^wide:/ })).toBeVisible();
  expect(await clipped()).toBe(0);
  await answer.evaluate((el) => (el.scrollTop = 0));

  await app.page.keyboard.press("End");
  await on(answer, answer.getByRole("option", { name: /^wide:/ }));
  await app.page.keyboard.press("ArrowUp");
  await app.page.keyboard.press("Enter");
  await app.root.getByRole("button", { name: "Show it all" }).click();
  await expect(answer.getByRole("option", { name: /^long:/ })).toHaveText(`"${"x".repeat(3000)}"`);
  expect(await clipped()).toBe(0);
  await app.root.getByRole("button", { name: "Make a column" }).click();
  await expect(app.root.locator("th.capture-col")).toHaveText(["Long"]);
});

test("Tools still picks a field from its sample tree", async ({ app, api }) => {
  api.on("GET /local/people/7", { json: person(1) });
  const tool: Tool = {
    id: "who",
    name: "Who",
    description: "",
    inputs: [{ name: "id", label: "Person ID", kind: "text", default: "7" }],
    calls: [{ id: "c1", name: "Person", requestId: "get-person", mappings: { id: { input: "id" } }, write: false }],
    blocks: [{ id: "b1", type: "fields", title: "Person", fields: [], row: 0, callId: "c1" }],
    settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: false },
  };
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ section: "tools", tools: [tool], more: { "tool-open": "who", "tools-mode": "build" } });
  await app.root.getByRole("button", { name: /^Run with sample/ }).click();
  await app.root.getByRole("button", { name: "Connect Person", exact: true }).click();
  const connect = app.page.getByRole("dialog", { name: "Connect fields block" });
  await connect.getByRole("button", { name: /^3 *Fields/ }).or(connect.getByRole("tab", { name: /Fields/ })).click();
  await connect.locator(".json-pick[data-path='$.person.city']").click();
  await expect(connect.locator(".json-line.picked [data-path='$.person.city']")).toBeVisible();
});
