import fs from "node:fs";
import { API, environments, expect, test } from "../check";

const secret = "made-up-export-secret-9922";

test("Runs masks a stored response body when exporting it", async ({ app, api }, info) => {
  api.on("GET /local/people", { status: 200, json: { value: "ordinary" } });
  await app.open({ environments: [{ ...environments[0], vars: [
    { id: "base", key: "baseUrl", value: `${API}/local`, enabled: true },
    { id: "secret", key: "apiKey", value: secret, enabled: true, secret: true },
  ] }, environments[1]] });
  await app.section("Requests");
  await app.page.getByText("List people", { exact: true }).first().click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await expect(app.root.locator(".response-status-field, .status-tile").first()).toBeVisible();
  await app.page.waitForTimeout(500);
  // Simulate an older saved run containing a value that is secret in the current environment.
  const persisted = await app.page.evaluate(async (value) => {
    const open = indexedDB.open("rest-runner-runs");
    const db = await new Promise<IDBDatabase>((resolve, reject) => { open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error); });
    const tx = db.transaction("pieces", "readwrite");
    const store = tx.objectStore("pieces");
    const get = store.getAll();
    const pieces = await new Promise<{ seq: number; json: Uint8Array }[]>((resolve, reject) => { get.onsuccess = () => resolve(get.result); get.onerror = () => reject(get.error); });
    const piece = pieces.find((p) => p.seq === 0)!;
    const head = JSON.parse(new TextDecoder().decode(piece.json));
    head.entry.response.body = `answer ${value}`;
    piece.json = new TextEncoder().encode(JSON.stringify(head));
    store.put(piece);
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error); });
    db.close();
    return head.entry.response.body as string;
  }, secret);
  expect(persisted).toContain(secret);
  await app.goTo("Runs");
  await expect(app.root.locator(".runs-row")).toHaveCount(1);
  await app.root.locator(".runs-row").first().click();
  const panel = app.root.locator(".runs-panel");
  await panel.getByRole("button", { name: /^Export/ }).click();
  const downloading = app.page.waitForEvent("download");
  await app.root.getByRole("menuitem", { name: "Save response body" }).click();
  const download = await downloading;
  const path = info.outputPath("response.txt");
  await download.saveAs(path);
  const content = fs.readFileSync(path, "utf8");
  expect(content).toContain("answer ");
  expect(content).not.toContain(secret);
});
