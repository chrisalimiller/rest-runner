import { describe, expect, it } from "vitest";
import { SECRET_MASK as M } from "./secrets";
import { unsavedHider } from "./unsavedValues";

const hide = (value: string, data: unknown) => unsavedHider([value])!(data);
const body = (value: string, text: string) => (hide(value, { body: text }) as { body: string }).body;

describe("values of columns that are not saved", () => {
  it("has nothing to do without a value", () => {
    expect(unsavedHider([])).toBeNull();
    expect(unsavedHider(["", undefined])).toBeNull();
  });

  it("masks a short one as a whole JSON value, and leaves names and longer text", () => {
    expect(body("ab", '{ "ab": "ab", "note": "about", "list": ["ab", "cab"], "n": 1 }')).toBe(`{ "ab": "${M}", "note": "about", "list": ["${M}", "cab"], "n": 1 }`);
    expect(body("7", '{"n":7,"m":17,"x":7.0,"s":"7 days","t":-7}')).toBe(`{"n":"${M}","m":17,"x":"${M}","s":"7 days","t":-7}`);
    expect(body("☃", '"\\u2603"')).toBe(`"${M}"`);
    expect(body('a"b', '{"v":"a\\"b"}')).toBe(`{"v":"${M}"}`);
    expect(body("ab", "ab\n")).toBe(M);
    expect(body("ab", "<p>ab is about</p>")).toBe("<p>ab is about</p>");
    expect(body("ab", '{"v": ab')).toBe('{"v": ab');
  });

  it("finds it in JSON and addresses inside JSON, as an echo gives them back", () => {
    expect(body("ab", JSON.stringify({ data: '{"note":"ab"}', url: "http://x.test/ab/abc?note=ab&b=cab#ab", form: "note=ab&c=d" }))).toBe(
      JSON.stringify({ data: `{"note":"${M}"}`, url: `http://x.test/${M}/abc?note=${M}&b=cab#${M}`, form: `note=${M}&c=d` }),
    );
  });

  it.each([
    ["☃☂", "%E2%98%83%E2%98%82"],
    ["☃☂", "%e2%98%83%e2%98%82"],
    ["a b", "a+b"],
    ["a b", "a%20b"],
    ["a b", "a b"],
    ["a/b", "a/b"],
    ["a/b", "a%2Fb"],
    ["x", "x"],
  ])("masks %s in an address as %s", (value, sent) => {
    const data = { request: { method: "GET", url: `https://ab.test/${sent}/${sent}?q=${sent}&r=ordinary`, headers: [["X-Note", value], ["Accept", "text/html"]] } };
    expect(hide(value, data)).toEqual({ request: { method: "GET", url: `https://ab.test/${M}/${M}?q=${M}&r=ordinary`, headers: [["X-Note", M], ["Accept", "text/html"]] } });
  });

  it("keeps the server's name, and masks a value in headers with parts", () => {
    const headers = [["Cookie", "sid=xyz; note=ab; about=1"], ["Authorization", "Bearer ab"], ["Authorization", `Basic ${btoa("jo:ab")}`], ["ab", "abc"], ["Cache-Control", "no-cache, max-age=0"]];
    expect(hide("ab", { url: "http://ab/ab", headers })).toEqual({
      url: `http://ab/${M}`,
      headers: [["Cookie", `sid=xyz; note=${M}; about=1`], ["Authorization", `Bearer ${M}`], ["Authorization", `Basic ${M}`], ["ab", "abc"], ["Cache-Control", "no-cache, max-age=0"]],
    });
  });

  it("masks it in the address of an error and in what a script wrote, not in the app's own words", () => {
    expect(hide("OK", { status: 200, statusText: "OK", error: "error sending request for url (http://x.test/OK?a=OK): OKAY", logs: ["OK", "OK then"], vars: { note: "OK" } })).toEqual({
      status: 200, statusText: "OK", error: `error sending request for url (http://x.test/${M}?a=${M}): OKAY`, logs: [M, "OK then"], vars: { note: M },
    });
  });

  it("masks a longer one anywhere, also beside a short one, keeping JSON valid", () => {
    expect(unsavedHider(["ab", "private-note"])!({ body: '{"a":"ab","b":"my private-note here","c":1234}' })).toEqual({ body: `{"a":"${M}","b":"my ${M} here","c":1234}` });
    expect(unsavedHider(["7", "1234"])!({ body: '{"a":7,"c":1234,"d":12345}' })).toEqual({ body: `{"a":"${M}","c":"${M}","d":"${M}"}` });
    expect(JSON.parse(body("true", '{"ok":true,"text":"true","other":false}'))).toEqual({ ok: M, text: M, other: false });
    expect(JSON.parse(body("0x1", '{"n":1,"s":"0x1"}'))).toEqual({ n: 1, s: M });
  });

  it("masks short values in XML and multipart bodies without damaging ordinary prose", () => {
    expect(body("ab", `<root><val>ab</val><item attr="ab" single='ab'>keep</item><p>ab is about</p></root>`)).toBe(
      `<root><val>${M}</val><item attr="${M}" single='${M}'>keep</item><p>ab is about</p></root>`,
    );
    const mp = '--bound\r\nContent-Disposition: form-data; name="pin"\r\n\r\nab\r\n--bound\r\nContent-Disposition: form-data; name="note"\r\n\r\nab is ordinary\r\n--bound--';
    expect(body("ab", mp)).toBe(`--bound\r\nContent-Disposition: form-data; name="pin"\r\n\r\n${M}\r\n--bound\r\nContent-Disposition: form-data; name="note"\r\n\r\nab is ordinary\r\n--bound--`);
  });

  it("masks Basic auth at any length, Bearer with spaces, and cookies with quotes", () => {
    for (const v of ["1", "ab", "true", "1234", "secret-value-12345678", "☃"]) {
      const basic = "Basic " + btoa(Array.from(new TextEncoder().encode(`user:${v}`), (b) => String.fromCharCode(b)).join(""));
      expect(hide(v, { headers: [["Authorization", basic]] })).toEqual({ headers: [["Authorization", `Basic ${M}`]] });
    }
    expect(hide("a b", { headers: [["Authorization", "Bearer a b"]] })).toEqual({ headers: [["Authorization", `Bearer ${M}`]] });
    expect(hide('a"b', { headers: [["Cookie", 'sid=xyz; note=a"b; other=1']] })).toEqual({ headers: [["Cookie", `sid=xyz; note=${M}; other=1`]] });
  });

  it("leaves capture ruleId and label alone while still masking scriptVars of any name", () => {
    expect(hide("a", { captures: [{ ruleId: "a", label: "a", value: "a", status: "ok" }], scriptVars: { label: "a", status: "a" } })).toEqual({
      captures: [{ ruleId: "a", label: "a", value: M, status: "ok" }],
      scriptVars: { label: M, status: M },
    });
  });

  it("keeps random JSON answers valid JSON after masking", () => {
    let seed = 42;
    const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const pick = <T,>(arr: T[]) => arr[Math.floor(rand() * arr.length)];
    const values = ["1", "a", "200", "true", "1234", 'x"y', "a/b", "a&b", "☃", "secret-long-value-9999"];
    const gen = (depth: number): unknown => {
      if (depth > 3) return pick([1, 200, 1234, 12345, true, false, null, "a", "true", "1234", 'x"y', "ordinary 1 200 true", "http://x.test/a/b?q=1&t=true"]);
      const kind = Math.floor(rand() * 4);
      if (kind === 0) return Array.from({ length: Math.floor(rand() * 4) }, () => gen(depth + 1));
      if (kind === 1) return Object.fromEntries(Array.from({ length: Math.floor(rand() * 4) }, (_, i) => [`k${i}`, gen(depth + 1)]));
      return gen(depth + 1);
    };
    for (let i = 0; i < 200; i++) {
      const root = i % 2 === 0 ? { a: gen(1), b: gen(1) } : [gen(1), gen(1)];
      const raw = JSON.stringify(root);
      const masked = (unsavedHider([pick(values), pick(values)])!({ body: raw }) as { body: string }).body;
      expect(() => JSON.parse(masked)).not.toThrow();
    }
  });

  it("takes a long text in its stride", () => {
    const text = JSON.stringify({ long: "x\\\"".repeat(700_000), note: "ab" });
    expect(body("ab", text).endsWith(`"note":"${M}"}`)).toBe(true);
  });
});
