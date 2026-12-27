import { describe, expect, it } from "vitest";
import { validateImportedMethods } from "./importMethods";

describe("methods in an imported file", () => {
  const suites = (overrides: unknown) => [{ cases: [{ request: { kind: "linked", requestId: "r", overrides } }] }];

  it("refuses an unknown one that a linked test case would send", () => {
    expect(() => validateImportedMethods(suites({ method: "FETCH" }))).toThrow(/unsupported HTTP method/);
    expect(() => validateImportedMethods([{ url: "https://a.test", method: "FETCH" }])).toThrow(/unsupported HTTP method/);
  });

  it("accepts a case without its own method, and other things named overrides", () => {
    for (const o of [{}, { method: "PUT" }, null, undefined]) expect(() => validateImportedMethods(suites(o))).not.toThrow();
    expect(() => validateImportedMethods({ overrides: { method: "fast" } })).not.toThrow();
  });
});
