import { loadEnvironments, type Environment } from "./environments";
import { rebuildImage } from "./imageClean";
import { base64ToBytes, byteTexts, bytesToBase64, lossyText, sniffImageMime } from "./responseBody";
import { allValues } from "./secretStore";
import { parsePath } from "./testing/jsonPath";
import type { Base64 } from "./types";

export const SECRET_MASK = "••••••";

/** Without halves of surrogate pairs, which encodeURIComponent refuses. */
const wellFormed = (value: string) => value.replace(/[\uD800-\uDFFF]/gu, "\uFFFD");

/** Every way a value can appear in text we show or export: as is, JSON-escaped, URL-encoded, HTML-escaped, CSV-quoted. */
export function variants(value: string): string[] {
  const out = new Set<string>([value]);
  out.add(JSON.stringify(value).slice(1, -1));
  out.add(encodeURIComponent(wellFormed(value)));
  out.add(value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"));
  out.add(value.replace(/"/g, '""'));
  return [...out].filter((v) => v !== "");
}

/** The forms a server or script may give a value back in: form encoding, percent codes in lowercase, and Base64 of its UTF-8 bytes. */
export function encodedForms(value: string): string[] {
  const form = new URLSearchParams([["", value]]).toString().slice(1);
  const percent = [encodeURIComponent(wellFormed(value)), form, form.replaceAll("+", "%20")];
  const lower = percent.map((p) => p.replace(/%[\dA-F]{2}/g, (code) => code.toLowerCase()));
  // Without the padding, so that it is found with and without.
  const base64 = btoa(Array.from(new TextEncoder().encode(value), (b) => String.fromCharCode(b)).join("")).replace(/=+$/, "");
  return [...new Set([...percent, ...lower, base64, base64.replaceAll("+", "-").replaceAll("/", "_")])].filter((f) => f !== value);
}

/** One list of secrets masks many texts, such as a long answer line by line, so what to look for is worked out once for each list. */
const needlesOf = new WeakMap<readonly string[], string[]>();

const PLACEHOLDER = /\{\{[^{}]*\}\}/g;

/**
 * Replaces every occurrence of a secret value with `••••••`. Empty values are ignored.
 * Overlapping matches (one secret containing, or running into, another) become one mask.
 * `template`: the text is a saved definition, whose `{{placeholders}}` stay as they are.
 */
export function maskSecrets(text: string, secrets: readonly string[], template = false): string {
  if (!text || secrets.length === 0) return text;
  // UTF-16 read as single bytes has an empty character between the letters, which hides nothing from a reader.
  if (text.includes("\0")) {
    const joined = text.replaceAll("\0", "");
    const masked = maskSecrets(joined, secrets, template);
    if (masked !== joined) return masked;
  }
  let needles = needlesOf.get(secrets);
  if (!needles) needlesOf.set(secrets, (needles = [...new Set(secrets.flatMap(variants))]));
  if (needles.length === 0) return text;
  let ranges: [number, number][] = [];
  for (const needle of needles) {
    let from = 0;
    for (;;) {
      const at = text.indexOf(needle, from);
      if (at === -1) break;
      ranges.push([at, at + needle.length]);
      from = at + 1;
    }
  }
  if (text.includes(SECRET_MASK)) ranges.push(...remainders(text, needles));
  if (template && ranges.length) {
    const kept = [...text.matchAll(PLACEHOLDER)].map((m) => [m.index, m.index + m[0].length]);
    ranges = ranges.filter(([s, e]) => !kept.some(([from, to]) => s >= from && e <= to));
  }
  if (ranges.length === 0) return text;
  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  let out = "";
  let cursor = 0;
  let [start, end] = ranges[0];
  const flush = () => {
    out += text.slice(cursor, start) + SECRET_MASK;
    cursor = end;
  };
  for (const [s, e] of ranges.slice(1)) {
    if (s < end) end = Math.max(end, e);
    else {
      flush();
      [start, end] = [s, e];
    }
  }
  flush();
  return out + text.slice(cursor);
}

/** A shorter piece of a secret than this tells too little to be worth taking ordinary text for it. */
const MIN_REMAINDER = 4;

/**
 * What an earlier masking left of a secret that was learned after it: a shorter secret inside or across it was a mask
 * by then, so the whole is not found. Finds its start before a mask, its end after one, and a part between two.
 */
function remainders(text: string, needles: readonly string[]): [number, number][] {
  const found: [number, number][] = [];
  for (let mask = text.indexOf(SECRET_MASK); mask >= 0; mask = text.indexOf(SECRET_MASK, mask + SECRET_MASK.length)) {
    const after = mask + SECRET_MASK.length;
    const next = text.indexOf(SECRET_MASK, after);
    const between = next < 0 ? "" : text.slice(after, next);
    for (const needle of needles) {
      if (needle.length <= MIN_REMAINDER) continue;
      // Every place in the secret of the character beside the mask is a place where such a piece could end or begin.
      for (let at = mask > 0 ? needle.indexOf(text[mask - 1], MIN_REMAINDER - 1) : -1; at >= 0 && at < needle.length - 1; at = needle.indexOf(text[mask - 1], at + 1)) {
        if (at < mask && text.startsWith(needle.slice(0, at + 1), mask - at - 1)) found.push([mask - at - 1, after]);
      }
      for (let at = after < text.length ? needle.indexOf(text[after], 1) : -1; at >= 0 && at <= needle.length - MIN_REMAINDER; at = needle.indexOf(text[after], at + 1)) {
        if (text.startsWith(needle.slice(at), after)) found.push([mask, after + needle.length - at]);
      }
      if (between.length >= MIN_REMAINDER && needle.includes(between)) found.push([mask, next + SECRET_MASK.length]);
    }
  }
  return found;
}

/** Masks both halves of a header list. */
export function maskHeaders(headers: [string, string][], secrets: readonly string[]): [string, string][] {
  return headers.map(([k, v]) => [maskSecrets(k, secrets), maskSecrets(v, secrets)]);
}

/** The values of the variables marked secret, across the given environments. */
export function secretValues(envs: readonly Environment[]): string[] {
  const out = new Set<string>();
  for (const env of envs) for (const v of env.vars) if (v.secret && v.value !== "") out.add(v.value);
  return [...out];
}

/** Secret values known on this computer: the secret store (all environments: a run may have used any) plus any still in the loaded environments. */
export function storedSecrets(): string[] {
  return [...new Set([...allValues(), ...secretValues(loadEnvironments())])];
}

/** A function that masks text with the secrets saved right now. */
export function currentMasker(): (text: string) => string {
  const secrets = storedSecrets();
  return (text) => maskSecrets(text, secrets);
}

/** A shorter secret, such as "test" or "1234", is only found as a whole name: as a part it would refuse ordinary ones, such as "latest". */
const MIN_PART_OF_NAME = 8;

/** Masks the names in an answer, one name or a path of them ("$.box.name"). Values are masked by `maskSecrets`, which finds short secrets too. */
export function nameMasker(secrets: readonly string[]): (nameOrPath: string) => string {
  const long = secrets.filter((s) => s.length >= MIN_PART_OF_NAME);
  const short = new Set(secrets.filter((s) => s !== "" && s.length < MIN_PART_OF_NAME));
  const holdsShort = (path: string) => {
    try {
      return parsePath(path).some((step) => typeof step === "string" && short.has(step));
    } catch {
      return false;
    }
  };
  const mask = (text: string) => (short.has(text) || (short.size > 0 && text.startsWith("$") && holdsShort(text)) ? SECRET_MASK : maskSecrets(text, long));
  // An answer of many rows has the same few names again and again.
  const seen = new Map<string, string>();
  return (text) => {
    let masked = seen.get(text);
    if (masked === undefined) {
      if (seen.size >= 5000) seen.clear();
      seen.set(text, (masked = mask(text)));
    }
    return masked;
  };
}

/** Fixed words, ids and times the app writes and reads back, not text from the user or a server. */
const STRUCTURAL = /^(status|end|method|type|nodeType|kind|state|how|unit|trigger|source|target|at|id|rerunOf|.*Id|startedAt|finishedAt|sentAt)$/;
/** Objects whose keys are names someone chose: variables, columns and inputs. */
const NAMED = new Set(["vars", "scriptVars", "varsBefore", "varsAfter", "before", "after", "inputs", "values"]);

export const holdsNames = (field: string, value: object) => NAMED.has(field) && !Array.isArray(value);

/** A request as it was typed. A row or answer can have fields with the same names, but not of these types. */
export function isTypedRequest(value: object): value is { auth: { type: string }; params: unknown[]; headers: unknown[] } {
  const v = value as Record<string, unknown>;
  return Array.isArray(v.params) && Array.isArray(v.headers) && !!v.auth && typeof v.auth === "object";
}

/** Fields that hold a saved definition, or text taken from one. */
const DEFINITIONS = new Set(["suite", "flow", "tool", "urlTemplate"]);

/** `name`, or `name (2)` when another name already became the same text, so two entries stay two. */
export function freeName(name: string, taken: (name: string) => boolean): string {
  let free = name;
  for (let n = 2; taken(free); n++) free = `${name} (${n})`;
  return free;
}

/** How run data is stored, as opposed to exported. */
interface Storing {
  /** What to mask inside a request as it was typed, which is less than everywhere else. */
  inRequests: readonly string[];
  /** Inside a saved definition, where placeholders stay. */
  definition?: boolean;
}

/** Takes the place of the text of an image whose bytes are not kept, and of bytes that masking their text would not cover. */
export const BYTES_NOT_KEPT = "(bytes not kept: they could not be checked for secrets)";

/** How the text of PNG, JPEG, GIF and WebP bytes begins. */
const IMAGE_START = /^(\uFFFDPNG\r\n|\uFFFD\uFFFD\uFFFD|GIF8[79]a|RIFF[^]{4}WEBP)/;

/**
 * Masking cannot reach into bytes. An image is rebuilt from the parts that draw it and kept when those hold no secret.
 * No other bytes are kept: their text stays instead, which is masked.
 */
function withSafeBytes(value: object, secrets: readonly string[], storing: boolean): object {
  const { bodyBase64, ...rest } = value as { bodyBase64?: unknown; body?: unknown; headers?: unknown };
  const type = Array.isArray(rest.headers) ? String(rest.headers.find((h) => String(h?.[0]).toLowerCase() === "content-type")?.[1] ?? "") : "";
  const imageType = /^\s*image\//i.test(type) && !/svg/i.test(type);
  // Without its bytes an image can still be stored as the text they decode to, which holds all that they did.
  if (typeof bodyBase64 !== "string") {
    const decoded = storing && typeof rest.body === "string" && /[\0-\x08\uFFFD]/.test(rest.body) && (imageType || IMAGE_START.test(rest.body));
    return decoded ? { ...rest, body: BYTES_NOT_KEPT } : value;
  }
  const holds = (texts: readonly string[], of = secrets) => texts.some((text) => maskSecrets(text, of) !== text);
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(bodyBase64 as Base64);
  } catch {
    return rest;
  }
  const image = rebuildImage(bytes);
  if (image) {
    const data = bytesToBase64(image);
    if (!holds([data, ...byteTexts(data)])) return { ...rest, bodyBase64: data, ...(rest.body ? { body: lossyText(image) } : {}) };
  }
  if (image || sniffImageMime(bytes) || imageType) return { ...rest, body: BYTES_NOT_KEPT };
  const [, latin1, ...utf16] = byteTexts(bodyBase64 as Base64);
  const hidden = holds(utf16) || holds([latin1], secrets.filter((s) => /[^\0-\x7f]/.test(s)));
  return { ...rest, body: hidden ? BYTES_NOT_KEPT : rest.body || lossyText(bytes) };
}

/** Copy report data and redact user-controlled strings before any formatting or escaping. */
export function redactReport<T>(value: T, secrets: readonly string[], field = "", storing?: Storing): T {
  if (storing && !storing.definition && DEFINITIONS.has(field)) storing = { ...storing, definition: true };
  if (typeof value === "string") return (STRUCTURAL.test(field) ? value : maskSecrets(value, secrets, storing?.definition)) as T;
  if (Array.isArray(value)) return value.map((v) => redactReport(v, secrets, "", storing)) as T;
  if (value && typeof value === "object") {
    if (storing && isTypedRequest(value)) {
      secrets = storing.inRequests;
      storing = { ...storing, definition: true };
    }
    const named = holdsNames(field, value);
    // Transport diagnostics can contain literal credentials the secret store does not know.
    const failedSend = field === "outcome" && "ok" in value && value.ok === false;
    const out = new Map<string, unknown>();
    for (const [key, entry] of Object.entries(named ? value : withSafeBytes(value, secrets, storing !== undefined))) {
      if (failedSend && key === "detail") continue;
      out.set(named ? freeName(maskSecrets(key, secrets), (k) => out.has(k)) : key, redactReport(entry, secrets, named ? "" : key, storing));
    }
    return Object.fromEntries(out) as T;
  }
  return value;
}
