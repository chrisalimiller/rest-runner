import { describe, expect, it, vi } from "vitest";
import {
  readJson,
  alignCells,
  captureCsvCells,
  captureCsvHeaders,
  checkCapturePath,
  cleanCaptureRules,
  compileCaptureRules,
  displayLabels,
  evaluateCaptures,
  MAX_CAPTURE_PARSE_CHARS,
  MAX_CAPTURE_RULES,
  MAX_CAPTURE_VALUE_CHARS,
  type CaptureRule,
} from "./capture";
import { maskSecrets, redactReport } from "./secrets";

const rule = (id: string, path: string, label = id): CaptureRule => ({ id, label, path });
const run = (rules: CaptureRule[], body: string, secrets: string[] = []) => evaluateCaptures(compileCaptureRules(rules), { body }, secrets);

describe("evaluateCaptures", () => {
  it("keeps zero, false, empty string and null apart from a missing field", () => {
    const cells = run([rule("a", "$.a"), rule("b", "$.b"), rule("c", "$.c"), rule("d", "$.d"), rule("e", "$.e")], '{"a":0,"b":false,"c":"","d":null}');
    expect(cells).toEqual([{ status: "ok", value: 0 }, { status: "ok", value: false }, { status: "ok", value: "" }, { status: "ok", value: null }, { status: "missing" }]);
  });

  it("separates JSON null, the string null and an empty string in CSV", () => {
    const columns = compileCaptureRules([rule("n", "$.n"), rule("s", "$.s"), rule("e", "$.e"), rule("x", "$.x")]).map((c) => c.column);
    const cells = run([rule("n", "$.n"), rule("s", "$.s"), rule("e", "$.e"), rule("x", "$.x")], '{"n":null,"s":"null","e":""}');
    expect(captureCsvCells(columns, cells)).toEqual(["", "null", "null", "ok", "", "ok", "", "missing"]);
    expect(captureCsvHeaders(columns)).toEqual(["n", "n status", "s", "s status", "e", "e status", "x", "x status"]);
  });

  it("never saves an overflowing JSON number as null", () => {
    const cells = run([rule("a", "$.a"), rule("b", "$.b")], '{"a":1e999,"b":null}');
    expect(JSON.parse(JSON.stringify(cells))).toEqual([{ status: "not-scalar" }, { status: "ok", value: null }]);
  });

  it("masks a numeric secret after JSON number rounding", () => {
    const secret = "98765432109876543210";
    expect(run([rule("a", "$.a")], `{"a":${secret}}`, [secret])).toEqual([
      { status: "ok", value: "••••••", redacted: true },
    ]);
  });

  it("reads arrays, quoted names and nested paths, and flags objects and lists", () => {
    const cells = run([rule("a", "$.data.items[1].id"), rule("b", '$["a b"]'), rule("c", "$.data"), rule("d", "$.data.items")], '{"a b":7,"data":{"items":[{"id":1},{"id":2}]}}');
    expect(cells.map((c) => c.status)).toEqual(["ok", "ok", "not-scalar", "not-scalar"]);
    expect(cells[0]).toEqual({ status: "ok", value: 2 });
  });

  it("reports no response, bad JSON, binary, empty and bad paths without throwing", () => {
    const compiled = compileCaptureRules([rule("a", "$.a"), rule("b", "$.items[*].a")]);
    expect(evaluateCaptures(compiled, null).map((c) => c.status)).toEqual(["no-response", "no-response"]);
    expect(evaluateCaptures(compiled, { body: "not json" }).map((c) => c.status)).toEqual(["invalid-json", "bad-path"]);
    expect(evaluateCaptures(compiled, { body: "" }).map((c) => c.status)).toEqual(["invalid-json", "bad-path"]);
    expect(evaluateCaptures(compiled, { body: '{"a":1}', bodyBase64: "e30=" }).map((c) => c.status)).toEqual(["invalid-json", "bad-path"]);
  });

  it("does not parse a response above the bound", () => {
    const spy = vi.spyOn(JSON, "parse");
    const cells = evaluateCaptures(compileCaptureRules([rule("a", "$.a")]), { body: "x".repeat(MAX_CAPTURE_PARSE_CHARS + 1) });
    expect(cells).toEqual([{ status: "too-large" }]);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    expect(evaluateCaptures(compileCaptureRules([rule("a", "$.a")]), { body: "{}", sizeBytes: MAX_CAPTURE_PARSE_CHARS + 1 })).toEqual([{ status: "too-large" }]);
  });

  it("cuts long text to the bound and records the original length", () => {
    const [cell] = run([rule("a", "$.a")], JSON.stringify({ a: "y".repeat(5000) }));
    expect(cell).toMatchObject({ status: "ok", cut: 5000 });
    expect((cell as { value: string }).value).toHaveLength(MAX_CAPTURE_VALUE_CHARS);
  });

  it("masks a secret before cutting, so the cut never keeps part of it", () => {
    const secret = "S3CRET-VALUE";
    const body = JSON.stringify({ a: `${"z".repeat(MAX_CAPTURE_VALUE_CHARS - 3)}${secret}` });
    const [cell] = run([rule("a", "$.a")], body, [secret]);
    const value = (cell as { value: string }).value;
    expect(value).not.toContain("S3CR");
    expect(value).toContain("•••");
    expect(cell).toMatchObject({ redacted: true });
  });

  it("masks a number or boolean that matches a secret, as text", () => {
    const cells = run([rule("n", "$.n"), rule("b", "$.b"), rule("m", "$.m")], '{"n":424242,"b":true,"m":7}', ["424242", "true"]);
    expect(cells[0]).toEqual({ status: "ok", value: "••••••", redacted: true });
    expect(cells[1]).toEqual({ status: "ok", value: "••••••", redacted: true });
    expect(cells[2]).toEqual({ status: "ok", value: 7 });
  });

  it("keeps the status discriminant intact when a secret equals a status word", () => {
    const cells = run([rule("a", "$.nope")], "{}", ["missing"]);
    const saved = redactReport({ capture: { cells } }, ["missing"]);
    expect(saved.capture.cells).toEqual([{ status: "missing" }]);
  });
});

