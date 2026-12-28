// The two faults review 12 proved and left open: Run again of your own row, and an empty row in a one-column CSV. Both are fixed.
import { collections, environments, expect, request, saved, test, type App } from "../check";
import { addRows, csvFile, grid, sendRows } from "../sheet";

async function open(app: App, opts: { hasVariables?: boolean; file?: ReturnType<typeof csvFile> } = {}) {
  const item = saved(request("replay", "{{baseUrl}}/things?value={{item}}", { name: "Get thing" }));
  const env = environments[0];
  await app.open({
    collections: [{ ...collections[0], items: [item] }],
    ...(opts.hasVariables ? { environments: [{ ...env, vars: [...env.vars, { id: "item", key: "item", value: "default", enabled: true }] }] } : {}),
  });
  await app.openItem("Get thing");
  if (opts.file) await addRows(app, opts.file);
}

test("replaying your own saved send keeps the row input", async ({ app, api }) => {
  api.on("GET /local/things", { json: {} });
  await open(app, { hasVariables: true, file: csvFile("item\nbatch") });
  await grid(app).locator('.rs-own [data-col="0"]').click();
  await app.page.keyboard.type("typed");
  await app.page.keyboard.press("Control+Enter");
  await expect.poll(() => api.calls).toEqual(["GET /local/things?value=typed"]);
  await app.goTo("Runs");
  await app.root.locator(".runs-row").first().click();
  await app.root.locator(".runs-panel .runs-rerun-btn").click();
  await expect.poll(() => api.calls.length).toBe(2);
  expect(api.calls[1]).toBe("GET /local/things?value=typed");
});

test("a one-column CSV round-trips an explicit empty record", async ({ app, api }) => {
  api.on("GET /local/things", { json: {} });
  await open(app, { file: csvFile('item\n"first"\n""\n"third"\n') });
  const label = await sendRows(app).innerText();
  await sendRows(app).click();
  await expect.poll(() => api.calls.length).toBeGreaterThanOrEqual(2);
  expect([...api.calls].sort(), label).toEqual(["GET /local/things?value=", "GET /local/things?value=first", "GET /local/things?value=third"]);
});
