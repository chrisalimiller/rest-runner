import { beforeEach, describe, expect, it, vi } from "vitest";

const FLOWS = "rest-runner.flows";
const APP = "rest-runner.active-environment";
const OLD_FLOW = "rest-runner.flow-environment";
const MARKER = "rest-runner.schedule-environments-saved";
const OLD_TEST = "rest-runner.test-environment";

let stored: Map<string, string>;
let refused: Set<string>;

beforeEach(() => {
  stored = new Map();
  refused = new Set();
  vi.resetModules();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (refused.has(k)) throw new Error("full");
      stored.set(k, v);
    },
    removeItem: (k: string) => void stored.delete(k),
  });
});

const put = (key: string, value: unknown) => stored.set(key, JSON.stringify(value));
const step = (id: string, environmentId?: string | null) => ({
  id,
  type: "schedule",
  position: { x: 0, y: 0 },
  schedule: { kind: "daily", time: "09:00" },
  enabled: true,
  ...(environmentId === undefined ? {} : { environmentId }),
});
const oldInstall = (flowEnv?: string | null) => {
  put("rest-runner.environments", ["local", "staging", "prod"].map((id) => ({ id, name: id, vars: [] })));
  put(APP, "local");
  put(OLD_TEST, "prod");
  if (flowEnv !== undefined) put(OLD_FLOW, flowEnv);
  put(FLOWS, [{ id: "f", name: "Nightly", description: "", nodes: [step("follows"), step("pinned", "prod"), step("none", null)], edges: [] }]);
};
const start = async () => {
  vi.resetModules();
  const [workspace, flows, active] = await Promise.all([import("./workspaceStore"), import("./flows/flows"), import("./activeEnvironment")]);
  workspace.upgradeEnvironmentStorage();
  return { ...flows, ...active };
};
const stepEnvs = (flows: { nodes: object[] }[]) => flows[0].nodes.map((n) => ("environmentId" in n ? n.environmentId : "follows"));
const storedEnvs = () => stepEnvs(JSON.parse(stored.get(FLOWS)!));

describe("upgrade to one environment", () => {
  it("starts from the environment selected in Requests, not the Testing or Flows one", async () => {
    oldInstall("staging");
    const app = await start();
    expect(app.getActiveEnvironmentId()).toBe("local");
    expect(stored.has(OLD_TEST)).toBe(false);
  });

  it("saves the old Flows environment onto schedule steps that followed the switch, and removes the old key", async () => {
    oldInstall("staging");
    await start();
    expect(storedEnvs()).toEqual(["staging", "prod", null]);
    expect(stored.has(OLD_FLOW)).toBe(false);
  });

  it.each([
    ["None", null],
    ["never stored", undefined],
    ["a deleted environment", "gone"],
  ])("saves No environment when the old Flows value was %s", async (_, old) => {
    oldInstall(old);
    await start();
    expect(storedEnvs()).toEqual([null, "prod", null]);
  });

  it("changes nothing on a second start, including a step set to follow the app afterwards", async () => {
    oldInstall("staging");
    await start();
    const flows = JSON.parse(stored.get(FLOWS)!);
    delete flows[0].nodes[0].environmentId;
    put(FLOWS, flows);
    const before = [...stored];
    const app = await start();
    expect([...stored]).toEqual(before);
    expect(stepEnvs(app.loadFlows())).toEqual(["follows", "prod", null]);
  });

  it("keeps the old key when storage refuses the flows, runs the schedules where they ran before, and tries again", async () => {
    oldInstall("staging");
    refused.add(FLOWS);
    const app = await start();
    expect(stored.get(OLD_FLOW)).toBe('"staging"');
    expect(stepEnvs(app.loadFlows())).toEqual(["staging", "prod", null]);
    refused.clear();
    await start();
    expect(storedEnvs()).toEqual(["staging", "prod", null]);
    expect(stored.has(OLD_FLOW)).toBe(false);
  });

  it("keeps an explicit follow choice made when storage becomes writable", async () => {
    oldInstall("staging");
    refused.add(FLOWS);
    const app = await start();
    const flows = app.loadFlows();
    const schedule = flows[0].nodes[0];
    if (schedule.type !== "schedule") throw new Error("Expected a Schedule step");
    delete schedule.environmentId;

    expect(app.saveFlows(flows)).toBe(false);
    expect(stored.has(OLD_FLOW)).toBe(true);
    refused.clear();
    expect(app.saveFlows(flows)).toBe(true);
    expect(stepEnvs(app.loadFlows())).toEqual(["follows", "prod", null]);
    const restarted = await start();
    expect(stepEnvs(restarted.loadFlows())).toEqual(["follows", "prod", null]);
  });

  it("keeps legacy schedules pinned when storage accepts the flows but refuses the marker", async () => {
    oldInstall("staging");
    refused.add(MARKER);
    const app = await start();
    expect(storedEnvs()).toEqual(["staging", "prod", null]);
    const flows = app.loadFlows();
    const schedule = flows[0].nodes[0];
    if (schedule.type !== "schedule") throw new Error("Expected a Schedule step");
    delete schedule.environmentId;

    expect(app.saveFlows(flows)).toBe(false);
    expect(storedEnvs()).toEqual(["staging", "prod", null]);
    refused.clear();
    expect(app.saveFlows(flows)).toBe(true);
    await start();
    expect(storedEnvs()).toEqual(["follows", "prod", null]);
  });

  it("does not treat a fresh install as an upgrade", async () => {
    await start();
    expect(stored.has(FLOWS)).toBe(false);
    put(FLOWS, [{ id: "f", name: "Imported", description: "", nodes: [step("follows")], edges: [] }]);
    const app = await start();
    expect(stepEnvs(app.loadFlows())).toEqual(["follows"]);
  });
});

describe("a new schedule's environment", () => {
  it("is the app's selected environment", async () => {
    oldInstall("staging");
    await start();
    const { scheduleEnvironmentId, buildScheduleFlow } = await import("./flows/suiteSchedule");
    const { setActiveEnvironmentId } = await import("./activeEnvironment");
    setActiveEnvironmentId("prod");
    expect(scheduleEnvironmentId()).toBe("prod");
    const { flow } = buildScheduleFlow({ id: "s", name: "Smoke" } as never, scheduleEnvironmentId());
    expect(flow.nodes[0]).toMatchObject({ type: "schedule", environmentId: "prod" });
    setActiveEnvironmentId("gone");
    expect(scheduleEnvironmentId()).toBe(null);
  });
});