describe("paths and rules", () => {
  it("validates paths", () => {
    expect(checkCapturePath("$.a.b[0]")).toBeNull();
    expect(checkCapturePath('$["a b"]')).toBeNull();
    for (const bad of ["", "$", "@Header", "$.a[*]", "$.a[", "$.a[]", '$["a]', "$['a\"]", "x".repeat(501)]) expect(checkCapturePath(bad), bad).not.toBeNull();
  });

  it("cleans rules without throwing and caps their number", () => {
    const many = Array.from({ length: MAX_CAPTURE_RULES + 5 }, (_, i) => rule(`r${i}`, "$.a"));
    expect(cleanCaptureRules(many)).toHaveLength(MAX_CAPTURE_RULES);
    expect(cleanCaptureRules("nope")).toEqual([]);
    expect(cleanCaptureRules([null, 3, { id: "", label: "x", path: "$.a" }, { id: "a", label: 1, path: "$.a" }, rule("ok", "$.a"), rule("ok", "$.b")])).toEqual([rule("ok", "$.a")]);
    expect(cleanCaptureRules([rule("a", "$.a")], { sourceRequired: true })).toEqual([]);
  });

  it("leaves a rule with no name out of the columns", () => {
    expect(compileCaptureRules([rule("a", "$.a", "  "), rule("b", "$.a", "B")]).map((c) => c.column.label)).toEqual(["B"]);
  });

  it("suffixes repeated names and pads damaged cells", () => {
    const columns = compileCaptureRules([rule("a", "$.a", "Same"), rule("b", "$.b", "Same")]).map((c) => c.column);
    expect(displayLabels(columns)).toEqual(["Same", "Same (2)"]);
    expect(alignCells(columns, [{ status: "ok", value: 1 }, { status: "weird" }])).toEqual([{ status: "ok", value: 1 }, { status: "missing" }]);
    expect(alignCells(columns, undefined)).toEqual([{ status: "missing" }, { status: "missing" }]);
  });
});

describe("an answer that was saved with a secret number masked", () => {
  const body = JSON.stringify({ pin: 99118822, list: [99118822, 7], text: "a, ••••••, b \" ", long: 1991188225 });
  it("is still JSON, with a mask where the number was", () => {
    const saved = maskSecrets(body, ["99118822"]);
    expect(() => JSON.parse(saved)).toThrow();
    expect(readJson(saved)?.value).toEqual({ pin: "••••••", list: ["••••••", 7], text: 'a, ••••••, b " ', long: "••••••" });
    expect(evaluateCaptures(compileCaptureRules([rule("a", "$.pin"), rule("b", "$.list[1]")]), { body: saved })).toEqual([{ status: "ok", value: "••••••" }, { status: "ok", value: 7 }]);
  });
  it("is not made JSON when it never was", () => {
    expect(readJson("<p>••••••</p>")).toBeNull();
    expect(readJson("{")).toBeNull();
    expect(readJson('{"a":1}')).toEqual({ text: '{"a":1}', value: { a: 1 } });
  });
});
