import { describe, expect, it } from "vitest";
import {
  chosenValue,
  cleanDerived,
  cleanInput,
  defaultValue,
  derivedError,
  evaluateDerived,
  inputOfRef,
  inputProblems,
  inputRefs,
  isInputRef,
  mappingValues,
  newToolInput,
  readChoices,
  resolveInputs,
  validateInput,
} from "./inputs";
import { cleanTools } from "./tools";
import type { Tool, ToolInput } from "./types";

const TODAY = "2026-12-15";

const range: ToolInput = { name: "dates", label: "Dates", kind: "date-range" };
const days: ToolInput = { name: "days", label: "Days back", kind: "number", min: 1, max: 90, default: "7" };
const dryRun: ToolInput = { name: "dry", label: "Dry run", kind: "toggle", onText: "yes", offText: "no" };

function toolOf(inputs: ToolInput[], derived: Tool["derived"] = undefined): Pick<Tool, "inputs" | "derived"> {
  return { inputs, ...(derived ? { derived } : {}) };
}

describe("cleanInput", () => {
  it("keeps a text or dropdown input exactly as it was stored before the other kinds", () => {
    const text = { name: "subscriberId", label: "Subscriber ID", kind: "text", default: "100234" };
    const dropdown = { name: "region", label: "Region", kind: "dropdown", default: "EU", options: ["EU", "US"] };
    expect(cleanInput(text)).toEqual(text);
    expect(JSON.stringify(cleanInput(text))).toBe(JSON.stringify(text));
    expect(cleanInput(dropdown)).toEqual(dropdown);
    expect(JSON.stringify(cleanInput(dropdown))).toBe(JSON.stringify(dropdown));
    expect(cleanInput({ name: "n", kind: "dropdown" })).toEqual({ name: "n", label: "n", kind: "dropdown", options: [] });
  });

  it("reads an unknown or missing kind as text, and refuses what has no name", () => {
    expect(cleanInput({ name: "a", label: "A", kind: "sparkle", options: ["x"] })).toEqual({ name: "a", label: "A", kind: "text" });
    expect(cleanInput({ name: "a" })).toEqual({ name: "a", label: "a", kind: "text" });
    expect(cleanInput({ label: "A" })).toBeNull();
    expect(cleanInput(null)).toBeNull();
    expect(cleanInput("a")).toBeNull();
  });

  it("keeps what each new kind needs and drops the rest", () => {
    expect(cleanInput({ name: "n", kind: "number", min: 1, max: 5, step: 0.5, default: "2", options: ["x"] })).toEqual({ name: "n", label: "n", kind: "number", default: "2", min: 1, max: 5, step: 0.5 });
    expect(cleanInput({ name: "n", kind: "number", min: "1", max: Infinity, step: 0 })).toEqual({ name: "n", label: "n", kind: "number" });
    expect(cleanInput({ name: "d", kind: "date", default: "2026-01-01" })).toEqual({ name: "d", label: "d", kind: "date", default: "2026-01-01" });
    expect(cleanInput({ name: "r", kind: "date-range", default: "2026-01-01/2026-01-31" })).toEqual({ name: "r", label: "r", kind: "date-range", default: "2026-01-01/2026-01-31" });
    expect(cleanInput({ name: "t", kind: "toggle", default: "true", onText: "on", offText: "" })).toEqual({ name: "t", label: "t", kind: "toggle", default: "true", onText: "on" });
    expect(cleanInput({ name: "t", kind: "toggle", default: "maybe" })).toEqual({ name: "t", label: "t", kind: "toggle" });
    expect(cleanInput({ name: "s", kind: "select-from-call", source: { callId: "c1", listPath: "$.items", labelPath: "name", valuePath: "id", extra: 1 } })).toEqual({
      name: "s",
      label: "s",
      kind: "select-from-call",
      source: { callId: "c1", listPath: "$.items", labelPath: "name", valuePath: "id" },
    });
    expect(cleanInput({ name: "s", kind: "select-from-call" })).toEqual({ name: "s", label: "s", kind: "select-from-call", source: { callId: "", listPath: "", labelPath: "", valuePath: "" } });
  });

  it("round-trips every kind through the tool cleaner", () => {
    const inputs: ToolInput[] = [
      { name: "a", label: "A", kind: "text", default: "x" },
      { name: "b", label: "B", kind: "dropdown", options: ["1"] },
      days,
      { name: "d", label: "D", kind: "date" },
      range,
      dryRun,
      { name: "s", label: "S", kind: "select-from-call", source: { callId: "c", listPath: "", labelPath: "n", valuePath: "" } },
    ];
    const [tool] = cleanTools([{ id: "t", name: "T", inputs, derived: [{ name: "from", expr: "daysAgo(days)" }, { name: 3 }, "x"] }]);
    expect(tool.inputs).toEqual(inputs);
    expect(tool.derived).toEqual([{ name: "from", expr: "daysAgo(days)" }]);
    expect(cleanTools([{ id: "t", name: "T" }])[0].derived).toBeUndefined();
  });

  it("caps the derived values", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ name: `v${i}`, expr: "1" }));
    expect(cleanDerived(many)).toHaveLength(20);
    expect(cleanDerived("nope")).toEqual([]);
  });

  it("makes a new input of each kind that is valid on its own", () => {
    for (const kind of ["text", "dropdown", "number", "date", "date-range", "toggle", "select-from-call"] as const) {
      const made = newToolInput("x", kind);
      expect(made.kind).toBe(kind);
      expect(cleanInput(made)).toEqual(made);
      expect(validateInput(made, defaultValue(made))).toBeNull();
    }
    expect(newToolInput("x").kind).toBe("text");
  });
});

