import { describe, expect, it } from "vitest";
import { base64ToBytes, bytesToBase64, bytesUnlessText, fromNative, lossyText, textOnly, type NativeResponse } from "./responseBody";
import type { Base64 } from "./types";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff]);

function wire(body: string, bodyEncoding: NativeResponse["bodyEncoding"]): NativeResponse {
  return { status: 200, statusText: "OK", headers: [["content-type", "image/png"]], body, bodyEncoding, sizeBytes: 10, durationMs: 4 };
}

describe("response bodies from the desktop app", () => {
  it("passes a UTF-8 body on as it came, with no bytes and no marker", () => {
    const res = fromNative(wire('{"a":"héllo"}', "utf8"));
    expect(res).toEqual({ status: 200, statusText: "OK", headers: [["content-type", "image/png"]], body: '{"a":"héllo"}', sizeBytes: 10, durationMs: 4 });
  });

  it("keeps a base64 body's bytes exactly, and gives it the text the app showed before", () => {
    const res = fromNative(wire("iVBORw0KGgoA/w==", "base64"));
    expect([...base64ToBytes(res.bodyBase64!)]).toEqual([...PNG]);
    expect(res.body).toBe("�PNG\r\n\u001a\n\u0000�");
    expect(res).not.toHaveProperty("bodyEncoding");
  });

  // The same cases as lossy_text_the_web_view_must_match in src-tauri/src/http.rs: what from_utf8_lossy gave before.
  it.each([
    [[0x63, 0x61, 0x66, 0xe9], "caf�"],
    [[0xf0, 0x9f, 0x98], "�"],
    [[0x61, 0xc0, 0xaf, 0x62], "a��b"],
    [[0xed, 0xa0, 0x80, 0x78], "���x"],
    [[0xef, 0xbb, 0xbf, 0x68, 0x69, 0xff], "﻿hi�"],
  ])("decodes %j the way Rust's from_utf8_lossy did", (bytes, text) => {
    expect(lossyText(new Uint8Array(bytes))).toBe(text);
  });

  it("round-trips bytes through base64, long ones too", () => {
    const big = new Uint8Array(100_000).map((_, i) => (i * 7) % 256);
    expect(base64ToBytes(bytesToBase64(big))).toEqual(big);
    expect(bytesToBase64(PNG)).toBe("iVBORw0KGgoA/w==");
  });

  it("gives the browser fallback bytes only when they are not text", () => {
    expect(bytesUnlessText(new TextEncoder().encode("a,b\n1,2"))).toEqual({});
    expect(bytesUnlessText(PNG)).toEqual({ bodyBase64: "iVBORw0KGgoA/w==" });
  });
});

describe("textOnly", () => {
  const text = { status: 200, statusText: "OK", headers: [], body: "abcdef", sizeBytes: 6, durationMs: 1 } as const;

  it("returns a short text response as it is", () => {
    const res = { ...text, headers: [] };
    expect(textOnly(res, 10)).toBe(res);
  });

  it("cuts a long body and drops the bytes", () => {
    expect(textOnly({ ...text, headers: [] }, 3)).toEqual({ ...text, headers: [], body: "abc" });
    const image = { ...text, headers: [], bodyBase64: "iVBORw0KGgoA/w==" as Base64 };
    expect(textOnly(image, 100)).toEqual({ ...text, headers: [] });
    expect(image.bodyBase64).toBe("iVBORw0KGgoA/w==");
  });
});
