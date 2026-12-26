// The second review of the shell and dialogs pull request: orders of deleting secrets in the Environments dialog,
// sticky notes typed in with an input method or on a slow computer, and what saved runs call their Schedule step.
import fs from "node:fs";
import type { Page } from "@playwright/test";
import type { Environment } from "../../src/lib/environments";
import type { Flow, FlowNode, FlowRun, FlowStep } from "../../src/lib/flows/types";
import type { Schedule } from "../../src/lib/flows/schedule";
import { environments, expect, suite, test, testCase, type App, type Seed } from "../check";
import { asWindows, holdNotices } from "../desktop";

// ---- secrets ----

const [ALPHA, BETA, OTHER] = ["demo-alpha-value", "demo-beta-value", "demo-other-value"];
const row = (id: string, key: string, value = "", secret = false) => ({ id, key, value, enabled: true, ...(secret ? { secret: true } : {}) });
const withSecrets: Environment[] = [
  { ...environments[0], vars: [...environments[0].vars, row("alpha", "alphaKey", "", true), row("beta", "betaKey", "", true), row("blank", "")] },
  { ...environments[1], vars: [...environments[1].vars, row("other", "otherKey", "", true), row("blank2", "")] },
];
const KEYCHAIN = { local: { alpha: ALPHA, beta: BETA }, production: { other: OTHER } };

const openEnvironments = async (app: App) => {
  await app.root.getByRole("button", { name: "Edit environments" }).click();
  const dialog = app.page.getByRole("dialog", { name: "Environments" });
  await expect(dialog).toBeVisible();
  return dialog;
};
const notice = (app: App, text: string) => app.page.locator(".toast").filter({ hasText: text });
const undo = (app: App, text: string) => notice(app, text).getByRole("button", { name: "Undo" }).click();
const removeVariable = async (app: App, name: string) => {
  const dialog = app.page.getByRole("dialog", { name: "Environments" });
  await dialog.locator("tr", { has: app.page.locator(`button[aria-label="Show value of ${name}"]`) }).getByRole("button", { name: /^Remove row/ }).click();
};
const removeEnvironment = async (app: App, name: string) => {
  const dialog = app.page.getByRole("dialog", { name: "Environments" });
  await dialog.getByRole("complementary", { name: "Environments" }).getByRole("button", { name }).click();
  await dialog.getByRole("button", { name: /^Delete/ }).first().click();
};
/** The keychain answers now: a slow one by itself, a locked one after Retry. */
const answer = async (app: App, reads: "wait" | "fail") => {
  await app.page.evaluate(() => (window as any).__finishReads());
  if (reads === "fail") await app.page.getByRole("button", { name: "Retry" }).first().click();
};
/** Non-empty secret values in the keychain, by environment. */
const inKeychain = (page: Page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [...((window as any).__keychain as Map<string, string>)]
        .map(([id, json]) => [id, Object.fromEntries(Object.entries(JSON.parse(json)).filter(([, v]) => v !== ""))] as const)
        .filter(([, vars]) => Object.keys(vars).length > 0),
    ),
  );
/** Any secret value kept outside the keychain. */
const leaks = (page: Page) =>
  page.evaluate((values) => {
    const text = [localStorage, sessionStorage].map((s) => JSON.stringify({ ...s })).join();
    return values.filter((v) => text.includes(v));
  }, [ALPHA, BETA, OTHER]);
/** What the dialog shows for a secret, once revealed. */
const shown = async (app: App, env: string, name: string) => {
  const dialog = app.page.getByRole("dialog", { name: "Environments" });
  await dialog.getByRole("complementary", { name: "Environments" }).getByRole("button", { name: env }).click();
  await dialog.getByRole("button", { name: `Show value of ${name}` }).click();
  return dialog.getByLabel(`${name} value (secret)`).inputValue();
};

