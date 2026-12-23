import { expect, it } from "vitest";
import type { Environment } from "../environments";
import { newFlow, newNode } from "./flows";
import { planScheduledRuns } from "./scheduledRuns";
import type { Flow, ScheduleNode } from "./types";

it("starts a due flow from its Schedule step in Production while the app is on Local", () => {
  const production: Environment = { id: "prod", name: "Production", vars: [], isProduction: true };
  const local: Environment = { id: "local", name: "Local", vars: [] };
  const schedule: ScheduleNode = {
    ...newNode("schedule", { x: 0, y: 0 }, production.id) as ScheduleNode,
    enabled: true,
    schedule: { kind: "interval", minutes: 1 },
  };
  const flow: Flow = { ...newFlow(), nodes: [schedule] };
  const started = new Date(2026, 0, 1, 12, 0, 30);
  const now = new Date(2026, 0, 1, 12, 1, 10);
  const items = { suites: [], findRequest: () => null };
  const initial = planScheduledRuns([flow], {}, started, started, new Set(), items, [local, production], local.id);
  expect(initial.toRun).toEqual([]);
  const plan = planScheduledRuns([flow], initial.next, now, started, new Set(), items, [local, production], local.id);
  expect(plan.toRun).toEqual([{ flow, entryNodeId: schedule.id, env: production }]);
  expect(planScheduledRuns([flow], plan.next, now, started, new Set(), items, [local, production], local.id).toRun).toEqual([]);
  const running = planScheduledRuns([flow], initial.next, now, started, new Set([flow.id]), items, [local, production], local.id);
  expect(running.toRun).toEqual([]);
  const deleted = planScheduledRuns([flow], initial.next, now, started, new Set(), items, [local], local.id);
  expect(deleted.toRun).toEqual([]);
  expect(deleted.next[schedule.id].skipped?.reason).toBe("its environment was deleted");
});