describe("defaults and resolved values", () => {
  it("an empty value takes the default; a switch with none is off", () => {
    expect(defaultValue(days)).toBe("7");
    expect(defaultValue(range)).toBe("");
    expect(defaultValue(dryRun)).toBe("false");
    expect(defaultValue({ ...dryRun, default: "true" })).toBe("true");
    const tool = toolOf([days, range, dryRun, { name: "t", label: "t", kind: "text" }]);
    expect(resolveInputs(tool, {})).toEqual({ days: "7", dates: "", dry: "false", t: "" });
    expect(resolveInputs(tool, { days: "30", dry: "true", dates: "2026-01-01/2026-01-31" })).toEqual({ days: "30", dates: "2026-01-01/2026-01-31", dry: "true", t: "" });
    expect(resolveInputs(tool, { days: "" })).toMatchObject({ days: "7" });
  });
});

describe("validateInput", () => {
  it("text and dropdown accept anything, as before", () => {
    expect(validateInput({ name: "t", label: "T", kind: "text" }, "anything at all")).toBeNull();
    expect(validateInput({ name: "d", label: "D", kind: "dropdown", options: ["a"] }, "not an option")).toBeNull();
  });

  it("a number must be a finite number within its bounds; empty asks for nothing", () => {
    expect(validateInput(days, "")).toBeNull();
    expect(validateInput(days, "30")).toBeNull();
    expect(validateInput(days, " 2.5 ")).toBeNull();
    expect(validateInput(days, "1e1")).toBeNull();
    expect(validateInput(days, "abc")).toBe("Days back needs a number.");
    expect(validateInput(days, "12abc")).toBe("Days back needs a number.");
    expect(validateInput(days, "Infinity")).toBe("Days back needs a number.");
    expect(validateInput(days, "0x10")).toBe("Days back needs a number.");
    expect(validateInput(days, "0")).toBe("Days back must be 1 or more.");
    expect(validateInput(days, "91")).toBe("Days back must be 90 or less.");
    expect(validateInput({ name: "n", label: "", kind: "number" }, "-5")).toBeNull();
    expect(validateInput({ name: "n", label: "", kind: "number" }, "x")).toBe("n needs a number.");
  });

  it("a date must be a real day", () => {
    const date: ToolInput = { name: "d", label: "Start", kind: "date" };
    expect(validateInput(date, "")).toBeNull();
    expect(validateInput(date, "2026-12-15")).toBeNull();
    expect(validateInput(date, "2026-02-30")).toBe("Start needs a date like 2026-12-15.");
    expect(validateInput(date, "15/12/2026")).toBe("Start needs a date like 2026-12-15.");
  });

  it("a range needs both ends, real days, and the first not after the second", () => {
    expect(validateInput(range, "")).toBeNull();
    expect(validateInput(range, "2026-01-01/2026-01-31")).toBeNull();
    expect(validateInput(range, "2026-01-05/2026-01-05")).toBeNull();
    expect(validateInput(range, "2026-01-01/")).toBe("Dates needs both dates, from and to.");
    expect(validateInput(range, "/2026-01-01")).toBe("Dates needs both dates, from and to.");
    expect(validateInput(range, "2026-01-01")).toBe("Dates needs both dates, from and to.");
    expect(validateInput(range, "2026-01-01/2026-02-30")).toBe("Dates needs dates like 2026-12-15.");
    expect(validateInput(range, "2026-02-01/2026-01-01")).toBe("Dates: the first date must not be after the second.");
  });

  it("a switch is true or false", () => {
    expect(validateInput(dryRun, "true")).toBeNull();
    expect(validateInput(dryRun, "false")).toBeNull();
    expect(validateInput(dryRun, "yes")).toBe("Dry run must be on or off.");
  });
});

