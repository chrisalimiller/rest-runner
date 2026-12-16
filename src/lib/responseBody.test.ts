import { describe, expect, it } from "vitest";
import { base64ToBytes, bytesToBase64, bytesUnlessText, fromNative, lossyText, sniffImageMime, textOnly, type NativeResponse } from "./responseBody";
import type { Base64 } from "./types";
import cases from "./__fixtures__/bodyEncoding.json";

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

  it("keeps the bytes of a picture that is valid UTF-8, such as a 1x1 GIF", () => {
    const gif = new Uint8Array([...new TextEncoder().encode("GIF89a"), 1, 0, 1, 0, 0, 0, 0, 0x3b]);
    expect(lossyText(gif)).not.toContain("�");
    expect(bytesUnlessText(gif)).toEqual({ bodyBase64: bytesToBase64(gif) });
    expect(bytesUnlessText(gif, "text/plain")).toEqual({ bodyBase64: bytesToBase64(gif) });
    expect(sniffImageMime(gif)).toBe("image/gif");
  });

  it("keeps the bytes of a binary Content-Type, and leaves text types and SVG as text", () => {
    const text = new TextEncoder().encode("%PDF-1.4");
    expect(bytesUnlessText(text, "application/pdf; charset=binary")).toEqual({ bodyBase64: bytesToBase64(text) });
    expect(bytesUnlessText(text, "Audio/Mpeg")).toEqual({ bodyBase64: bytesToBase64(text) });
    for (const type of ["image/svg+xml", "application/atom+xml", "application/json", "text/csv", null]) expect(bytesUnlessText(text, type)).toEqual({});
    expect(bytesUnlessText(new Uint8Array(), "image/png")).toEqual({});
    expect(bytesUnlessText(new Uint8Array([0x63, 0xe9]), "text/csv")).toEqual({ bodyBase64: bytesToBase64(new Uint8Array([0x63, 0xe9])) });
  });

  it("names the image type from the first bytes", () => {
    const head = (...bytes: number[]) => new Uint8Array([...bytes, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(sniffImageMime(PNG)).toBe("image/png");
    expect(sniffImageMime(head(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffImageMime(new TextEncoder().encode("GIF87a....."))).toBe("image/gif");
    expect(sniffImageMime(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(sniffImageMime(new TextEncoder().encode("RIFF\0\0\0\0WAVEfmt "))).toBeUndefined();
    expect(sniffImageMime(new TextEncoder().encode("a,b\n1,2"))).toBeUndefined();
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

describe("body encoding shared with the desktop app", () => {
  it.each(cases)("$name", ({ contentType, hex, encoding }) => {
    const bytes = Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));
    expect("bodyBase64" in bytesUnlessText(bytes, contentType)).toBe(encoding === "base64");
  });
});
