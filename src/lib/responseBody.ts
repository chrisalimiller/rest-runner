import type { Base64, ResponseResult } from "./types";

/**
 * Response bodies that are not text. The desktop app sends a body as text when its bytes are UTF-8 and as base64
 * otherwise (`bodyEncoding`, src-tauri/src/http.rs). Here that becomes a ResponseResult whose `body` is the same text
 * as before and whose `bodyBase64` keeps the bytes, so a text response looks exactly as it did and an image survives.
 * Bytes count as "not text" by Content-Type and by their first bytes, not only by being invalid UTF-8: a 1x1 GIF is valid UTF-8.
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

const BINARY_TYPES = /^(?:(?:image|audio|video|font)\/|application\/(?:octet-stream|pdf|zip|gzip|x-gzip|x-tar|x-7z-compressed|x-protobuf|protobuf|msgpack|wasm)$)/;

/** Whether a Content-Type names bytes, not text. `+xml` and `+json` are text (an SVG is read as source). Same list as `is_binary_mime` in src-tauri/src/http.rs. */
export function isBinaryMime(contentType: string | null | undefined): boolean {
  const mime = (contentType ?? "").split(";")[0].trim().toLowerCase();
  return !mime.endsWith("+xml") && !mime.endsWith("+json") && BINARY_TYPES.test(mime);
}

const startsWith = (bytes: Uint8Array, signature: readonly number[], at = 0) => signature.every((b, i) => bytes[at + i] === b);

/** The image type the first bytes show (PNG, JPEG, GIF, WebP), if any. Same set as `has_image_magic` in src-tauri/src/http.rs. */
export function sniffImageMime(bytes: Uint8Array): string | undefined {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || startsWith(bytes, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])) return "image/gif";
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return undefined;
}

/**
 * The bytes for `bodyBase64`, or nothing when they are text (the browser fallback, which decodes the text itself).
 * The same rule as `encode_body` in src-tauri/src/http.rs: a binary Content-Type, an image's first bytes, or bytes that are not UTF-8.
 */
export function bytesUnlessText(bytes: Uint8Array, contentType?: string | null): { bodyBase64?: Base64 } {
  if (bytes.length === 0) return {};
  return isBinaryMime(contentType) || sniffImageMime(bytes) !== undefined || !isUtf8(bytes) ? { bodyBase64: bytesToBase64(bytes) } : {};
}

/** The response without its bytes, body cut to `max` characters: for features that keep only text (history, saved runs). */
export function textOnly(response: ResponseResult, max: number): ResponseResult {
  if (response.bodyBase64 === undefined && response.body.length <= max) return response;
  const copy = { ...response, body: response.body.slice(0, max) };
  delete copy.bodyBase64;
  return copy;
}
