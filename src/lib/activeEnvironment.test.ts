import { beforeEach, describe, expect, it, vi } from "vitest";
import { ACTIVE_ENV_KEY } from "./storage";

let stored: Map<string, string>;
let refuse = false;

beforeEach(() => {
  stored = new Map();
  refuse = false;
  vi.resetModules();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (refuse) throw new Error("full");
      stored.set(k, v);
    },
  });
});

const store = () => import("./activeEnvironment");

describe("active environment", () => {
  it("starts from the environment stored by Requests", async () => {
    stored.set(ACTIVE_ENV_KEY, JSON.stringify("staging"));
    expect((await store()).getActiveEnvironmentId()).toBe("staging");
  });

  it("tells every section about a switch, and keeps it for the next start", async () => {
    const s = await store();
    const seen: (string | null)[] = [];
    s.subscribeActiveEnvironment(() => seen.push(s.getActiveEnvironmentId()));
    const stop = s.subscribeActiveEnvironment(() => seen.push("second"));
    s.setActiveEnvironmentId("prod");
    stop();
    s.setActiveEnvironmentId(null);
    expect(seen).toEqual(["prod", "second", null]);
    vi.resetModules();
    s.setActiveEnvironmentId("prod");
    expect((await store()).getActiveEnvironmentId()).toBe("prod");
  });

  it("switches even when storage refuses the write", async () => {
    const s = await store();
    refuse = true;
    s.setActiveEnvironmentId("prod");
    expect(s.getActiveEnvironmentId()).toBe("prod");
  });
});
