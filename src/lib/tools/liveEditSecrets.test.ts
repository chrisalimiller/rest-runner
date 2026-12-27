import { describe, expect, it } from "vitest";
import { maskSecrets, nameMasker } from "../secrets";
import { addAnswerField, type AnswerRow, visibleAnswerRows } from "./liveEdit";
import type { CallResult, Tool } from "./types";

const token = "synthetic-echo-44771";
const mask = (s: string) => maskSecrets(s, [token]);
const answer = { name: "Item", [token]: "sensitive", box: { id: 1, [token]: 2 }, rows: [{ id: 1, [token]: 3 }] };

const rows = (value: unknown, filter = "", expanded: string[] = [], limit?: number) =>
  visibleAnswerRows(value, new Set(), new Set(expanded), new Map(), filter, mask, limit);
const fieldRows = (value: unknown, filter = "") => rows(value, filter).items.filter((r): r is AnswerRow => r.kind !== "more");

const tool: Tool = { id: "t", name: "Items", description: "", inputs: [], calls: [{ id: "c", name: "Read", requestId: "r", mappings: {}, write: false }], blocks: [], settings: {} as Tool["settings"] };
const results: Record<string, CallResult> = {
  c: { callId: "c", name: "Read", state: "done", status: 200, response: { status: 200, statusText: "OK", headers: [], body: JSON.stringify(answer), durationMs: 1, sizeBytes: 1 } as CallResult["response"] },
};
const add = (path: string, kind: "primitive" | "object" | "array") => addAnswerField(tool, { callId: "c", path, kind }, { results, mask });

describe("a known secret as a name", () => {
  it("is masked and not addable in the list, and not found by typing it", () => {
    for (const filter of ["", "sensitive", "••"]) expect(JSON.stringify(rows(answer, filter, ["$.box"]))).not.toContain(token);
    expect(fieldRows(answer).filter((r) => r.secret).map((r) => r.pickable)).toEqual([false]);
    expect(fieldRows(answer, "sensitive").map((r) => r.pickable)).toEqual([false]);
    expect(fieldRows(answer, token)).toEqual([]);
    expect(fieldRows(answer, "echo-447")).toEqual([]);
  });

  it("is left out of an object or a table added whole, and says so", () => {
    for (const made of [add("$.box", "object"), add("$.rows", "array")]) {
      expect(made.blockId).not.toBe("");
      expect(made.note).toBe("Names that hold a secret were left out.");
      expect(JSON.stringify(made.tool)).not.toContain(token);
    }
    expect(add(`$.${token}`, "primitive").tool).toBe(tool);
  });
});

describe("short secrets", () => {
  const secrets = ["test", "name", "1234", token];
  const maskName = nameMasker(secrets);
  const value = { testId: 1, latest: 2, customer: { firstName: "A", contests: 1, test: "x" }, "1234": 5, list: [{ surname: "B" }] };
  const seen = (filter: string) =>
    visibleAnswerRows(value, new Set(), new Set(["$.customer"]), new Map(), filter, (s) => maskSecrets(s, secrets), 100, maskName).items.flatMap((r) => (r.kind !== "more" && r.secret ? [r.key] : []));

  it("refuse only a name that is one, in the list and in the filter", () => {
    expect(seen("")).toEqual(["••••••", "••••••"]);
    expect(seen("customer")).toEqual(["customer.••••••"]);
    expect(seen("contests")).toEqual([]);
    expect(seen("1234")).toEqual([]);
  });

  it("find a short one in a path, and a long one also as a part or over two names", () => {
    expect(["$.latest", "$.items[1234].testId", "$.a.name", '$["test"].id'].map((p) => maskName(p) !== p)).toEqual([false, false, true, true]);
    expect(maskName(`x-${token}`)).toBe("x-••••••");
    expect(nameMasker(["config.region"])("$.config.region")).toBe("$.••••••");
  });

  it("leave an ordinary object whole", () => {
    const plain: Record<string, CallResult> = { c: { ...results.c, response: { ...results.c.response!, body: JSON.stringify(value) } } };
    const made = addAnswerField(tool, { callId: "c", path: "$.customer", kind: "object" }, { results: plain, mask: maskName });
    expect(made.tool.blocks[0].fields.map((f) => f.path)).toEqual(["$.customer.firstName", "$.customer.contests"]);
  });
});

describe("filtering the whole answer", () => {
  let deep: unknown = { deepMarker: "Deep result" };
  for (let i = 15; i > 0; i--) deep = { [`depth${i}`]: deep };
  const value = { items: Array.from({ length: 2000 }, (_, i) => ({ id: i, content: "x".repeat(475) })), deep, long: `${"y".repeat(300)} tail-word` };

  it("reaches deep fields, late items and the ends of long values", () => {
    expect(fieldRows(value, "deepMarker")).toHaveLength(1);
    expect(fieldRows(value, "items[1999].id")).toHaveLength(1);
    expect(fieldRows(value, "tail-word")).toHaveLength(1);
  });

  it("says it stopped at the match limit and shows more on request", () => {
    expect(rows(value, "content")).toMatchObject({ truncatedFilter: true, items: { length: 100 } });
    expect(rows(value, "content", [], 200).items).toHaveLength(200);
  });
});
