import type { Base64, ResponseResult } from "./types";

/**
 * Response bodies that are not text. The desktop app sends a body as text when its bytes are UTF-8 and as base64
 * otherwise (`bodyEncoding`, src-tauri/src/http.rs). Here that becomes a ResponseResult whose `body` is the same text
 * as before and whose `bodyBase64` keeps the bytes, so a text response looks exactly as it did and an image survives.
 */

/** What `http_send` returns: HttpResponse in src-tauri/src/http.rs. */
export type NativeResponse = Omit<ResponseResult, "bodyBase64"> & { bodyEncoding: "utf8" | "base64" };

export function bytesToBase64(bytes: Uint8Array): Base64 {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary) as Base64;
}

export function base64ToBytes(data: Base64): Uint8Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Bytes as text, U+FFFD for each part that is not UTF-8, byte order mark kept: what Rust's `from_utf8_lossy` gave before. */
export function lossyText(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
}

function isUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/** The response from the desktop app. A UTF-8 body is passed on untouched; a base64 one keeps its bytes and gets its text. */
export function fromNative(wire: NativeResponse): ResponseResult {
  const { bodyEncoding, ...response } = wire;
  if (bodyEncoding !== "base64") return response;
  const bytes = response.body as Base64;
  return { ...response, body: lossyText(base64ToBytes(bytes)), bodyBase64: bytes };
}

/** The bytes for `bodyBase64`, or nothing when they are UTF-8 text (the browser fallback, which decodes the text itself). */
export function bytesUnlessText(bytes: Uint8Array): { bodyBase64?: Base64 } {
  return isUtf8(bytes) ? {} : { bodyBase64: bytesToBase64(bytes) };
}

/** The response without its bytes, body cut to `max` characters: for features that keep only text (history, saved runs). */
export function textOnly(response: ResponseResult, max: number): ResponseResult {
  if (response.bodyBase64 === undefined && response.body.length <= max) return response;
  const copy = { ...response, body: response.body.slice(0, max) };
  delete copy.bodyBase64;
  return copy;
}
