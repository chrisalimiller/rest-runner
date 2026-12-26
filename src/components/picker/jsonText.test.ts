import { describe, expect, it } from "vitest";
import { compileCaptureRules, evaluateCaptures } from "../../lib/capture";
import { layoutJson, pickLine, type Layout } from "./jsonText";

const laid = (body: string) => {
  const layout = layoutJson({ body });
  if (!layout.ok) throw new Error(layout.reason);
  return layout;
};
const picks = (layout: Extract<Layout, { ok: true }>) => layout.lines.map((l) => pickLine(layout, l)).flatMap((p) => (p.ok ? [p.value] : []));
const text = (layout: Extract<Layout, { ok: true }>) => layout.lines.map((l) => l.pre + l.val + l.post).join("\n");
/** What a column reads by the path. */
const read = (body: string, path: string) => evaluateCaptures(compileCaptureRules([{ id: "r", label: "x", path }]), { body })[0];

describe("layoutJson", () => {
  it("indents as JSON.stringify does", () => {
    const value = { a: 1, b: [true, null, "", {}, []], "c d": { e: "x, {y}: [z]" } };
    expect(text(laid(JSON.stringify(value)))).toBe(JSON.stringify(value, null, 2));
  });

  it("keeps numbers, escapes and repeated names as they were sent", () => {
    const body = '{"n":12345678901234567890,"f":1.50,"u":"\\u0041\\"","k":1,"k":2}';
    expect(text(laid(body))).toBe('{\n  "n": 12345678901234567890,\n  "f": 1.50,\n  "u": "\\u0041\\"",\n  "k": 1,\n  "k": 2\n}');
  });

  it("reads deep and large answers without recursion", () => {
    expect(laid(`${"[".repeat(5000)}1${"]".repeat(5000)}`).lines).toHaveLength(10001);
    expect(laid(JSON.stringify({ long: "a\\".repeat(500_000) })).lines).toHaveLength(3);
  });

  it("says why an answer has nothing to pick", () => {
    const reason = (answer: Parameters<typeof layoutJson>[0]) => {
      const out = layoutJson(answer);
      return out.ok ? "" : out.reason;
    };
    expect(reason({ body: "<html>" })).toContain("not JSON");
    expect(reason({ body: '{"a":"b', sizeBytes: 900 })).toContain("cut short");
    expect(reason({ body: " " })).toContain("empty");
    expect(reason({ body: "x", bodyBase64: "eA==" })).toContain("not text");
    expect(reason({ body: "{}", sizeBytes: 9 * 1024 * 1024 })).toContain("too large");
  });
});

describe("pickLine", () => {
  it("offers exactly what a column reads by the path", () => {
    const body = JSON.stringify({ args: { name: "London" }, "first name": "Ada", "it's": 0, items: [{ id: null, tags: ["", false] }, { id: -2.5e3 }], length: 7, "": 1, "__proto__x": "p" });
    const found = picks(laid(body));
    expect(found).toHaveLength(10);
    for (const pick of found) expect(read(body, pick.path)).toEqual({ status: "ok", value: pick.sample });
  });

  it("names the exact place in a list", () => {
    const names = picks(laid('{"items":[{"id":1},{"id":2},{"id":3}],"tags":["a","b"]}')).map((p) => [p.path, p.suggestedName]);
    expect(names).toEqual([
      ["$.items[0].id", "Id, first item"],
      ["$.items[1].id", "Id, item 2"],
      ["$.items[2].id", "Id, item 3"],
      ["$.tags[0]", "Tags, first item"],
      ["$.tags[1]", "Tags, item 2"],
    ]);
    expect(picks(laid("[5,[6]]")).map((p) => p.suggestedName)).toEqual(["First item", "Item 2, first item"]);
  });

  it("names a value whose own name is blank by its path", () => {
    expect(picks(laid('{"":1," ":2,"a":{"":3}}')).map((p) => p.suggestedName)).toEqual(['[""]', '[" "]', '.a[""]']);
  });

  it("refuses what a path cannot read back", () => {
    const body = '{"big":9007199254740993,"long":0.12345678901234567890,"ok":9007199254740991,"a]b":1,"o":{"x":1},"l":[],"o":{"y":2},"e":1e400}';
    expect(picks(laid(body)).map((p) => p.path)).toEqual(["$.ok", "$.o.y"]);
    expect(picks(laid('"just text"'))).toEqual([]);
    expect(picks(laid(JSON.stringify({ ["k".repeat(600)]: 1 })))).toEqual([]);
  });

  it("accepts numbers written another way", () => {
    expect(picks(laid("[1.0, 100, 1e2, -0, 0.10]")).map((p) => p.sample)).toEqual([1, 100, 100, -0, 0.1]);
  });
});