describe("what a request gets", () => {
  it("passes text, numbers and dates as they are, a switch as its text, and a range as two values", () => {
    const tool = toolOf([{ name: "q", label: "Q", kind: "text" }, days, range, dryRun, { name: "when", label: "When", kind: "date", default: "2026-05-05" }]);
    expect(mappingValues(tool, { q: "hello", dates: "2026-01-01/2026-01-31", dry: "true" }, TODAY)).toEqual({
      q: "hello",
      days: "7",
      "dates.from": "2026-01-01",
      "dates.to": "2026-01-31",
      dry: "yes",
      when: "2026-05-05",
    });
    expect(mappingValues(tool, { dry: "false" }, TODAY).dry).toBe("no");
    expect(mappingValues(toolOf([{ name: "x", label: "x", kind: "toggle" }]), {}, TODAY).x).toBe("false");
    expect(mappingValues(toolOf([{ name: "x", label: "x", kind: "toggle", default: "true" }]), {}, TODAY).x).toBe("true");
  });

  it("leaves the name of a range itself out: it holds two values", () => {
    expect(mappingValues(toolOf([range]), {}, TODAY)).not.toHaveProperty("dates");
  });

  it("leaves an input filled from a call to the engine", () => {
    const pick: ToolInput = { name: "acct", label: "Account", kind: "select-from-call", source: { callId: "c", listPath: "", labelPath: "", valuePath: "" } };
    expect(mappingValues(toolOf([pick]), { acct: "A1" }, TODAY)).toEqual({});
  });

  it("lists the names a mapping may use", () => {
    const tool = toolOf([days, range], [{ name: "since", expr: "daysAgo(days)" }]);
    expect(inputRefs(tool)).toEqual([
      { ref: "days", label: "Days back" },
      { ref: "dates.from", label: "Dates (from)" },
      { ref: "dates.to", label: "Dates (to)" },
      { ref: "since", label: "since (worked out)" },
    ]);
    expect(isInputRef(tool, "dates.from")).toBe(true);
    expect(isInputRef(tool, "dates")).toBe(false);
    expect(isInputRef(tool, "since")).toBe(true);
    expect(inputOfRef(tool, "dates.to")).toBe(range);
    expect(inputOfRef(tool, "days")).toBe(days);
    expect(inputOfRef(tool, "since")).toBeNull();
  });
});

