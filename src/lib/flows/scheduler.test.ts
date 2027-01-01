import { expect, it, vi } from "vitest";

const { startRun, plan } = vi.hoisted(() => ({ startRun: vi.fn(), plan: vi.fn() }));
vi.mock("./scheduledRuns", () => ({ planScheduledRuns: plan, refuseRun: vi.fn() }));
vi.mock("../runs/startRun", () => ({ startRun }));
vi.mock("../runs/jobs/flow", () => ({ flowJob: () => ({ kind: "flow" }) }));
vi.mock("../runs/registry", () => ({ running: () => [] }));
vi.mock("../library/libraryStore", () => ({ libraryStore: { get: () => ({ flows: [] }) } }));
vi.mock("./items", () => ({ readFlowItems: () => ({}) }));
vi.mock("../environments", () => ({ loadEnvironments: () => [] }));
vi.mock("../activeEnvironment", () => ({ getActiveEnvironmentId: () => null }));

it("starts scheduled flows without asking for production confirmation", async () => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  plan.mockReturnValue({ next: {}, toRun: [{ flow: {}, entryNodeId: "schedule", env: { isProduction: true } }] });
  const { tick, resetSchedulerForTests } = await import("./scheduler");
  try {
    tick(new Date("2026-01-01T00:00:00Z"));
    expect(startRun).toHaveBeenCalledOnce();
    expect(startRun).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ ask: false }));
  } finally { resetSchedulerForTests(); vi.unstubAllGlobals(); }
});
