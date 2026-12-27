import { describe, expect, it } from "vitest";
import { recordSave, saveFailureMessage, type SaveFailures } from "./saveStatus";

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

  it("names closed drafts that had no room", () => {
    expect(saveFailureMessage(recordSave([], "closedTabs", false))).toBe("Could not save: Closed tabs with unsaved changes.");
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
