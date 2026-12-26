import { collections, environments, expect, request, saved, test, type App } from "../check";

const secrets = (values: string[]) => [{ ...environments[0], vars: [...environments[0].vars, ...values.map((value, i) => ({ id: `s${i}`, key: `secret${i}`, value, enabled: true, secret: true }))] }];

async function runTwo(app: App, values: string[]) {
  await app.page.setViewportSize({ width: 1280, height: 820 });
  await app.open({ environments: secrets(values), collections: [{ ...collections[0], items: [saved(request("get-person", "{{baseUrl}}/people/{{id}}", { name: "Get person" }))] }] });
  await app.page.getByText("Get person", { exact: true }).click();
  await app.command("Run with CSV");
  await app.root.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2\n") });
  await app.root.getByRole("button", { name: "Run 2 requests" }).click();
  await expect(app.root.getByRole("button", { name: /run explorer/ })).toBeVisible();
  await app.root.locator(".batch-results tbody tr").nth(1).click();
  await app.root.locator(".call-detail .tabs").getByRole("button", { name: "Response" }).click();
}

test("a 1 MB answer opens fast with 20 secrets saved", async ({ app, api }) => {
  const items = Array.from({ length: 14000 }, (_, i) => ({ id: i, name: `Person ${i}`, tags: ["a", "b"], active: i % 2 === 0, note: null }));
  const body = JSON.stringify({ items, token: "made-up-secret-value-7-abcdef", pad: "x".repeat(60_000) });
  api.on("GET /local/people/1", { body, headers: { "content-type": "application/json" } });
  api.on("GET /local/people/2", { json: { a: 1 } });
  await runTwo(app, Array.from({ length: 20 }, (_, i) => `made-up-secret-value-${i}-abcdef`));
  const ms = await app.root.locator(".batch-results tbody tr").first().evaluate(
    (row) =>
      new Promise<number>((done) => {
        const t0 = performance.now();
        (row as HTMLElement).click();
        const look = () => (document.querySelector(".call-detail-body")?.textContent?.includes("Person 0") ? requestAnimationFrame(() => done(performance.now() - t0)) : requestAnimationFrame(look));
        look();
      }),
  );
  console.log(`1 MB answer (${body.length} characters), 20 secrets: drawn in ${Math.round(ms)} ms`);
  expect(ms).toBeLessThan(300);
  const text = await app.root.getByRole("listbox", { name: "Answer" }).evaluate((el) => el.textContent!);
  expect(text).toContain('"token": "••••••"');
  expect(text).not.toContain("made-up-secret-value-7");
});
