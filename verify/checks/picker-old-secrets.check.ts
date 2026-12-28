import { collections, environments, expect, request, saved, test, type App } from "../check";
import { csvRuns, everyStoredByte } from "../runs";
import { addRows, ended, openAnswer, pickCells, sendRows } from "../sheet";

const OLD = "tokmadeup7733qq";
const local = { ...environments[0], vars: [...environments[0].vars, { id: "t", key: "token", value: OLD, enabled: true, secret: true }] };
const answer = { echo: `Bearer ${OLD}`, token: OLD, under: { [OLD]: "named by the secret" }, city: "Leeds" };

const stored = (app: App) => everyStoredByte(app.page);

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
    await addRows(app, { name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2\n") });
    await sendRows(app).click();
    await ended(app);
    expect(await stored(app)).not.toContain(OLD);

    await app.root.getByRole("button", { name: "Edit environments" }).click();
    await change(app);
    await app.page.getByRole("dialog", { name: "Environments" }).getByRole("button", { name: "Done" }).click();

    await openAnswer(app, 1);
      const box = app.root.getByRole("listbox", { name: "Answer" });
    // A name that is the old secret would be stored as the column's path.
    await box.locator(".vp-string", { hasText: "named by the secret" }).click();
    await expect.soft(app.root.locator(".vp-said")).toContainText("is a secret, so it cannot be a column");
    for (const name of ["echo", "token", "city"]) {
      await box.getByRole("option", { name: new RegExp(`^${name}:`) }).click();
      await app.root.getByRole("button", { name: "Make a column" }).click();
    }
    await expect.poll(async () => (await csvRuns(app.page))[0].capture?.columns.length).toBe(3);
    expect((await csvRuns(app.page))[0].entries[0].captures?.[2]).toEqual({ status: "ok", value: "Leeds" });
    expect.soft(await stored(app)).not.toContain(OLD);
    for (const n of [1, 2]) await expect.soft(pickCells(app, n)).toHaveText(["Bearer ••••••", "••••••", "Leeds"]);
    await app.shot(`secret-${how}`);
  });
}
