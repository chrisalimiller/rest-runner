import { loadEnvironments, type Environment } from "./environments";
import { allValues } from "./secretStore";

export const SECRET_MASK = "••••••";

/** Every way a value can appear in text we show or export: as is, JSON-escaped, URL-encoded, HTML-escaped, CSV-quoted. */
function variants(value: string): string[] {
  const out = new Set<string>([value]);
  out.add(JSON.stringify(value).slice(1, -1));
  out.add(encodeURIComponent(value));
  out.add(value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"));
  out.add(value.replace(/"/g, '""'));
  return [...out].filter((v) => v !== "");
}

/**
 * Replaces every occurrence of a secret value with `••••••`. Empty values are ignored.
 * Overlapping matches (one secret containing, or running into, another) become one mask.
 */
export function maskSecrets(text: string, secrets: readonly string[]): string {
  if (!text || secrets.length === 0) return text;
  const needles = [...new Set(secrets.flatMap(variants))];
  if (needles.length === 0) return text;
  const ranges: [number, number][] = [];
  for (const needle of needles) {
    let from = 0;
    for (;;) {
      const at = text.indexOf(needle, from);
      if (at === -1) break;
      ranges.push([at, at + needle.length]);
      from = at + 1;
    }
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

/** Fixed words, ids and times the app writes and reads back, not text from the user or a server. */
const STRUCTURAL = /^(status|end|method|type|nodeType|kind|state|how|unit|trigger|source|target|at|id|rerunOf|.*Id|startedAt|finishedAt|sentAt)$/;
/** Objects whose keys are names someone chose: variables, columns and inputs. */
const NAMED = new Set(["vars", "scriptVars", "varsBefore", "varsAfter", "before", "after", "inputs", "values"]);

/** `name`, or `name (2)` when another name already became the same text, so two entries stay two. */
export function freeName(name: string, taken: (name: string) => boolean): string {
  let free = name;
  for (let n = 2; taken(free); n++) free = `${name} (${n})`;
  return free;
}

/**
 * Copy report data and redact user-controlled strings before any formatting or escaping.
 * `inRequests`: what to mask inside a request as it was typed, when that is less than everywhere else.
 */
export function redactReport<T>(value: T, secrets: readonly string[], field = "", inRequests: readonly string[] = secrets): T {
  if (typeof value === "string") return (STRUCTURAL.test(field) ? value : maskSecrets(value, secrets)) as T;
  if (Array.isArray(value)) return value.map((v) => redactReport(v, secrets, "", inRequests)) as T;
  if (value && typeof value === "object") {
    if ("auth" in value && "params" in value) secrets = inRequests;
    const named = NAMED.has(field);
    // Transport diagnostics can contain literal credentials the secret store does not know.
    const failedSend = field === "outcome" && "ok" in value && value.ok === false;
    const out = new Map<string, unknown>();
    for (const [key, entry] of Object.entries(value)) {
      if (failedSend && key === "detail") continue;
      out.set(named ? freeName(maskSecrets(key, secrets), (k) => out.has(k)) : key, redactReport(entry, secrets, named ? "" : key, inRequests));
    }
    return Object.fromEntries(out) as T;
  }
  return value;
}
