import { describe, expect, it } from "vitest";
import { classifyPlaceholders, csvPlaceholderMarkers, retryContext } from "./batchContext";
import { unresolvedPlaceholders } from "./request";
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

describe("CSV placeholder markers", () => {
  it("marks only supplied names and preserves real values", () => {
    const vars = { base: "https://api.example.test", token: "sample" };
    expect(unresolvedPlaceholders(def, csvPlaceholderMarkers(vars, ["id", "base"]))).toEqual(["set", "nope"]);
    expect(unresolvedPlaceholders(def, csvPlaceholderMarkers(vars, undefined))).toEqual(["id", "set", "nope"]);
    expect(vars.base).toBe("https://api.example.test");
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
  it("explains which inputs are reused and which ones are current", () => {
    expect(context(staging)).toMatchObject({ environmentChanged: false, note: "Sends the failed rows again with the request, row values, and options from the start of this run. Uses the current environment (Staging) and script variables." });
  });
  it("says clearly when the environment differs from the run's", () => {
    expect(context(env("p", "Production"))).toMatchObject({
      environmentChanged: true,
      note: "Sends the failed rows again with the request, row values, and options from the start of this run. Uses the current script variables and environment (now Production, previously Staging).",
    });
    expect(context(null).note).toBe("Sends the failed rows again with the request, row values, and options from the start of this run. Uses the current script variables and environment (now none, previously Staging).");
  });
  it("is the same environment after a rename", () => {
    expect(context(env("s", "Stage 2")).environmentChanged).toBe(false);
  });
});