for (const reads of ["wait", "fail"] as const) {
  const when = reads === "wait" ? "a slow keychain" : "a locked keychain";

  test(`${when}: a variable, then its environment, deleted before the read, come back whatever Undo is pressed first`, async ({ app }) => {
    test.setTimeout(60_000);
    for (const first of ["variable", "environment"]) {
      await asWindows(app.page, { keychain: KEYCHAIN, reads });
      await app.open({ environments: withSecrets });
      await openEnvironments(app);
      await removeVariable(app, "alphaKey");
      await holdNotices(app.page);
      await removeEnvironment(app, "Local");
      await app.page.getByRole("dialog", { name: "Environments" }).getByRole("button", { name: "Done" }).click();
      await answer(app, reads);
      await expect.poll(() => inKeychain(app.page)).toEqual({ production: { other: OTHER } });
      if (first === "variable") {
        await undo(app, "alphaKey");
        // Nowhere to put it yet, so the notice stays. A second press adds nothing.
        await undo(app, "alphaKey");
        await expect(notice(app, "alphaKey")).toBeVisible();
        await app.shot(`variable-undo-stays-${reads}`);
        await undo(app, "Local");
      } else {
        await undo(app, "Local");
        await undo(app, "alphaKey");
        await expect(notice(app, "alphaKey")).toHaveCount(0);
      }
      await expect.poll(() => inKeychain(app.page), `${first} first`).toEqual(KEYCHAIN);
      await openEnvironments(app);
      expect(await shown(app, "Local", "alphaKey")).toBe(ALPHA);
      expect(await shown(app, "Local", "betaKey")).toBe(BETA);
      expect((await app.stored<Environment[]>("environments"))[0].vars.filter((v) => v.id === "alpha")).toHaveLength(1);
      expect(await leaks(app.page)).toEqual([]);
    }
  });

  test(`${when}: a delete whose notice was closed before the read is final`, async ({ app }) => {
    await asWindows(app.page, { keychain: KEYCHAIN, reads });
    await app.open({ environments: withSecrets });
    await openEnvironments(app);
    await removeVariable(app, "alphaKey");
    await notice(app, "alphaKey").getByRole("button", { name: "Dismiss" }).click();
    await removeEnvironment(app, "Production");
    await notice(app, "Production").getByRole("button", { name: "Dismiss" }).click();
    await expect(app.page.locator(".toast")).toHaveCount(0);
    await app.page.getByRole("dialog", { name: "Environments" }).getByRole("button", { name: "Done" }).click();
    await answer(app, reads);
    await expect.poll(() => inKeychain(app.page)).toEqual({ local: { beta: BETA } });
    expect(await leaks(app.page)).toEqual([]);
  });
}

test("Undo pressed in another section, after the dialog closed and the keychain was read, brings the environment back with its secrets", async ({ app }) => {
  await asWindows(app.page, { keychain: KEYCHAIN, reads: "wait" });
  await app.open({ environments: withSecrets, suites: [suite("smoke", "Smoke checks", [testCase("one", "List people", "{{baseUrl}}/people", [])])], more: { "test-open-suite": "smoke" } });
  await openEnvironments(app);
  await removeEnvironment(app, "Production");
  await holdNotices(app.page);
  await app.page.getByRole("button", { name: "Done" }).focus();
  await app.page.keyboard.press("Escape");
  await app.section("Testing");
  await answer(app, "wait");
  await expect.poll(() => inKeychain(app.page)).toEqual({ local: KEYCHAIN.local });
  await undo(app, "Production");
  await app.section("Requests");
  await openEnvironments(app);
  const value = await shown(app, "Production", "otherKey");
  await app.page.waitForTimeout(300); // the dialog fades in
  await app.shot("secret-undo");
  expect(value).toBe(OTHER);
  await expect.poll(() => inKeychain(app.page)).toEqual(KEYCHAIN);
  expect(await leaks(app.page)).toEqual([]);
});

// ---- sticky notes ----

const note = (id: string, x: number, text: string): FlowNode => ({ id, type: "note", position: { x, y: 160 }, text, width: 200, height: 120 });
const inFlow = (nodes: FlowNode[], extra: Seed["more"] = {}): Seed => ({ section: "flows", flows: [{ id: "one", name: "One", description: "", nodes, edges: [] } satisfies Flow], more: { "flow-open": "one", ...extra } });
const notes = (app: App) => app.root.getByRole("textbox", { name: "Sticky note" });
const caretAt = async (app: App, i: number, at: number) => {
  await notes(app).nth(i).evaluate((e, p) => {
    (e as HTMLTextAreaElement).focus();
    (e as HTMLTextAreaElement).setSelectionRange(p, p);
  }, at);
};
const leaveNote = (app: App) => app.page.evaluate(() => (document.activeElement as HTMLElement).blur());

