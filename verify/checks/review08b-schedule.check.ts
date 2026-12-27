// Review 08b (Check 5): a schedule that falls due while its suite and flow tabs are closed, and while Runs is on screen.
import type { Flow, FlowNode } from "../../src/lib/flows/types";
import { assertion, expect, suite, test, testCase } from "../check";

const checkedSuite = suite("sched-suite", "Scheduled checks", [
  testCase("c1", "People up", "{{baseUrl}}/people", [assertion("a1", "status", "", "eq", "200")]),
]);

const scheduledFlow: Flow = {
  id: "sched-flow",
  name: "Every minute check",
  description: "",
  nodes: [
    {
      id: "sched",
      type: "schedule",
      position: { x: 80, y: 160 },
      enabled: true,
      schedule: { kind: "interval", minutes: 1 },
      environmentId: "local",
    } as FlowNode,
    {
      id: "run-s",
      type: "run-suite",
      position: { x: 340, y: 160 },
      suiteId: "sched-suite",
      retry: { times: 0, delayMs: 0 },
    } as FlowNode,
  ],
  edges: [{ id: "e1", source: "sched", sourceHandle: "next", target: "run-s" }],
};

test("a schedule due while its suite and flow tabs are closed and Runs is on screen runs, updates Runs, sidebar, and Last run", async ({ app, api }) => {
  api.on("GET /local/people", { json: [{ name: "Ada" }] });
  // Start 10 seconds before a due minute, with schedule-environments-saved already set.
  await app.page.clock.install({ time: new Date("2026-12-25T21:29:50Z") });
  await app.open({
    suites: [checkedSuite],
    flows: [scheduledFlow],
    more: {
      "schedule-environments-saved": true,
      "flow-schedules": {
        sched: { key: JSON.stringify({ kind: "interval", minutes: 1 }), handledDue: "2026-12-25T21:29:00.000Z" },
      },
    },
  });

  // Neither the flow tab nor the suite tab is open — only the default request tab.
  await expect(app.root.getByRole("tablist", { name: "Open tabs" })).toHaveCount(0);

  // Switch to Runs page before the schedule comes due.
  await app.goTo("Runs");
  await expect(app.root.getByRole("heading", { name: "No runs yet" })).toBeVisible();

  // Advance clock past 21:30:00Z + the 15 s scheduler tick.
  await expect
    .poll(
      async () => {
        await app.page.clock.runFor(5_000);
        return api.calls.length;
      },
      { timeout: 15_000 },
    )
    .toBe(1);
  expect(api.calls).toEqual(["GET /local/people"]);

  // Runs page updates live while staying on Runs.
  await expect(app.root.locator(".runs-row")).toHaveCount(1, { timeout: 10_000 });
  await expect(app.root.locator(".runs-row").first()).toContainText("Every minute check");
  // Failed badge is not raised for a passed run (and Runs was on screen).
  await expect(app.page.getByRole("button", { name: "Runs", exact: true })).toBeVisible();

  // Switch back to Library: sidebar shows last results for BOTH the flow and the suite it ran.
  await app.goTo("Library");
  await app.showSidebar();
  await expect(app.sidebar.getByRole("treeitem", { name: /Every minute check, flow, passed/ })).toBeVisible();
  await expect(app.sidebar.getByRole("treeitem", { name: /Scheduled checks, suite, passed/ })).toBeVisible();

  // Opening the previously closed suite tab shows the scheduled flow run as its Last run.
  await app.sidebar.getByRole("treeitem", { name: /Scheduled checks/ }).locator(".tree-main").dblclick();
  const lastRun = app.root.getByRole("complementary", { name: "Last run" });
  await expect(lastRun.getByRole("button", { name: "Open report" })).toBeVisible();
  await expect(lastRun).toContainText("1of 1 case run passed");

  // Opening the previously closed flow tab shows the scheduled run.
  await app.sidebar.getByRole("treeitem", { name: /Every minute check/ }).locator(".tree-main").dblclick();
  await expect(app.root.getByRole("button", { name: "Open report" })).toBeVisible();
});
