// A workspace file brings every project along, also one with nothing in it.
import fs from "node:fs";
import { expect, request, saved, test, type App } from "../check";

const projects = [{ id: "research", name: "Research" }, { id: "next", name: "Next exercise" }];
const people = { id: "people", name: "People", projectId: "research", items: [saved(request("a", "{{baseUrl}}/people", { name: "List people" }))] };
const names = async (app: App) => (await app.stored<{ name: string }[]>("projects")).map((p) => p.name);

for (const [what, collections] of [["an empty and a filled project", [people]], ["only empty projects", []]] as const)
  test(`export and import keep ${what}`, async ({ app }, info) => {
    await app.open({ collections: [...collections], environments: [], more: { projects } });
    const exported = app.page.waitForEvent("download");
    await app.command("Export workspace");
    const path = info.outputPath("projects.json");
    await (await exported).saveAs(path);
    const backup = JSON.parse(fs.readFileSync(path, "utf8"));
    expect(backup.projects).toEqual(projects);

    await app.open({ collections: [] });
    const before = await names(app);
    const dialog = await app.importFile("projects.json", backup);
    await expect(dialog).toContainText("Next exercise");
    expect(await names(app)).toEqual(expect.arrayContaining(["Research", "Next exercise"]));
    await dialog.getByRole("button", { name: "Undo import" }).click();
    await expect(dialog.getByRole("heading", { name: "Import undone" })).toBeVisible();
    expect(await names(app)).toEqual(before);
  });