test("an input method writes in the middle of a sticky note", async ({ app }) => {
  const { page } = app;
  await app.open(inFlow([note("a", 340, "First last")]));
  const ime = await page.context().newCDPSession(page);
  const compose = (text: string) => ime.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
  await caretAt(app, 0, 5);
  // As an input method sends it: the text in progress grows and changes, then is taken.
  for (const text of ["n", "に", "にh", "にほ", "にほn", "にほん", "日本"]) await compose(text);
  await expect(notes(app)).toHaveValue("First日本 last");
  await ime.send("Input.insertText", { text: "日本" });
  await expect(notes(app)).toHaveValue("First日本 last");
  expect(await notes(app).evaluate((e) => (e as HTMLTextAreaElement).selectionStart)).toBe(7);
  // A second word straight after it, then one given up.
  await compose("ご");
  await ime.send("Input.insertText", { text: "語" });
  await compose("x");
  await compose("");
  await page.keyboard.type(" ok");
  await expect(notes(app)).toHaveValue("First日本語 ok last");
  await expect.poll(async () => (await app.stored<{ nodes: { text: string }[] }[]>("flows"))[0].nodes[0].text).toBe("First日本語 ok last");
});

test("fast typing in the middle of a note stays there in a large flow on a slow computer", async ({ app }) => {
  test.setTimeout(60_000);
  const { page } = app;
  const steps = Array.from({ length: 81 }, (_, i): FlowNode => ({ id: `w${i}`, type: "wait", position: { x: 340 + (i % 9) * 260, y: 400 + Math.floor(i / 9) * 120 }, ms: 1 }));
  await app.open(inFlow([note("a", 340, "First last"), ...steps]));
  await caretAt(app, 0, 5);
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.keyboard.type(" the quick", { delay: 60 });
  await page.keyboard.type(" brown fox");
  await page.keyboard.press("Backspace");
  await session.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await expect(notes(app)).toHaveValue("First the quick brown fo last");
});

test("two notes: each keeps its own text, and Undo and Redo of the flow take them in turn", async ({ app }) => {
  const { page } = app;
  await app.open(inFlow([note("a", 340, "One end"), note("b", 640, "Two end")]));
  const both = async () => [await notes(app).nth(0).inputValue(), await notes(app).nth(1).inputValue()];
  await caretAt(app, 0, 3);
  await page.keyboard.type(" aaa");
  await caretAt(app, 1, 3);
  await page.keyboard.type(" bbb");
  await caretAt(app, 0, 0);
  await page.keyboard.type("ccc ");
  expect(await both()).toEqual(["ccc One aaa end", "Two bbb end"]);
  await leaveNote(app);
  const seen: string[][] = [];
  for (const key of ["Control+z", "Control+z", "Control+z", "Control+y", "Control+y", "Control+y"]) {
    await page.keyboard.press(key);
    seen.push(await both());
  }
  expect(seen).toEqual([
    ["One aaa end", "Two bbb end"],
    ["One aaa end", "Two end"],
    ["One end", "Two end"],
    ["One aaa end", "Two end"],
    ["One aaa end", "Two bbb end"],
    ["ccc One aaa end", "Two bbb end"],
  ]);
  // Typing goes on from what Undo left.
  await page.keyboard.press("Control+z");
  await caretAt(app, 0, 3);
  await page.keyboard.type("!");
  expect(await both()).toEqual(["One! aaa end", "Two bbb end"]);
});

// ---- Schedule steps in saved runs ----

