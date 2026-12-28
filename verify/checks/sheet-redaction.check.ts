import type { HistoryEntry } from "../../src/lib/types";
import { API, collections, expect, request, saved, test } from "../check";
import { everyStoredByte } from "../runs";
import { addRows, csvFile, grid } from "../sheet";

test("an own-row send keeps its wire values and carries public script variables without saving the unsaved value", async ({ app, api }) => {
  const privateValue = "83917264";
  const mask = "\u2022".repeat(6);
  const own = saved(request("redaction-own", "{{baseUrl}}/redaction?code={{code}}", {
    name: "Send redaction row",
    method: "POST",
    headers: [{ id: "code", key: "X-Row-Code", value: "{{code}}", enabled: true }],
    bodyMode: "json",
    body: '{"code":{{code}},"stage":"{{stage}}"}',
    preScript: 'rr.vars.set("stage", "pre-request");',
    postScript: 'rr.vars.set("copiedCode", String(rr.response.json().code)); rr.vars.set("stage", rr.response.json().next);',
  }));
  const follow = saved(request("redaction-follow", "{{baseUrl}}/follow?stage={{stage}}&copied={{copiedCode}}", { name: "Follow redaction row" }));
  api.on("POST /local/redaction", { json: { code: Number(privateValue), next: "post-response" } });
  api.on("GET /local/follow", { json: {} });
  await app.open({ collections: [{ ...collections[0], items: [own, follow] }] });
  const sent: { url: string; code?: string; body: string | null }[] = [];
  app.page.on("request", (r) => {
    if (r.url().startsWith(API)) sent.push({ url: r.url(), code: r.headers()["x-row-code"], body: r.postData() });
  });
  await app.openItem("Send redaction row");
  await addRows(app, csvFile("code\npublic-row"));
  await app.page.getByRole("button", { name: "Column code", exact: true }).click();
  await app.page.getByRole("menuitem", { name: "Do not save its values" }).click();
  await grid(app).locator('.rs-own [data-col="0"]').click();
  await app.page.keyboard.type(privateValue);
  await app.page.keyboard.press("Enter");
  await grid(app).focus();
  await app.page.keyboard.press("Control+Enter");
  await expect(grid(app).locator(".rs-own .rs-status")).toHaveText("200");
  expect(sent).toEqual([{
    url: `${API}/local/redaction?code=${privateValue}`,
    code: privateValue,
    body: `{"code":${privateValue},"stage":"pre-request"}`,
  }]);

  await app.openItem("Follow redaction row");
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await expect.poll(() => sent.length).toBe(2);
  const followUrl = new URL(sent[1].url);
  expect(followUrl.searchParams.get("stage")).toBe("post-response");
  expect.soft(followUrl.searchParams.get("copied")).toBe("{{copiedCode}}");

  const readHistory = () => app.page.evaluate(async () => {
    const result = <T>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const db = await result(indexedDB.open("rest-runner-runs"));
    const pieces = await result(db.transaction("pieces").objectStore("pieces").getAll()) as { json: Uint8Array }[];
    db.close();
    return pieces.map((p) => JSON.parse(new TextDecoder().decode(p.json)).entry as HistoryEntry | undefined)
      .find((entry) => entry?.def.id === "redaction-own");
  });
  await expect.poll(readHistory).toBeDefined();
  const history = await readHistory();
  expect(history?.withheld).toEqual(["code"]);
  expect.soft(await everyStoredByte(app.page)).not.toContain(privateValue);
  expect.soft(history?.postScript?.vars).toMatchObject({ stage: "post-response", copiedCode: mask });
  expect(JSON.parse(history?.response?.body ?? "")).toEqual({ code: mask, next: "post-response" });
});
