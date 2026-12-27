import { describe, expect, it } from "vitest";
import { newRequest } from "../defaults";
import { recordSends } from "../library/linkTestHelper";
import { sameRequest } from "./requestSame";
import { newSuite, newTestCase } from "./suites";

describe("sameRequest", () => {
  const saved = { ...newRequest(), name: "Get user", url: "https://x.test/u", headers: [{ id: "h", key: "A", value: "1", enabled: true }] } as ReturnType<typeof newRequest>;

  it("ignores the id and key order", () => {
    const copy = JSON.parse(JSON.stringify({ ...saved, id: "other" }));
    const reordered = Object.fromEntries(Object.entries(copy).reverse()) as unknown as typeof saved;
    expect(sameRequest(reordered, saved)).toBe(true);
  });
  it("treats missing scripts and noCertificate as empty", () => {
    const { preScript: _a, postScript: _b, noCertificate: _c, ...old } = saved;
    void _a; void _b; void _c;
    expect(sameRequest({ ...old } as typeof saved, { ...saved, preScript: "", postScript: "", noCertificate: false })).toBe(true);
  });
  it("ignores blank rows, but not a row with only a value or one that is off", () => {
    const row = (key: string, value: string, enabled = true) => ({ id: "n", key, value, enabled });
    const more = (...rows: ReturnType<typeof row>[]) => ({ ...saved, headers: [...saved.headers, ...rows] });
    expect(sameRequest(more(row("", ""), row("", "", false)), saved)).toBe(true);
    expect(sameRequest(more(row("", "half typed")), saved)).toBe(false);
    expect(sameRequest(more(row("B", "", false)), saved)).toBe(false);
  });
  it("ignores empty GraphQL fields, but not a row or a JSON body that uses their names", () => {
    expect(sameRequest({ ...saved, graphqlVariables: "", graphqlOperationName: "", graphqlErrorsFail: true }, saved)).toBe(true);
    expect(sameRequest({ ...saved, graphqlErrorsFail: false }, saved)).toBe(false);
    const row = { id: "n", key: "graphqlVariables", value: "", enabled: true };
    for (const part of ["headers", "params", "formBody"] as const) expect(sameRequest({ ...saved, [part]: [...saved[part], row] }, saved)).toBe(false);
    expect(sameRequest({ ...saved, bodyMode: "json", body: '{"graphqlErrorsFail":true}' }, { ...saved, bodyMode: "json", body: "{}" })).toBe(false);
  });
  it("sends the same and shows scripts the same when only what it ignores differs", async () => {
    const blank = { id: "n", key: "", value: "", enabled: true };
    for (const bodyMode of ["urlencoded", "graphql", "json", "none"] as const) {
      const plain = { ...saved, method: "POST" as const, bodyMode, body: bodyMode === "graphql" ? "{ a }" : "{}", formBody: [{ ...blank, key: "a", value: "1" }] };
      const shown = { ...plain, params: [blank], headers: [...plain.headers, blank], formBody: [...plain.formBody, { ...blank, enabled: false }], graphqlVariables: "", graphqlOperationName: "", graphqlErrorsFail: true };
      expect(sameRequest(shown, plain)).toBe(true);
      const seen = await Promise.all([plain, shown].map(async (r) => {
        const { suites } = { suites: [{ ...newSuite("s"), id: "s", cases: [{ ...newTestCase(), id: "k", name: "k", assertions: [], preScript: "1", request: { ...r, id: "r" } }] }] };
        return (await recordSends({ suites, flows: [], tools: [], find: () => null }, {})).log;
      }));
      expect(seen[1]).toEqual(seen[0]);
      expect(JSON.stringify(seen[0])).toContain("x.test/u");
    }
  });
  it("sees a changed url, header or script", () => {
    expect(sameRequest({ ...saved, id: "c", url: "https://x.test/v" }, saved)).toBe(false);
    expect(sameRequest({ ...saved, id: "c", headers: [] }, saved)).toBe(false);
    expect(sameRequest({ ...saved, id: "c", preScript: "rr.set('a',1)" }, saved)).toBe(false);
  });
});
