// A CSV file that is still being read when its settings close, or when a newer one is chosen.
import type { Flow } from "../../src/lib/flows/types";
import type { TestSuite } from "../../src/lib/testing/types";
import { expect, suite, test, testCase, type App } from "../check";

/** Files whose name starts with "slow" are read only after `finish`. */
const holdSlow = (app: App) =>
  app.page.addInitScript(() => {
    const read = File.prototype.text;
    const w = window as unknown as { __finish: () => void };
    const wait = new Promise<void>((done) => (w.__finish = done));
    File.prototype.text = async function () {
      if (this.name.startsWith("slow")) await wait;
      return read.call(this);
    };
  });
const finish = (app: App) =>
  app.page.evaluate(async () => {
    (window as unknown as { __finish: () => void }).__finish();
    await new Promise((done) => setTimeout(done, 200));
  });
const csv = (name: string, rows: string) => ({ name, mimeType: "text/csv", buffer: Buffer.from(`id\n${rows}\n`) });

test("a CSV read after Run settings closed changes only the data of the suite", async ({ app }) => {
  await holdSlow(app);
  await app.open({ suites: [suite("s", "People checks", [testCase("a", "Ada is found", "{{baseUrl}}/people/1", [])])] });
  const stored = async () => (await app.stored<TestSuite[]>("test-suites"))[0];
  const sheet = app.page.getByRole("dialog", { name: "Run settings and data" });
  const settings = () => app.root.getByRole("button", { name: /Run settings/ }).click();
  const file = sheet.locator("input[type=file]");
  await app.openItem("People checks");
  await settings();
  await file.setInputFiles(csv("slow.csv", "1"));
  await app.page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  const name = app.root.getByRole("textbox", { name: "Suite name" });
  await name.fill("Renamed checks");
  await name.press("Enter");
  await expect.poll(async () => (await stored()).name).toBe("Renamed checks");
  await finish(app);
  await expect.poll(async () => (await stored()).data?.name).toBe("slow.csv");
  expect((await stored()).name).toBe("Renamed checks");
});

test("the last CSV chosen for a suite wins, also over one that is read later", async ({ app }) => {
  await holdSlow(app);
  await app.open({ suites: [suite("s", "People checks", [testCase("a", "Ada is found", "{{baseUrl}}/people/1", [])])] });
  const stored = async () => (await app.stored<TestSuite[]>("test-suites"))[0].data?.name;
  const sheet = app.page.getByRole("dialog", { name: "Run settings and data" });
  const settings = () => app.root.getByRole("button", { name: /Run settings/ }).click();
  await app.openItem("People checks");
  await settings();
  await sheet.locator("input[type=file]").setInputFiles(csv("slow.csv", "1"));
  // The dialog that chooses again is another one.
  await app.page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await settings();
  await sheet.locator("input[type=file]").setInputFiles(csv("quick.csv", "2"));
  await expect.poll(stored).toBe("quick.csv");
  await finish(app);
  await expect(sheet).toContainText("quick.csv");
  expect(await stored()).toBe("quick.csv");
});

const flow: Flow = {
  id: "f",
  name: "Every row",
  description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 40, y: 160 } },
    { id: "loop", type: "loop", position: { x: 340, y: 160 }, data: { name: "old.csv", text: "id\n1\n", delayMs: 50 } },
  ],
  edges: [{ id: "1", source: "start", sourceHandle: "next", target: "loop" }],
};

test("a CSV read after the settings of a flow step closed keeps what changed in the flow", async ({ app }) => {
  await holdSlow(app);
  await app.open({ flows: [flow] });
  const stored = async () => (await app.stored<Flow[]>("flows"))[0];
  const loop = async () => (await stored()).nodes.find((n) => n.id === "loop") as Extract<Flow["nodes"][number], { type: "loop" }>;
  const file = app.root.locator(".flow-fieldset input[type=file]");
  await app.openItem("Every row");
  await app.root.locator('.react-flow__node[data-id="loop"]').click();
  await file.setInputFiles(csv("slow.csv", "1\n2"));
  await app.root.locator('.react-flow__node[data-id="start"]').click();
  await expect(file).toHaveCount(0);
  const name = app.root.getByRole("textbox", { name: "Flow name" });
  await name.fill("Renamed flow");
  await name.press("Enter");
  await finish(app);
  await expect.poll(async () => (await loop()).data?.name).toBe("slow.csv");
  expect((await loop()).data?.delayMs).toBe(50);
  expect((await stored()).name).toBe("Renamed flow");
});

test("the last CSV chosen for a flow step wins", async ({ app }) => {
  await holdSlow(app);
  await app.open({ flows: [flow] });
  const data = async () => ((await app.stored<Flow[]>("flows"))[0].nodes.find((n) => n.id === "loop") as Extract<Flow["nodes"][number], { type: "loop" }>).data?.name;
  const file = app.root.locator(".flow-fieldset input[type=file]");
  await app.openItem("Every row");
  await app.root.locator('.react-flow__node[data-id="loop"]').click();
  await file.setInputFiles(csv("slow.csv", "1"));
  await file.setInputFiles(csv("quick.csv", "2"));
  await expect.poll(data).toBe("quick.csv");
  await finish(app);
  expect(await data()).toBe("quick.csv");
});
