import { describe, expect, it } from "vitest";
import { classifyPlaceholders, retryContext } from "./batchContext";
import { newRequest } from "./defaults";
import type { Environment } from "./environments";
import { captureRunEnvironment } from "./runEnvironment";

const env = (id: string, name: string): Environment => ({ id, name, color: "green", vars: [] });
const def = { ...newRequest(), url: "{{base}}/{{id}}?t={{token}}&s={{set}}&n={{nope}}" };

describe("classifyPlaceholders", () => {
  it("sorts each placeholder by where its value comes from", () => {
    const got = classifyPlaceholders({ ...def, preScript: 'rr.vars.set("set", "1");' }, ["id", "extra"], { base: "b" }, { token: "t" });
    expect(got).toMatchObject({ matched: ["id"], fromEnv: ["base"], fromScripts: ["token", "set"], missing: ["nope"], unused: ["extra"] });
  });
});

describe("retryContext", () => {
  const staging = env("s", "Staging");
  const context = (current: Environment | null, envVars = { base: "b" }) =>
    retryContext({ def, columns: ["id"], envVars, scriptVars: { token: "t" }, runEnvironment: captureRunEnvironment(staging), environment: current });

  it("works out the missing placeholders from the run's request and columns and today's values", () => {
    expect(context(staging).missing).toEqual(["set", "nope"]);
    expect(context(staging, {} as { base: string }).missing).toEqual(["base", "set", "nope"]);
  });
  it("says it sends the request from the start of the run, and with which environment", () => {
    expect(context(staging)).toMatchObject({ environmentChanged: false, note: "Sends the request as it was when this run started, with the environment selected now: Staging." });
  });
  it("says clearly when the environment differs from the run's", () => {
    expect(context(env("p", "Production"))).toMatchObject({
      environmentChanged: true,
      note: "Sends the request as it was when this run started, but with a different environment: Production now, not Staging as in the run.",
    });
    expect(context(null).note).toBe("Sends the request as it was when this run started, but with a different environment: no environment now, not Staging as in the run.");
  });
  it("is the same environment after a rename", () => {
    expect(context(env("s", "Stage 2")).environmentChanged).toBe(false);
  });
});