const RUN = "run-1";
/** A run as an older version stored it: the Schedule step named by the app, its time as saved. */
function savedRun(schedule: Schedule, wrote: string, label?: string): FlowRun {
  const node: FlowNode = { id: "daily", type: "schedule", position: { x: 80, y: 160 }, schedule, enabled: true, environmentId: "local", ...(label === undefined ? {} : { label }) };
  const loop: FlowNode = { id: "loop", type: "loop", position: { x: 340, y: 160 }, data: { name: "people.csv", columns: ["id"], rows: [["1"]] }, rows: null } as unknown as FlowNode;
  const at = "2026-12-20T21:30:00.000Z";
  const step = (index: number, n: FlowNode, name: string, notes: string[]): FlowStep => ({ index, nodeId: n.id, nodeType: n.type, label: name, status: "done", output: "next", nextNodeId: null, startedAt: at, durationMs: 1, varsBefore: {}, varsAfter: {}, notes });
  return {
    id: RUN, flowId: "one", flowName: "One", environmentName: "Local", trigger: "daily", triggerLabel: wrote, startedAt: at, finishedAt: "2026-12-20T21:30:01.000Z", end: "completed", steps: 1, failedSteps: 0,
    flow: { id: "one", name: "One", description: "", nodes: [node, loop], edges: [] },
    stepList: [step(0, node, label ?? wrote, [`Started by its schedule: ${wrote}.`])],
    vars: {}, log: [],
  } as unknown as FlowRun;
}
/** Pinned, so that it stays however old it is. */
const storeRun = (page: Page, run: FlowRun) =>
  page.evaluate(async (run) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("rest-runner-runs");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const { id, startedAt: at } = run;
    const { stepList, ...head } = run;
    const { flow: _f, vars: _v, log: _l, ...row } = head;
    const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
    const tx = db.transaction(["runs", "pieces", "listings"], "readwrite");
    tx.objectStore("pieces").put({ runId: id, seq: 0, json: json({ kind: "flow", run: head }), maskedAt: 1 });
    tx.objectStore("pieces").put({ runId: id, seq: 1, json: json(stepList.map((item) => ({ key: `step:${item.index}`, item }))), maskedAt: 1 });
    tx.objectStore("listings").put({ runId: id, step: -1, lists: [["flow", at, id, -1], [`flow:${run.flowId}`, at, id, -1]], row });
    tx.objectStore("runs").put({ id, startedAt: at, savedAt: at, pinnedAt: at, bytes: 1, headBytes: 1, nextSeq: 2, maskedAt: 1, summary: { id, startedAt: at, subject: { kind: "flow" }, state: { at: "ended", finishedAt: at, how: "completed" }, counts: {}, environment: {} } });
    await new Promise((resolve) => (tx.oncomplete = resolve));
    db.close();
  }, run);

for (const { name, schedule, wrote, label, shown, says } of [
  { name: "a daily schedule", schedule: { kind: "daily", time: "21:30" }, wrote: "Daily at 21:30", shown: "Daily at 09:30 PM", says: "Daily at 09:30 PM" },
  { name: "chosen days", schedule: { kind: "weekdays", days: [1, 3], time: "07:05" }, wrote: "Mon, Wed at 07:05", shown: "Mon, Wed at 07:05 AM", says: "Mon, Wed at 07:05 AM" },
  { name: "an interval", schedule: { kind: "interval", minutes: 15 }, wrote: "Every 15 minutes", shown: "Every 15 minutes", says: "Every 15 minutes" },
  { name: "a typed name that is another schedule's", schedule: { kind: "daily", time: "21:30" }, wrote: "Daily at 21:30", label: "Mon, Wed at 07:05", shown: "Mon, Wed at 07:05", says: "Daily at 09:30 PM" },
] as { name: string; schedule: Schedule; wrote: string; label?: string; shown: string; says: string }[])
  test(`a run saved by an older version, and a schedule changed since: ${name}`, async ({ app }, info) => {
    const run = savedRun(schedule, wrote, label);
    // The flow as it is now runs at another time and has another name.
    const now: FlowNode = { ...(run.flow.nodes[0] as Extract<FlowNode, { type: "schedule" }>), schedule: { kind: "daily", time: "03:00" }, enabled: false, label: label === undefined ? undefined : "Night" };
    const seed: Seed = { section: "flows", flows: [{ ...run.flow, nodes: [now, run.flow.nodes[1]] }], more: { "flow-open": "one" } };
    await app.open(seed);
    await expect(app.root.locator(".flow-canvas")).toBeVisible();
    await expect.poll(() => app.page.evaluate(async () => (await indexedDB.databases()).some((d) => d.name === "rest-runner-runs"))).toBe(true);
    await storeRun(app.page, run);
    await app.start();
    // The run panel, drawn over the changed flow.
    const panel = app.root.getByRole("complementary", { name: "Flow run" });
    const step = panel.locator(".flow-step-name");
    await expect(step).toHaveText(shown);
    await step.click();
    await expect(panel.locator(".flow-step-body p")).toHaveText(`Started by its schedule: ${says}.`);
    await panel.getByRole("button", { name: "Open report" }).click();
    await expect(app.root.locator(".flow-report-detail h3")).toHaveText(shown);
    await app.shot(`older-run-${name.split(" ").slice(0, 3).join("-")}`);
    for (const kind of ["CSV", "HTML"]) {
      const download = app.page.waitForEvent("download");
      await app.root.getByRole("button", { name: `Export ${kind} report` }).click();
      const file = info.outputPath(`report.${kind.toLowerCase()}`);
      await (await download).saveAs(file);
      const text = fs.readFileSync(file, "utf8");
      expect(text, kind).toContain(label ?? wrote);
      expect(text, kind).not.toMatch(/ at \d\d:\d\d [AP]M/);
    }
  });