describe("derived values", () => {
  it("are worked out in order, each able to read the inputs and the ones before", () => {
    const tool = toolOf([days, range], [
      { name: "since", expr: "daysAgo(days)" },
      { name: "sinceText", expr: 'format(since, "d MMM yyyy")' },
      { name: "monthStart", expr: "startOfMonth(dates.to)" },
    ]);
    const r = evaluateDerived(tool, resolveInputs(tool, { dates: "2026-01-01/2026-03-17" }), TODAY);
    expect(r.errors).toEqual([]);
    expect(r.values).toEqual({ since: "2026-12-08", sinceText: "8 Dec 2026", monthStart: "2026-03-01" });
    expect(mappingValues(tool, { days: "30", dates: "2026-01-01/2026-03-17" }, TODAY)).toMatchObject({ days: "30", since: "2026-11-15", monthStart: "2026-03-01" });
  });

  it("say which variable failed and why", () => {
    const tool = toolOf([days], [
      { name: "ok", expr: "today()" },
      { name: "bad", expr: "daysAgo(nope)" },
      { name: "worse", expr: "daysAgo(" },
      { name: "later", expr: "ok" },
    ]);
    const r = evaluateDerived(tool, resolveInputs(tool, {}), TODAY);
    expect(r.values).toEqual({ ok: TODAY, later: TODAY });
    expect(r.errors.map((e) => e.name)).toEqual(["bad", "worse"]);
    expect(r.errors[0].message).toBe("Derived value bad: nope is not an input or an earlier derived value.");
    expect(r.errors[1].message).toMatch(/^Derived value worse: /);
  });

  it("cannot read a later value, an unknown function, or an input filled from a request", () => {
    const pick: ToolInput = { name: "acct", label: "Account", kind: "select-from-call", source: { callId: "c", listPath: "", labelPath: "", valuePath: "" } };
    const tool = toolOf([pick], [
      { name: "early", expr: "late" },
      { name: "late", expr: "today()" },
      { name: "fromPick", expr: "acct" },
      { name: "bad name", expr: "today()" },
      { name: "evil", expr: "eval(1)" },
    ]);
    expect(derivedError(tool, 0)).toBe("Derived value early: late is not an input or an earlier derived value.");
    expect(derivedError(tool, 1)).toBeNull();
    expect(derivedError(tool, 2)).toBe("Derived value fromPick: acct is filled from a request, so a derived value cannot use it.");
    expect(derivedError(tool, 3)).toMatch(/needs a name made of letters/);
    expect(derivedError(tool, 4)).toMatch(/"eval" is not a function/);
  });

  it("need a name no input or other derived value has", () => {
    const tool = toolOf([days, range], [
      { name: "days", expr: "1" },
      { name: "a", expr: "1" },
      { name: "a", expr: "2" },
    ]);
    expect(derivedError(tool, 0)).toBe("Derived value days: another input or derived value has this name.");
    expect(derivedError(tool, 1)).toBeNull();
    expect(derivedError(tool, 2)).toBe("Derived value a: another input or derived value has this name.");
    expect(derivedError(toolOf([range], [{ name: "dates.from", expr: "1" }]), 0)).toMatch(/needs a name made of letters/);
  });

  it("use today as given, so a test can fix the day", () => {
    const tool = toolOf([], [{ name: "t", expr: "today()" }]);
    expect(evaluateDerived(tool, {}, "2030-01-02").values.t).toBe("2030-01-02");
    expect(evaluateDerived(tool, {}).values.t).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("inputProblems", () => {
  it("is empty when every value is good, defaults included", () => {
    expect(inputProblems(toolOf([days, range, dryRun]), {}, TODAY)).toEqual([]);
    expect(inputProblems(toolOf([]), {}, TODAY)).toEqual([]);
  });

  it("names each invalid value, and blocks (error level)", () => {
    const p = inputProblems(toolOf([days, range, dryRun]), { days: "x", dates: "2026-02-01/2026-01-01", dry: "maybe" }, TODAY);
    expect(p.map((x) => x.message)).toEqual(["Days back needs a number.", "Dates: the first date must not be after the second.", "Dry run must be on or off."]);
    expect(p.every((x) => x.level === "error" && x.code === "invalid-input")).toBe(true);
  });

  it("checks a default the same way, since an empty field uses it", () => {
    expect(inputProblems(toolOf([{ ...days, default: "abc" }]), {}, TODAY)[0].message).toBe("Days back needs a number.");
  });

  it("reports a derived value that cannot be worked out, but only once the inputs are good", () => {
    const tool = toolOf([{ name: "n", label: "N", kind: "number" }], [{ name: "since", expr: "daysAgo(n)" }]);
    const empty = inputProblems(tool, {}, TODAY);
    expect(empty).toHaveLength(1);
    expect(empty[0]).toMatchObject({ level: "error", code: "bad-derived" });
    expect(empty[0].message).toMatch(/^Derived value since: /);
    expect(inputProblems(tool, { n: "3" }, TODAY)).toEqual([]);
    expect(inputProblems(tool, { n: "x" }, TODAY).map((p) => p.code)).toEqual(["invalid-input"]);
  });

  it("does not repeat a mistake in a derived value's own expression: that is the tool's problem, not the typed values'", () => {
    const tool = toolOf([], [{ name: "bad", expr: "daysAgo(" }]);
    expect(inputProblems(tool, {}, TODAY).map((p) => p.code)).toEqual(["bad-derived"]);
  });
});

describe("choices read from a call", () => {
  const source = { callId: "c", listPath: "$.accounts", labelPath: "name", valuePath: "id" };
  const body = { accounts: [{ id: "A1", name: "Alpha" }, { id: "B2", name: "Beta" }, { id: "A1", name: "Alpha again" }, { name: "no id" }, { id: 7, name: "Seven" }] };

  it("reads a label and a value from each item, once for each value", () => {
    expect(readChoices(source, body)).toEqual([
      { value: "A1", label: "Alpha" },
      { value: "B2", label: "Beta" },
      { value: "7", label: "Seven" },
    ]);
  });

  it("uses the whole response as the list for an empty or $ path, and the label as the value when no value path is set", () => {
    expect(readChoices({ ...source, listPath: "", valuePath: "" }, [{ name: "x" }, { name: "y" }])).toEqual([{ value: "x", label: "x" }, { value: "y", label: "y" }]);
    expect(readChoices({ ...source, listPath: "$", labelPath: "", valuePath: "" }, ["a", "b"])).toEqual([{ value: "a", label: "a" }, { value: "b", label: "b" }]);
    expect(readChoices({ ...source, labelPath: "" }, { accounts: [{ id: "A1" }] })[0].value).toBe("A1");
  });

  it("is empty when the list is not there or the path cannot be read", () => {
    expect(readChoices(source, {})).toEqual([]);
    expect(readChoices(source, undefined)).toEqual([]);
    expect(readChoices({ ...source, listPath: "$.accounts[" }, body)).toEqual([]);
    expect(readChoices({ ...source, listPath: "$.accounts.0" }, { accounts: { "0": 1 } })).toEqual([]);
    // A label that cannot be read is shown as the value.
    expect(readChoices({ ...source, labelPath: "[bad" }, body)[0]).toEqual({ value: "A1", label: "A1" });
  });

  it("keeps the value picked while it is offered, else falls to the first", () => {
    const choices = readChoices(source, body);
    expect(chosenValue(choices, "B2")).toBe("B2");
    expect(chosenValue(choices, "")).toBe("A1");
    expect(chosenValue(choices, "gone")).toBe("A1");
    expect(chosenValue([], "B2")).toBe("");
  });
});
