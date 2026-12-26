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

const SECRET = "tokmadeup9911zz";
const PIN = "99118822";
const answer = { echo: `Bearer ${SECRET}`, [SECRET]: "under a secret name", pin: Number(PIN) };

/** Where a secret stands in the batch pane, attributes and other letter cases included. */
const onScreen = (app: App) =>
  app.page.evaluate((known) => {
    const hits: string[] = [];
    for (const el of document.querySelectorAll(".batch *")) {
      const own = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent);
      const parts = [own.join(""), ...[...el.attributes].map((a) => `${a.name}=${a.value}`), el instanceof HTMLInputElement ? el.value : ""];
      hits.push(...parts.filter((text) => known.some((s) => text.toLowerCase().includes(s))));
    }
    return hits;
  }, [SECRET, PIN]);
/** Where a secret is stored, other than with its own environment. */
const stored = (app: App) =>
  app.page.evaluate(async (known) => {
    const db = await new Promise<IDBDatabase>((done) => {
      const open = indexedDB.open("rest-runner");
      open.onsuccess = () => done(open.result);
    });
    const runs = await new Promise<unknown[]>((done) => {
      const get = db.transaction("runs").objectStore("runs").getAll();
      get.onsuccess = () => done(get.result);
    });
    db.close();
    const texts = Object.entries(localStorage).filter(([key]) => !key.endsWith(".environments")).map(([key, value]) => `${key} ${value}`);
    return [...texts, JSON.stringify(runs)].filter((text) => known.some((s) => text.toLowerCase().includes(s))).map((text) => text.slice(0, 300));
  }, [SECRET, PIN]);

test("a secret in an answer is masked on screen, in names for a screen reader, when copied and when saved", async ({ app, api }) => {
  for (const id of [1, 2]) api.on(`GET /local/people/${id}`, { json: answer });
  await runTwo(app, [SECRET, PIN]);
  const box = app.root.getByRole("listbox", { name: "Answer" });
  expect(await onScreen(app)).toEqual([]);
  for (const name of ["echo", "pin"]) {
    await box.getByRole("option", { name: new RegExp(`^${name}:`) }).click();
    await app.root.getByRole("button", { name: "Make a column" }).click();
  }
  await expect(app.root.locator(".batch-results tbody tr").first().locator("td.capture-cell")).toHaveText(["Bearer ••••••", "••••••"]);
  const copied = await box.evaluate((el) => {
    getSelection()!.selectAllChildren(el);
    return getSelection()!.toString();
  });
  expect(copied).toContain('"echo": "Bearer ••••••"');
  expect(copied).not.toMatch(new RegExp(`${SECRET}|${PIN}`));
  await app.page.waitForTimeout(300);
  expect(await onScreen(app)).toEqual([]);
  expect(await stored(app)).toEqual([]);
});

test("a value under a name that is a secret cannot become a column", async ({ app, api }) => {
  for (const id of [1, 2]) api.on(`GET /local/people/${id}`, { json: answer });
  await runTwo(app, [SECRET, PIN]);
  await app.root.locator(".vp-string", { hasText: "under a secret name" }).click();
  await expect.soft(app.root.locator(".vp-said")).toContainText("is a secret, so it cannot be a column");
  await app.shot("secret-name");
  const make = app.root.getByRole("button", { name: "Make a column" });
  if (await make.count()) await make.click();
  await app.page.waitForTimeout(300);
  expect.soft(await onScreen(app)).toEqual([]);
  expect.soft(await stored(app)).toEqual([]);
});
