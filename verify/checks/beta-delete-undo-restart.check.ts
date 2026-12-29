import fs from "node:fs";
import path from "node:path";
import { expect, request, saved, test, type App } from "../check";

const keep = request("keep-after-undo", "{{baseUrl}}/records/keep", { name: "Keep after Undo" });
const remove = request("remove-after-restart", "{{baseUrl}}/records/remove", { name: "Remove after restart" });

type StoredSample = {
  schemaVersion: number;
  runs: { id: string; kind: string; name: string; state: string }[];
  pendingDeletes: { tokens: string[]; runIds: string[] };
  legacyPendingDeletes: { tokens: string[]; runIds: string[] };
};

async function storedSample(app: App): Promise<StoredSample> {
  return app.page.evaluate(async () => {
    const open = indexedDB.open("rest-runner-runs");
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const storeNames = ["runs", ...(db.objectStoreNames.contains("pending-deletes") ? ["pending-deletes"] : [])];
    const tx = db.transaction(storeNames, "readonly");
    const runsRequest = tx.objectStore("runs").getAll();
    const pendingRequest = db.objectStoreNames.contains("pending-deletes")
      ? tx.objectStore("pending-deletes").getAll()
      : null;
    const [runs, pending] = await Promise.all([
      new Promise<Record<string, unknown>[]>((resolve, reject) => {
        runsRequest.onsuccess = () => resolve(runsRequest.result as Record<string, unknown>[]);
        runsRequest.onerror = () => reject(runsRequest.error);
      }),
      pendingRequest
        ? new Promise<Record<string, unknown>[]>((resolve, reject) => {
            pendingRequest.onsuccess = () => resolve(pendingRequest.result as Record<string, unknown>[]);
            pendingRequest.onerror = () => reject(pendingRequest.error);
          })
        : Promise.resolve([] as Record<string, unknown>[]),
    ]);
    const legacy = JSON.parse(localStorage.getItem("rest-runner.pending-run-deletes") ?? "[]") as Record<string, unknown>[];
    const describe = (entries: Record<string, unknown>[]) => ({
      tokens: entries.map((entry) => String(entry.token ?? "")).filter(Boolean).sort(),
      runIds: [...new Set(entries.flatMap((entry) => Array.isArray(entry.ids) ? entry.ids.map(String) : []))].sort(),
    });
    const summaries = runs.map((row) => {
      const summary = row.summary as { subject?: { kind?: string; name?: string }; state?: { at?: string } };
      return {
        id: String(row.id ?? ""),
        kind: String(summary?.subject?.kind ?? ""),
        name: String(summary?.subject?.name ?? ""),
        state: String(summary?.state?.at ?? ""),
      };
    }).sort((a, b) => a.name.localeCompare(b.name));
    db.close();
    return {
      schemaVersion: db.version,
      runs: summaries,
      pendingDeletes: describe(pending),
      legacyPendingDeletes: describe(legacy),
    };
  });
}

function saveEvidence(project: string, name: string, value: unknown) {
  const directory = process.env.RR_EVIDENCE_DIR;
  if (!directory) return;
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, `${project}-${name}.json`), `${JSON.stringify(value, null, 2)}\n`);
}

test("Undo one run and recover another pending deletion after a crash", async ({ separate, api }, info) => {
  api.on("GET /local/records/keep", { json: { ok: true } });
  api.on("GET /local/records/remove", { json: { ok: true } });
  const seed = { collections: [{ id: "records", name: "Records", items: [saved(keep), saved(remove)] }] };
  let app: App = await separate.launch();
  await app.open(seed);

  const order: { step: string; visibleRunNames: string[] }[] = [];
  const snapshot = async (step: string) => {
    const visibleRunNames = await app.root.locator(".runs-row").allTextContents();
    order.push({ step, visibleRunNames: visibleRunNames.map((name) => name.replace(/\s+/g, " ").trim()).sort() });
    saveEvidence(info.project.name, "interaction-order", order);
    saveEvidence(info.project.name, `store-${step}`, await storedSample(app));
    await app.shot(`race-${step}`);
  };
  const send = async (name: string) => {
    await app.openItem(name);
    await app.root.getByRole("button", { name: /^Send/ }).click();
    await expect(app.root.getByText("200").first()).toBeVisible();
  };

  await send("Keep after Undo");
  await send("Remove after restart");
  await app.goTo("Runs");
  const filters = app.root.getByRole("toolbar", { name: "Filter runs" });
  await filters.getByRole("button", { name: "Sends", exact: true }).click();
  const rows = app.root.locator(".runs-row");
  await expect(rows).toHaveCount(2);
  await snapshot("both-runs");

  const deleteSelected = async (name: string) => {
    await rows.filter({ hasText: name }).click();
    await app.root.locator(".runs-panel").getByRole("button", { name: "Delete", exact: true }).click();
    await expect(rows.filter({ hasText: name })).toHaveCount(0);
  };
  await deleteSelected("Keep after Undo");
  await snapshot("first-delete");
  await deleteSelected("Remove after restart");
  await snapshot("two-deletes");

  await app.goTo("Library");
  const undo = app.page.locator(".toast").filter({ hasText: 'Deleted "Keep after Undo"' }).getByRole("button", { name: "Undo" });
  await expect(undo).toBeVisible();
  await undo.click();
  await app.goTo("Runs");
  await filters.getByRole("button", { name: "Sends", exact: true }).click();
  await expect(rows.filter({ hasText: "Keep after Undo" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "Remove after restart" })).toHaveCount(0);
  await snapshot("undo-one");

  await separate.crash();
  app = await separate.launch();
  // Re-seed app preferences after the abrupt browser exit; the run database remains in the same profile.
  await app.open(seed);
  await app.goTo("Runs");
  const afterRestart = app.root.getByRole("toolbar", { name: "Filter runs" });
  await afterRestart.getByRole("button", { name: "Sends", exact: true }).click();
  await snapshot("after-restart");
  await expect(app.root.locator(".runs-row").filter({ hasText: "Keep after Undo" })).toHaveCount(1);
  await expect(app.root.locator(".runs-row").filter({ hasText: "Remove after restart" })).toHaveCount(0);
  expect(api.calls).toEqual(["GET /local/records/keep", "GET /local/records/remove"]);
  saveEvidence(info.project.name, "interaction-order", order);
});
