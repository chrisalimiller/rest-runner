import type { Base64, ResponseResult } from "./types";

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

export function lossyText(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
}

/** Two bytes for each character, in either order, from the first byte or the second. */
function utf16Texts(bytes: Uint8Array): string[] {
  const decoder = new TextDecoder("utf-16le", { ignoreBOM: true });
  return [0, 1].flatMap((offset) => {
    const little = bytes.subarray(offset, offset + ((bytes.length - offset) & ~1));
    const big = little.slice();
    for (let i = 0; i < big.length; i += 2) [big[i], big[i + 1]] = [big[i + 1], big[i]];
    return [decoder.decode(little), decoder.decode(big)];
  });
}

/** The texts that bytes kept as Base64 can be read as: UTF-8, as the app shows them, one character for each byte (Latin-1), and UTF-16. */
export function byteTexts(data: Base64): string[] {
  try {
    const bytes = base64ToBytes(data);
    return [lossyText(bytes), atob(data), ...utf16Texts(bytes)];
  } catch {
    return [];
  }
}

function isUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

export function fromNative(wire: NativeResponse): ResponseResult {
  const { bodyEncoding, ...response } = wire;
  if (bodyEncoding !== "base64") return response;
  const bytes = response.body as Base64;
  return { ...response, body: lossyText(base64ToBytes(bytes)), bodyBase64: bytes };
}

const BINARY_TYPES = /^(?:(?:image|audio|video|font)\/|application\/(?:octet-stream|pdf|zip|gzip|x-gzip|x-tar|x-7z-compressed|x-protobuf|protobuf|msgpack|wasm)$)/;

export function isBinaryMime(contentType: string | null | undefined): boolean {
  const mime = (contentType ?? "").split(";")[0].trim().toLowerCase();
  return !mime.endsWith("+xml") && !mime.endsWith("+json") && BINARY_TYPES.test(mime);
}

const startsWith = (bytes: Uint8Array, signature: readonly number[], at = 0) => signature.every((b, i) => bytes[at + i] === b);

export function sniffImageMime(bytes: Uint8Array): string | undefined {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || startsWith(bytes, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])) return "image/gif";
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return undefined;
}

export function bytesUnlessText(bytes: Uint8Array, contentType?: string | null): { bodyBase64?: Base64 } {
  if (bytes.length === 0) return {};
  return isBinaryMime(contentType) || sniffImageMime(bytes) !== undefined || !isUtf8(bytes) ? { bodyBase64: bytesToBase64(bytes) } : {};
}

export function textOnly(response: ResponseResult, max: number): ResponseResult {
  if (response.bodyBase64 === undefined && response.body.length <= max) return response;
  const copy = { ...response, body: response.body.slice(0, max) };
  delete copy.bodyBase64;
  return copy;
}
