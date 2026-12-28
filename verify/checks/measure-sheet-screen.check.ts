// The sheet on screen with 10,000 rows and 20 columns: the limits of section 6 of the plan for beta/ux. Made-up data.
// Each limit is then measured with a planted slowdown, which has to fail. The rows without a screen are in measure-sheet.
import type { Limits } from "../lib/measure.mjs";
import { collections, expect, request, saved, test, type App } from "../measure";
import type { Step } from "../measure";
import { count, csvFile, dropFile, grid, openAnswer, row, sendRows } from "../sheet";

const COLUMNS = Array.from({ length: 20 }, (_, c) => `c${c}`);
const table = (rows: number, between: string) => Array.from({ length: rows }, (_, r) => COLUMNS.map((_, c) => `value ${(r * 7919 + c * 31) % 10007} of ${c}`).join(between)).join("\n");
const CSV = csvFile(`${COLUMNS.join(",")}\n${table(10_000, ",")}\n`, "big.csv");

interface Planted extends Window {
  busy: (ms: number) => void;
  text?: string;
}

async function open(app: App, rows = true) {
  const item = (id: string, name: string) => saved(request(id, "{{baseUrl}}/things?a={{c0}}&b={{c1}}", { name }));
  await app.open({ collections: [{ ...collections[0], items: [item("things", "Get thing"), item("other", "Another")] }] });
  await app.openItem("Get thing");
  if (!rows) return;
  await dropFile(app.page.locator("#request-panel"), CSV);
  await expect(row(app, 1)).toBeVisible({ timeout: 20_000 });
  // The rows are saved in the background.
  await app.page.waitForTimeout(1500);
}

/** Keeps the page busy for so long at each of these events, before the app hears of them. */
const plant = (app: App, type: string, ms: number) =>
  app.page.evaluate(
    ([t, time]) => {
      const stop = new AbortController();
      const w = window as unknown as { unplant?: () => void };
      w.unplant?.();
      w.unplant = () => stop.abort();
      const busy = () => {
        for (const end = performance.now() + Number(time); performance.now() < end; );
      };
      if (t === "every second") {
        const timer = setInterval(busy, 1000);
        stop.signal.addEventListener("abort", () => clearInterval(timer));
      } else window.addEventListener(String(t), busy, { capture: true, signal: stop.signal });
    },
    [type, ms],
  );
const unplant = (app: App) => app.page.evaluate(() => (window as unknown as { unplant?: () => void }).unplant?.());

type Measure = (name: string, step: Step) => Promise<unknown>;
/** Measures it, and proves that a slowdown would be noticed. */
async function both(app: App, measure: Measure, name: string, step: Step & { limits: Limits }, type: string, ms: number) {
  await measure(name, step);
  const { reset } = step;
  await expect(
    measure(`${name}, slowed down`, {
      ...step,
      times: 1,
      reset: async () => {
        await unplant(app);
        await reset?.();
        await plant(app, type, ms);
      },
    }),
  ).rejects.toThrow("slowed down");
  await unplant(app);
}

const top = (app: App) => grid(app).evaluate((el) => ((el.scrollTop = 0), new Promise((r) => setTimeout(r, 200))));
/** From the top to the bottom, in steps of a frame. */
const scroll = (app: App) => () =>
  grid(app).evaluate(async (box) => {
    const bottom = box.scrollHeight - box.clientHeight;
    if (bottom < 100_000) throw new Error("There is not enough to scroll.");
    for (let i = 0; i <= 90; i++) {
      box.scrollTop = (bottom * i) / 90;
      await new Promise(requestAnimationFrame);
    }
  });

/** Letters into a cell: from the key to the editor that shows it, and from Enter to the cell that shows the new value. */
async function typing(app: App, measure: Measure, when: string, slow: boolean) {
  const cellAt = row(app, 3).locator('[data-col="2"]');
  const letter: Step & { limits: Limits } = {
    reset: async () => {
      await app.page.keyboard.press("Escape");
      await cellAt.click();
      await expect(app.page.locator(".rs-editor")).toHaveCount(0);
    },
    run: () => app.page.keyboard.press("x"),
    done: () => document.querySelector<HTMLTextAreaElement>(".rs-editor")?.value === "x",
    limits: { ms: 100 },
  };
  let turn = 0;
  const enter: Step & { limits: Limits } = {
    reset: async () => {
      await app.page.keyboard.press("Escape");
      await cellAt.click();
      await app.page.keyboard.type(`typed ${++turn}`);
      await expect(app.page.locator(".rs-editor")).toHaveValue(`typed ${turn}`);
      await app.page.evaluate((n) => (document.body.dataset.typed = `typed ${n}`), turn);
    },
    run: () => app.page.keyboard.press("Enter"),
    done: () => !document.querySelector(".rs-editor") && [...document.querySelectorAll('.rs-body [data-col="2"]')].some((cell) => cell.textContent === document.body.dataset.typed),
    limits: { ms: 100 },
  };
  for (const [name, step] of [[`a letter in a cell${when}`, letter], [`Enter in a cell${when}`, enter]] as const) {
    if (slow) await both(app, measure, name, step, "keydown", 100);
    else await measure(name, step);
  }
}

