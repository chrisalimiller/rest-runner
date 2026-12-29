import { expect, test, type App } from "../check";
import { environments } from "../data";

const request = (version: string) => ({
  id: "reused-request",
  name: "Provenance request",
  method: "POST",
  url: `{{baseUrl}}/${version}`,
  params: [],
  headers: [{ id: `source-${version}`, key: "X-Provenance", value: version, enabled: true }],
  bodyMode: "json",
  body: JSON.stringify({ source: version }),
  formBody: [],
  auth: { type: "none" },
});

const workspace = (version: string, withConsumers = false) => ({
  app: "rest-runner",
  kind: "workspace",
  version: 4,
  collections: [{
    id: "shared-collection",
    name: "Shared API",
    items: [{ kind: "request", id: "reused-request", request: request(version), examples: [] }],
  }],
  environments: [],
  suites: [],
  flows: withConsumers ? [{
    id: "surviving-flow",
    name: "Surviving flow",
    description: "",
    nodes: [
      { id: "start", type: "start", position: { x: 80, y: 160 } },
      { id: "send", type: "run-request", position: { x: 340, y: 160 }, requestId: "reused-request", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
    ],
    edges: [{ id: "edge", source: "start", sourceHandle: "next", target: "send" }],
  }] : [],
  tools: withConsumers ? [{
    id: "surviving-tool",
    name: "Surviving tool",
    description: "",
    inputs: [],
    calls: [{ id: "call", name: "Send request", requestId: "reused-request", mappings: {}, write: false }],
    blocks: [],
    settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: false },
  }] : [],
});

const file = (name: string, content: object) => ({
  name,
  mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify(content)),
});

async function importThreeFiles(app: App) {
  await app.showSidebar();
  await app.sidebar.getByRole("button", { name: "Import", exact: true }).click();
  const dialog = app.page.getByRole("dialog", { name: "Import" });
  await dialog.locator("input[type=file]").setInputFiles([
    file("first.json", workspace("first", true)),
    file("middle.json", workspace("middle")),
    file("last.json", workspace("last")),
  ]);
  await dialog.getByRole("button", { name: "Review" }).click();

  const collections = dialog.locator(".imp-item-btn").filter({ hasText: "Shared API" });
  await expect(collections).toHaveCount(3);
  await collections.nth(1).click();
  await dialog.getByRole("radio", { name: "Merge", exact: true }).click();
  await collections.nth(2).click();
  await dialog.getByRole("radio", { name: "Replace", exact: true }).click();
  await dialog.getByRole("button", { name: /^Import \d/ }).click();
  await expect(dialog.getByRole("heading", { name: "Import finished" })).toBeVisible();
  return dialog;
}

test("workspace merge then Replace keeps imported flow and tool provenance", async ({ app, api }) => {
  const sent: { method: string; url: string; headers: Record<string, string>; body: string | null }[] = [];
  app.page.on("request", (request) => {
    if (!request.url().startsWith("http://api.example.test/")) return;
    const headers = { ...request.headers() };
    delete headers.referer;
    delete headers["user-agent"];
    sent.push({ method: request.method(), url: request.url(), headers, body: request.postData() });
  });
  api.on("POST /local/first", { status: 200, json: { ok: true } });
  await app.open({ collections: [], environments: [environments[0]], suites: [], flows: [], tools: [] });

  const firstImport = await importThreeFiles(app);
  app.proof("workspace-before-undo", {
    collections: await app.stored("collections"),
    flows: await app.stored("flows"),
    tools: await app.stored("tools"),
  });
  await firstImport.getByRole("button", { name: "Undo import" }).click();
  await expect(firstImport.getByRole("heading", { name: "Import undone" })).toBeVisible();
  expect(await app.stored("collections")).toEqual([]);
  expect(await app.stored("flows")).toEqual([]);
  expect(await app.stored("tools")).toEqual([]);
  app.proof("workspace-after-undo", {
    collections: await app.stored("collections"),
    flows: await app.stored("flows"),
    tools: await app.stored("tools"),
  });
  await firstImport.getByRole("button", { name: "Done", exact: true }).click();

  const importAgain = await importThreeFiles(app);
  app.proof("workspace-after-replace", {
    collections: await app.stored("collections"),
    flows: await app.stored("flows"),
    tools: await app.stored("tools"),
  });
  await importAgain.getByRole("button", { name: "Done", exact: true }).click();
  await app.page.reload();
  await expect(app.root).toBeVisible();
  await app.shot("import-after-reload");

  await app.openItem("Surviving flow");
  await app.root.locator(".flow-head").getByRole("button", { name: "Run", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  await expect(app.root.locator(".flow-head").getByRole("button", { name: "Run", exact: true })).toBeVisible();
  await app.shot("flow-sent");

  await app.openItem("Surviving tool");
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  await expect.poll(() => sent.length).toBe(2);
  await app.shot("tool-sent");

  expect(sent).toEqual([
    {
      method: "POST",
      url: "http://api.example.test/local/first",
      headers: expect.objectContaining({ "x-provenance": "first", "content-type": "application/json" }),
      body: '{"source":"first"}',
    },
    {
      method: "POST",
      url: "http://api.example.test/local/first",
      headers: expect.objectContaining({ "x-provenance": "first", "content-type": "application/json" }),
      body: '{"source":"first"}',
    },
  ]);
});
