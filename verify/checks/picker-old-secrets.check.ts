import { collections, environments, expect, request, saved, test, type App } from "../check";

const OLD = "tokmadeup7733qq";
const local = { ...environments[0], vars: [...environments[0].vars, { id: "t", key: "token", value: OLD, enabled: true, secret: true }] };
const answer = { echo: `Bearer ${OLD}`, token: OLD, under: { [OLD]: "named by the secret" }, city: "Leeds" };

/** The saved CSV runs, as they are stored. */
const stored = (app: App) =>
  app.page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((done) => {
      const open = indexedDB.open("rest-runner");
      open.onsuccess = () => done(open.result);
    });
    const all = await new Promise<unknown>((done) => {
      const get = db.transaction("runs").objectStore("runs").getAll();
      get.onsuccess = () => done(get.result);
    });
    db.close();
    return JSON.stringify(all);
  });

const changes = {
  changed: async (app: App) => {
    const dialog = app.page.getByRole("dialog", { name: "Environments" });
    await dialog.getByRole("button", { name: "Show value of token" }).click();
    await dialog.getByLabel("token value (secret)").fill("tokmadeup0000new");
  },
  removed: async (app: App) => {
    await app.page.getByRole("dialog", { name: "Environments" }).getByRole("button", { name: "Remove row 2" }).click();
  },
};

for (const [how, change] of Object.entries(changes)) {
  test(`a pick after a secret is ${how} does not store or show the old value in a column`, async ({ app, api }) => {
    for (const id of [1, 2]) api.on(`GET /local/people/${id}`, { json: answer });
    await app.page.setViewportSize({ width: 1280, height: 820 });
    await app.open({ environments: [local], collections: [{ ...collections[0], items: [saved(request("get-person", "{{baseUrl}}/people/{{id}}", { name: "Get person" }))] }] });
    await app.page.getByText("Get person", { exact: true }).click();
    await app.command("Run with CSV");
    await app.root.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2\n") });
    await app.root.getByRole("button", { name: "Run 2 requests" }).click();
    await expect(app.root.getByRole("button", { name: /run explorer/ })).toBeVisible();
    expect(await stored(app)).not.toContain(OLD);

    await app.root.getByRole("button", { name: "Edit environments" }).click();
    await change(app);
    await app.page.getByRole("dialog", { name: "Environments" }).getByRole("button", { name: "Done" }).click();

    await app.root.locator(".batch-results tbody tr").first().click();
    await app.root.locator(".call-detail .tabs").getByRole("button", { name: "Response" }).click();
    const box = app.root.getByRole("listbox", { name: "Answer" });
    // A name that is the old secret would be stored as the column's path.
    await box.locator(".vp-string", { hasText: "named by the secret" }).click();
    await expect.soft(app.root.locator(".vp-said")).toContainText("is a secret, so it cannot be a column");
    for (const name of ["echo", "token", "city"]) {
      await box.getByRole("option", { name: new RegExp(`^${name}:`) }).click();
      await app.root.getByRole("button", { name: "Make a column" }).click();
    }
    await expect.poll(async () => (await stored(app)).includes("Leeds") && JSON.parse(await stored(app))[0].capture?.columns.length).toBe(3);
    expect.soft(await stored(app)).not.toContain(OLD);
    for (const row of [0, 1]) await expect.soft(app.root.locator(".batch-results tbody tr").nth(row).locator("td.capture-cell")).toHaveText(["Bearer ••••••", "••••••", "Leeds"]);
    await app.shot(`secret-${how}`);
  });
}
