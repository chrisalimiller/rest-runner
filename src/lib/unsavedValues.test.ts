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

  it("masks a longer one anywhere, also beside a short one", () => {
    expect(unsavedHider(["ab", "private-note"])!({ body: '{"a":"ab","b":"my private-note here","c":1234}' })).toEqual({ body: `{"a":"${M}","b":"my ${M} here","c":1234}` });
    expect(unsavedHider(["7", "1234"])!({ body: '{"a":7,"c":1234}' })).toEqual({ body: `{"a":"${M}","c":${M}}` });
  });

  it("takes a long text in its stride", () => {
    const text = JSON.stringify({ long: "x\\\"".repeat(700_000), note: "ab" });
    expect(body("ab", text).endsWith(`"note":"${M}"}`)).toBe(true);
  });
});
