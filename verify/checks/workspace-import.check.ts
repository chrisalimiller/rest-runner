// A workspace file in the shape REST Runner 0.3.10 writes brings everything it holds into an empty app.
import { expect, test } from "../check";
import { asWindows } from "../desktop";
import { environments, request } from "../data";

const details = { subject: "CN=demo", issuer: "CN=demo CA", notBefore: 1_700_000_000, notAfter: 2_000_000_000, sha256: "ab".repeat(32) };
const scripted = request("made-get", "{{baseUrl}}/people", { name: "Get people", preScript: "pm.environment.set('a', '1');", postScript: "console.log(1);" });
const file = {
  app: "rest-runner",
  kind: "workspace",
  version: 4,
  exportedAt: "2026-12-20T12:00:00.000Z",
  collections: [{
    id: "made", name: "Made-up collection",
    items: [{ kind: "folder", id: "folder", name: "A folder", items: [
      { kind: "request", id: "made-get", request: scripted, examples: [{ id: "ex", name: "An example", createdAt: "2026-12-20T12:00:00.000Z", request: { ...scripted, id: "ex" }, response: { status: 200, statusText: "OK", headers: [["content-type", "application/json"]], body: "{}", timeMs: 5, sizeBytes: 2 } }] },
    ] }],
  }],
  environments: [
    { id: "made-env", name: "Made-up production", color: "red", isProduction: true, vars: [
      environments[1].vars[0],
      { id: "blank", key: "token", value: "", enabled: true, secret: true },
      { id: "sent", key: "apiKey", value: "made-up-secret", enabled: true, secret: true },
    ] },
  ],
  suites: [{ id: "made-suite", name: "Made-up suite", cases: [{ id: "case", name: "A case", enabled: true, request: scripted, assertions: [{ id: "a", enabled: true, source: "status", property: "", op: "eq", expected: "200" }] }] }],
  flows: [{
    id: "made-flow", name: "Made-up flow", description: "Runs nightly",
    nodes: [
      { id: "start", type: "start", position: { x: 80, y: 160 } },
      { id: "when", type: "schedule", position: { x: 80, y: 320 }, schedule: { kind: "daily", time: "09:00" }, enabled: true },
      { id: "get", type: "run-request", position: { x: 340, y: 160 }, requestId: "made-get", retry: { times: 1, delayMs: 100 }, httpErrorsFail: true },
    ],
    edges: [{ id: "e", source: "start", sourceHandle: "next", target: "get" }],
  }],
  tools: [{
    id: "made-tool", name: "Made-up tool", description: "",
    inputs: [{ name: "id", label: "Person ID", kind: "text", default: "7" }],
    calls: [{ id: "c1", name: "Person", requestId: "made-get", mappings: { id: { input: "id" } }, write: false }],
    blocks: [{ id: "b1", type: "fields", title: "Person", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, span: 6, callId: "c1" }],
    settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
  }],
  certificates: [{ id: "cert", name: "Made-up certificate", enabled: true, patterns: ["api.example.test"], client: { format: "pem", separateKey: true, hasPassphrase: false, keyUnencrypted: true, details } }],
};

test("imports collections, environments, suites, flows, tools and certificate rules", async ({ app }) => {
  await asWindows(app.page);
  await app.open({ collections: [], environments: [], suites: [], flows: [], tools: [] });
  await app.command("Import…");
  const dialog = app.page.getByRole("dialog", { name: "Import" });
  await dialog.locator('input[type="file"]').setInputFiles({ name: "rest-runner-export.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
  await dialog.getByRole("button", { name: "Review" }).click();
  await dialog.getByRole("button", { name: /^Made-up production/ }).click();
  await expect(dialog.getByRole("checkbox", { name: /^Production environment/ })).toBeChecked();
  await dialog.getByRole("button", { name: "Import 6" }).click();
  await expect(dialog.getByRole("heading", { name: "Import finished" })).toBeVisible();
  await expect(dialog.getByText(/certificates: 1 added/)).toBeVisible();
  await expect(dialog.getByText('"Made-up production" keeps its production mark from the file.')).toBeVisible();
  await app.shot("imported");

  expect(await app.stored("collections")).toMatchObject(file.collections);
  expect(await app.stored("test-suites")).toMatchObject(file.suites.map((s) => ({ ...s, cases: s.cases.map((c) => ({ ...c, request: { kind: "own", request: c.request } })) })));
  expect(await app.stored("tools")).toMatchObject(file.tools);
  const [env] = file.environments;
  // Secret values are kept in the keychain, not in local storage.
  expect(await app.stored("environments")).toMatchObject([{ ...env, vars: env.vars.map((v) => ("secret" in v ? { ...v, value: "" } : v)) }]);
  await expect.poll(() => app.page.evaluate(() => (window as unknown as { __keychain: Map<string, string> }).__keychain.get("made-env"))).toContain("made-up-secret");
  const [flow] = file.flows;
  // A schedule arrives switched off.
  expect(await app.stored("flows")).toMatchObject([{ ...flow, nodes: flow.nodes.map((n) => (n.type === "schedule" ? { ...n, enabled: false } : n)) }]);
  // A rule exported without its files waits for them, switched off.
  const [rule] = file.certificates;
  expect(await app.stored("certificates")).toMatchObject([{ name: rule.name, patterns: rule.patterns, client: rule.client, enabled: false, needsFile: true }]);
});
