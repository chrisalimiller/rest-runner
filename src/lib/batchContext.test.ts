import { describe, expect, it } from "vitest";
import { classifyPlaceholders, csvPlaceholderMarkers } from "./batchContext";
import { unresolvedPlaceholders } from "./request";
import { newRequest } from "./defaults";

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