test("10,000 x 20: scroll, and the cells in the page", async ({ app, measure }) => {
  test.setTimeout(120_000);
  await open(app);
  const step = { reset: () => top(app), run: scroll(app), count: ".rs-grid [role=gridcell], .rs-grid [role=rowheader], .rs-grid [role=columnheader]" };
  await both(app, measure, "scroll 10,000 x 20 from top to bottom", { ...step, limits: { frameMs: 33, elements: 2000 } }, "scroll", 40);
  await grid(app).evaluate((el) => {
    for (let i = 0; i < 2000; i++) el.append(Object.assign(document.createElement("i"), { role: "gridcell", hidden: true }));
  });
  await expect(measure("scroll with 2,000 cells more", { ...step, times: 1, limits: { elements: 2000 } })).rejects.toThrow("elements is");
});

test("10,000 x 20: typing in a cell", async ({ app, measure }) => {
  test.setTimeout(120_000);
  await open(app);
  await typing(app, measure, " of 10,000 x 20", true);
});

test("10,000 x 20: paste", async ({ app, measure }) => {
  test.setTimeout(120_000);
  await open(app, false);
  await app.command("Add rows or a CSV");
  await app.page.evaluate((text) => ((window as unknown as Planted).text = text), `${COLUMNS.join("\t")}\n${table(10_000, "\t")}`);
  const step: Step & { limits: Limits } = {
    times: 3,
    reset: async () => {
      await grid(app).focus();
      if (await row(app, 1).count()) await app.page.keyboard.press("Control+z");
      await expect(row(app, 1)).toHaveCount(0);
      await app.page.waitForTimeout(800);
    },
    run: () =>
      grid(app).evaluate((el) => {
        const data = new DataTransfer();
        data.setData("text/plain", (window as unknown as Planted).text!);
        el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      }),
    done: () => Number(document.querySelector(".rs-grid")!.getAttribute("aria-rowcount")) > 10_000 && document.querySelectorAll(".rs-body .rs-row").length > 5,
    limits: { ms: 2000 },
  };
  await both(app, measure, "paste 10,000 x 20 on screen", step, "paste", 2000);
});

test("10,000 x 20: open a saved sheet", async ({ app, measure }) => {
  test.setTimeout(120_000);
  await open(app);
  const step: Step & { limits: Limits } = {
    reset: async () => {
      await app.openItem("Another");
      await app.start();
      await expect(app.page.getByRole("grid")).toHaveCount(0);
      await app.page.waitForTimeout(500);
    },
    run: () => app.openItem("Get thing"),
    done: () => document.querySelectorAll(".rs-body .rs-row").length > 5,
    limits: { ms: 1000 },
  };
  await both(app, measure, "open a saved sheet of 10,000 x 20 on screen", step, "click", 1000);
});

test("10,000 x 20: results at 200 a second with rows open, while someone scrolls and types", async ({ app, measure }) => {
  test.setTimeout(180_000);
  await open(app);
  // Answers come from the page itself, five at a time and 25 ms each: 200 a second. The first twenty fail, so ten rows open.
  await app.page.evaluate(() => {
    let sent = 0;
    let next = performance.now();
    window.fetch = async () => {
      const failed = ++sent <= 20;
      next = Math.max(next + 5, performance.now());
      await new Promise((r) => setTimeout(r, next - performance.now()));
      return new Response(JSON.stringify({ id: sent, name: "x".repeat(500) }), { status: failed ? 404 : 200, headers: { "content-type": "application/json" } });
    };
  });
  await sendRows(app).click();
  await expect(row(app, 10)).toHaveClass(/failed/);
  for (let n = 1; n <= 10; n++) await openAnswer(app, n);
  const sent = async () => Number((await count(app).innerText()).replace(/ of.*|\D/g, ""));
  const wait = { run: () => app.page.waitForTimeout(4000), times: 1 };
  const [from, began] = [await sent(), Date.now()];
  await measure("results at 200 a second, 10 rows open", { ...wait, limits: { longTaskMs: 200, frameMs: 33 } });
  const rate = ((await sent()) - from) / ((Date.now() - began) / 1000);
  expect(rate, "results a second").toBeGreaterThan(140);
  await measure("scroll while results come in", { reset: () => top(app), run: scroll(app), times: 2, limits: { frameMs: 33 } });
  await top(app);
  await typing(app, measure, " while results come in", false);
  await app.page.keyboard.press("Escape");
  await plant(app, "every second", 210);
  await expect(measure("results, slowed down", { ...wait, limits: { longTaskMs: 200 } })).rejects.toThrow("slowed down");
  await unplant(app);
  expect(await count(app).innerText(), "the run went on through all of it").toMatch(/ sent$/);
  await app.page.getByRole("button", { name: /^Stop/ }).click();
  await expect(count(app)).toContainText("passed");
});
