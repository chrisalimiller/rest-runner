// What review 12 proved at the edges of a sheet: a secret as a column name, a short value that is not saved, and the rows of a duplicate.
import { collections, environments, expect, request, saved, test } from "../check";
import { csvRuns } from "../runs";
import { addRows, at, count, csvFile, grid, openAnswer, sendRows } from "../sheet";

const item = saved(request("probe-person", "{{baseUrl}}/people/{{name}}", { name: "Get person" }));
const other = saved(request("probe-other", "{{baseUrl}}/other", { name: "Other request" }));
const fixtures = [{ ...collections[0], items: [item, other] }];

test("a known value used as a CSV column name stays masked on the sheet", async ({ app }) => {
  const marker = "made-up-header-value-9138";
  const env = environments[0];
  await app.open({ collections: fixtures, environments: [{ ...env, vars: [...env.vars, { id: "marker", key: "credential", value: marker, enabled: true, secret: true }] }] });
  await app.openItem("Get person");
  await addRows(app, csvFile("name," + marker + "\nperson,ordinary"));
  await expect(grid(app).getByRole("columnheader").nth(2)).toBeVisible();
  const readable = await grid(app).getByRole("columnheader").nth(2).innerText();
  expect(readable).not.toContain(marker);
});

test("a short value from an unsaved column is not saved through its echoed answer", async ({ app, api }) => {
  const marker = "\u2603\u2602\u2600";
  api.on("GET /local/people/person", { json: { marker, public: "answer complete" } });
  const withNote = saved(request("probe-person", "{{baseUrl}}/people/{{name}}?note={{note}}", { name: "Get person" }));
  await app.open({ collections: [{ ...collections[0], items: [withNote, other] }] });
  await app.openItem("Get person");
  await addRows(app, csvFile("name,note\nperson," + marker));
  await app.page.getByRole("button", { name: "Column note", exact: true }).click();
  await app.page.getByRole("menuitem", { name: "Do not save its values" }).click();
  await sendRows(app).click();
  await expect(count(app)).toHaveText("1 of 1 passed");
  await expect(await openAnswer(app, 1)).toContainText("answer complete");
  expect(api.calls).toEqual(["GET /local/people/person?note=" + encodeURIComponent(marker)]);
  await expect.poll(async () => (await csvRuns(app.page))[0]?.entries.length).toBe(1);
  const [{ entries: [entry] }] = await csvRuns(app.page);
  expect(entry.outcome.ok && entry.outcome.response.body).not.toContain(marker);
});

test("opening a second preview and duplicating the request preserve independent row values", async ({ app }) => {
  await app.open({ collections: fixtures });
  await app.openItem("Get person");
  await addRows(app, csvFile("name\noriginal"));
  await app.openItem("Other request");
  const original = app.page.getByRole("tab", { name: /^GET Get person,/i });
  await expect(original).toHaveCount(1);
  await original.click({ button: "right" });
  await app.page.getByRole("menuitem", { name: "Duplicate", exact: true }).click();
  await expect(await at(app, 1, "name")).toHaveText("original");
  await (await at(app, 1, "name")).click();
  await app.page.keyboard.type("only in the copy");
  await app.page.keyboard.press("Enter");
  await original.click();
  await expect(await at(app, 1, "name")).toHaveText("original");
});

