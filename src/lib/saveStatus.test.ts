import { describe, expect, it } from "vitest";
import { commitSave, recordSave, saveFailureMessage, type SaveFailures } from "./saveStatus";

describe("save failures", () => {
  it("has no notice when nothing failed", () => {
    expect(saveFailureMessage([])).toBeNull();
  });

  it("names every store that last failed, in a fixed order", () => {
    let failures: SaveFailures = [];
    failures = recordSave(failures, "environments", false);
    failures = recordSave(failures, "collections", false);
    expect(saveFailureMessage(failures)).toBe("Could not save: Collections, Environments.");
    failures = recordSave(failures, "tabs", false);
    failures = recordSave(failures, "history", false);
    failures = recordSave(failures, "scriptVars", false);
    expect(saveFailureMessage(failures)).toBe("Could not save: Collections, Open tabs, History, Script variables, Environments.");
  });

  it("clears only the store that saved again", () => {
    let failures: SaveFailures = recordSave(recordSave([], "tabs", false), "history", false);
    failures = recordSave(failures, "tabs", true);
    expect(failures).toEqual(["history"]);
  });

  it("returns the same list when nothing changed, so React can skip the update", () => {
    const none: SaveFailures = [];
    expect(recordSave(none, "tabs", true)).toBe(none);
    const one = recordSave(none, "tabs", false);
    expect(recordSave(one, "tabs", false)).toBe(one);
  });
});

describe("commitSave", () => {
  it("hands back the candidate once it was stored", () => {
    const stored: string[] = [];
    const result = commitSave("next", (v) => {
      stored.push(v);
      return true;
    });
    expect(result).toEqual({ saved: true, value: "next" });
    expect(stored).toEqual(["next"]);
  });

  it("reports failure and hands back nothing to apply", () => {
    expect(commitSave("next", () => false)).toEqual({ saved: false });
  });
});
