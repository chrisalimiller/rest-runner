// Send again and the re-run of a CSV run fill in what scripts have set in this session, just as Send in the Library does.
import type { Collection } from "../../src/lib/collections";
import { API, environments, expect, request, saved, test, type App, type Seed } from "../check";

const token = saved(request("token", "{{baseUrl}}/token", { name: "Get token", postScript: "rr.vars.set('tok', rr.response.json().token); rr.vars.set('city', 'from a script');" }));
const use = saved(
  request("use", "{{baseUrl}}/use/{{tok}}?city={{city}}", {
    name: "Use token",
    method: "POST",
    headers: [{ id: "h", key: "X-Token", value: "{{tok}}", enabled: true }],
    bodyMode: "json",
    body: '{"token":"{{tok}}","city":"{{city}}","sign":"{{sign}}"}',
    preScript: "rr.vars.set('sign', 'signed ' + rr.vars.get('tok'));",
  }),
);
const row = saved(request("row", "{{baseUrl}}/rows/{{id}}?token={{tok}}&city={{city}}", { name: "One row" }));
const collections: Collection[] = [{ id: "c", name: "Shop", items: [token, use, row] }];
/** The environment has a city of its own. What a script sets goes before it. */
const local = { ...environments[0], vars: [...environments[0].vars, { id: "city", key: "city", value: "from the environment", enabled: true }] };
const seed: Seed = { collections, environments: [local] };

/** All requests to the API as they leave the window. */
const wire = (app: App) => {
  const sent: { method: string; url: string; headers: Record<string, string>; body: string | null }[] = [];
  app.page.on("request", (r) => {
    if (r.url().startsWith(API)) sent.push({ method: r.method(), url: r.url(), headers: r.headers(), body: r.postData() });
  });
  return sent;
};
const send = async (app: App, name: string) => {
  await app.openItem(name);
  await app.root.getByRole("button", { name: /^Send/ }).click();
};
const again = async (app: App, name: string, button: string) => {
  await app.goTo("Runs");
  await app.root.locator(".runs-row", { hasText: name }).first().click();
  await app.root.locator(".runs-panel").getByRole("button", { name: button }).click();
};

test("Send again sends the bytes that Send in the Library sends, with what scripts have set by then", async ({ app, api }) => {
  let given = "first";
  api.on("GET /local/token", () => ({ json: { token: given } }));
  for (const t of ["first", "second"]) api.on(`POST /local/use/${t}`, { json: {} });
  await app.open(seed);
  const sent = wire(app);
  await send(app, "Get token");
  await expect.poll(() => sent.length).toBe(1);
  await send(app, "Use token");
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toMatchObject({ method: "POST", url: `${API}/local/use/first?city=from%20a%20script`, body: '{"token":"first","city":"from a script","sign":"signed first"}' });
  await again(app, "Use token", "Send again");
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2]).toEqual(sent[1]);

  // What a script sets in a re-run counts for the next send, in Runs and in the Library.
  given = "second";
  await again(app, "Get token", "Send again");
  await expect.poll(() => sent.length).toBe(4);
  await again(app, "Use token", "Send again");
  await expect.poll(() => sent.length).toBe(5);
  await app.shot("sent-again");
  await send(app, "Use token");
  await expect.poll(() => sent.length).toBe(6);
  expect(sent[4]).toMatchObject({ url: `${API}/local/use/second?city=from%20a%20script`, headers: { "x-token": "second" }, body: '{"token":"second","city":"from a script","sign":"signed second"}' });
  expect(sent[5]).toEqual(sent[4]);
});

test("the failed rows of a CSV run go again with the bytes of the Library", async ({ app, api }) => {
  api.on("GET /local/token", { json: { token: "first" } });
  api.on("GET /local/rows/1", { json: {} });
  api.on("GET /local/rows/2", { status: 500, json: {} });
  await app.open(seed);
  const sent = wire(app);
  await send(app, "Get token");
  await expect.poll(() => sent.length).toBe(1);
  await app.openItem("One row");
  await app.command("Run with CSV");
  await app.root.locator(".batch input[type=file]").setInputFiles({ name: "p.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2") });
  await app.root.getByRole("button", { name: "Run 2 requests" }).click();
  await expect.poll(() => sent.length).toBe(3);
  await expect(app.root.getByText("Finished").first()).toBeVisible();
  expect(sent[2].url).toBe(`${API}/local/rows/2?token=first&city=from%20a%20script`);
  await again(app, "One row", "Run 1 failed row");
  await expect.poll(() => sent.length).toBe(4);
  expect(sent[3]).toEqual(sent[2]);
});

test("a name that nothing has set keeps Send again off, until a script sets it", async ({ app, api }) => {
  api.on("GET /local/token", { json: { token: "first" } });
  api.on("GET /local/rows/1", { json: {} });
  const plain = saved(request("plain", "{{baseUrl}}/rows/1?token={{tok}}", { name: "Plain" }));
  await app.open({ ...seed, collections: [{ ...collections[0], items: [token, plain] }] });
  const sent = wire(app);
  await send(app, "Get token");
  await expect.poll(() => sent.length).toBe(1);
  await send(app, "Plain");
  await expect.poll(() => sent.length).toBe(2);
  await app.page.locator(".status-bar").getByRole("button", { name: /Variables|unfilled/ }).click();
  await app.page.getByRole("button", { name: "All", exact: true }).click();
  await app.page.getByRole("button", { name: "Clear all" }).click();
  await app.goTo("Runs");
  await app.root.locator(".runs-row", { hasText: "Plain" }).first().click();
  const panel = app.root.locator(".runs-panel");
  await expect(panel).toContainText("{{tok}} has no value in this environment");
  await expect(panel.locator(".runs-rerun-btn")).toBeDisabled();
  await again(app, "Get token", "Send again");
  await expect.poll(() => sent.length).toBe(3);
  await again(app, "Plain", "Send again");
  await expect.poll(() => sent.length).toBe(4);
  expect(sent[3]).toEqual(sent[1]);
});
