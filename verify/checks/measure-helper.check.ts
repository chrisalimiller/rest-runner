// The measure helper itself, on a page that answers after a known time.
import { expect, test } from "../measure";

const blank = `http://127.0.0.1:${process.env.RR_VERIFY_PORT ?? 47631}/__rr/blank`;
const html = `<button>go</button><p></p><script>
  document.querySelector("button").onclick = () => {
    const show = () => (document.querySelector("p").textContent = "ready");
    if (document.title === "later") return setTimeout(show, 200);
    for (const end = performance.now() + 200; performance.now() < end; );
    show();
  };
</script>`;

test("a step that takes 200 ms shows 200 ms, and at most the frame it ends on", async ({ app, measure }) => {
  await app.page.goto(blank);
  await app.page.setContent(html);
  for (const kind of ["at once", "later"]) {
    const numbers = await measure(`200 ms, ${kind}`, {
      reset: () => app.page.evaluate((title) => ((document.title = title), (document.querySelector("p")!.textContent = "")), kind),
      run: () => app.page.locator("button").click(),
      done: () => document.querySelector("p")!.textContent === "ready",
    });
    expect(numbers.ms).toBeGreaterThanOrEqual(200);
    // One frame of 16.7 ms, and a few for the click and the timer.
    expect(numbers.ms).toBeLessThan(224);
    if (kind === "at once") expect(numbers.longTaskMs).toBeGreaterThanOrEqual(199);
  }
});

test("a `done` that is never true says so, with the name of the step", async ({ app, measure }) => {
  test.setTimeout(6_000);
  await app.page.goto(blank);
  await expect(measure("press a key", { run: () => app.page.keyboard.press("a"), done: () => false })).rejects.toThrow("press a key: `done` was not true within 3 s after the step.");
});
