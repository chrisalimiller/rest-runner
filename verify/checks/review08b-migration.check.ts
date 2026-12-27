// Review 08b (Check 6): first start after 0.3.10 when only some storage writes succeed, in different orders.
// Nothing old may be removed before its new form is stored.
import type { Flow } from "../../src/lib/flows/types";
import { expect, request, saved, suite, test, testCase, type Seed } from "../check";

const reqA = request("req-a", "{{baseUrl}}/a", { name: "Alpha request" });
const flowA: Flow = {
  id: "flow-a",
  name: "Nightly",
  description: "",
  nodes: [
    { id: "sched", type: "schedule", position: { x: 80, y: 160 }, enabled: true, schedule: { kind: "daily", time: "09:00" } },
    { id: "call", type: "run-request", position: { x: 340, y: 160 }, requestId: "req-a", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
  ],
  edges: [{ id: "e1", source: "sched", sourceHandle: "next", target: "call" }],
};
const legacySuite = {
  ...suite("suite-a", "Smoke", [testCase("c1", "Check A", "{{baseUrl}}/a", [])]),
  cases: [{ ...testCase("c1", "Check A", "{{baseUrl}}/a", []), sourceRequestId: "req-a" }],
};

const legacySeed = (section: string, refused: string[]): Seed => ({
  collections: [{ id: "col-a", name: "Work", items: [saved(reqA)] }],
  suites: [legacySuite as never],
  flows: [flowA],
  section: section as never,
  more: {
    "schedule-environments-saved": false,
    "review-refuse": refused,
    "test-open-suite": "suite-a",
    "flow-open": "flow-a",
    "flow-environment": "local",
    "test-environment": "local",
    tabs: { v: 1, activeId: "t1", tabs: [{ id: "t1", def: { ...reqA, url: "{{baseUrl}}/a?draft=1" }, pinned: true, preview: false }] },
  },
});

/** Installs a setItem filter that refuses writes to any key listed in rest-runner.review-refuse. */
async function installRefusal(app: Parameters<Parameters<typeof test>[2]>[0]["app"]) {
  await app.page.addInitScript(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (location.pathname === "/") {
        const raw = localStorage.getItem("rest-runner.review-refuse");
        const refused: string[] = raw ? JSON.parse(raw) : [];
        if (refused.includes(key)) throw new DOMException(`refused ${key}`, "QuotaExceededError");
      }
      return write.call(this, key, value);
    };
  });
}

test("if rest-runner.page fails while rest-runner.tabs succeeds, rest-runner.section is NOT deleted and reload still opens Runs", async ({ app }) => {
  await installRefusal(app);
  await app.open(legacySeed("runs", ["rest-runner.page"]));
  // First start was on Runs (from legacy rest-runner.section = "runs").
  await expect(app.page.getByRole("button", { name: "Runs", exact: true })).toHaveAttribute("aria-current", "page");
  // Because rest-runner.page was refused, rest-runner.section must still be preserved!
  expect(await app.stored("page")).toBeNull();
  expect(await app.stored("section")).toBe("runs");
  // Second start with storage working recovers Runs and removes rest-runner.section.
  await app.page.evaluate(() => localStorage.removeItem("rest-runner.review-refuse"));
  await app.start();
  await expect(app.page.getByRole("button", { name: "Runs", exact: true })).toHaveAttribute("aria-current", "page");
  await expect.poll(() => app.stored("page")).toBe("runs");
  await expect.poll(() => app.stored("section")).toBeNull();
});

const CASES: readonly (readonly [string, readonly string[]])[] = [
  ["tabs refused while page and projects succeed", ["rest-runner.tabs"]],
  ["schedule marker refused while flows and tabs succeed", ["rest-runner.schedule-environments-saved"]],
  ["flows refused while tabs and projects succeed", ["rest-runner.flows"]],
  ["suites backup refused while tabs and collections succeed", ["rest-runner.test-suites.before-links"]],
  ["suites write refused while backup and tabs succeed", ["rest-runner.test-suites"]],
  ["projects refused while suites and tabs succeed", ["rest-runner.projects"]],
];

for (const [label, refused] of CASES) {
  test(`partial first-start failure (${label}) keeps unmigrated legacy data and finishes cleanly on retry`, async ({ app }) => {
    await installRefusal(app);
    await app.open(legacySeed("flows", [...refused]));
    // Check that nothing old was removed before its new form was stored.
    if (refused.includes("rest-runner.tabs")) {
      expect(await app.stored("flow-open")).toBe("flow-a");
      expect(await app.stored("test-open-suite")).toBe("suite-a");
      expect(await app.stored("section")).toBe("flows");
      expect((await app.stored<{ v: number }>("tabs")).v).toBe(1);
    }
    if (refused.includes("rest-runner.schedule-environments-saved") || refused.includes("rest-runner.flows")) {
      expect(await app.stored("flow-environment")).toBe("local");
      expect(await app.stored("test-environment")).toBe("local");
    }
    if (refused.includes("rest-runner.test-suites.before-links") || refused.includes("rest-runner.test-suites")) {
      const rawSuites = await app.stored<Array<{ cases: Array<{ request: Record<string, unknown> }> }>>("test-suites");
      expect("kind" in rawSuites[0].cases[0].request).toBe(false);
    }

    // Allow all writes and restart: every migration completes cleanly.
    await app.page.evaluate(() => localStorage.removeItem("rest-runner.review-refuse"));
    await app.start();
    const tabs = app.root.getByRole("tablist", { name: "Open tabs" }).getByRole("tab");
    await expect(tabs).toHaveCount(3);
    await expect(app.root.getByRole("tablist", { name: "Open tabs" }).getByRole("tab", { selected: true })).toContainText("Nightly");
    await expect.poll(() => app.stored("flow-open")).toBeNull();
    await expect.poll(() => app.stored("flow-environment")).toBeNull();
    await expect.poll(() => app.stored("schedule-environments-saved")).toBe(true);
    const flows = await app.stored<Flow[]>("flows");
    expect(flows[0].nodes[0].type === "schedule" && flows[0].nodes[0].environmentId).toBe("local");
    const suitesAfter = await app.stored<Array<{ cases: Array<{ request: { kind?: string } }> }>>("test-suites");
    expect(suitesAfter[0].cases[0].request.kind).toBe("linked");
    const projectsAfter = await app.stored<{ id: string }[]>("projects");
    expect(projectsAfter).toHaveLength(1);
  });
}
