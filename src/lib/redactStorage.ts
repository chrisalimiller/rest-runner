import { COLLECTIONS_KEY } from "./collections";
import type { Environment } from "./environments";
import { byteTexts } from "./responseBody";
import { replacedValues, status as secretStatus } from "./secretStore";
import { encodedForms, freeName, holdsNames, isTypedRequest, maskSecrets, redactReport, SECRET_MASK, storedSecrets, variants } from "./secrets";
import { setSaveTransform } from "./storage";
import type { Base64 } from "./types";

/**
 * Redaction of secret environment values from the stores that persist data other than the
 * environments themselves (history, tabs, script variables, saved runs). Only the stored copy
 * is redacted, at the write boundary; whatever the UI holds in memory stays as it was.
 */

export const HISTORY_KEY = "rest-runner.history";
export const TABS_KEY = "rest-runner.tabs";
export const SCRIPT_VARS_KEY = "rest-runner.script-vars";

/** Secret values shorter than this are not redacted: they would mask ordinary text ("on", "1"). */
export const MIN_SECRET_LENGTH = 4;

/** Strings longer than this are cut before masking, so redaction never takes unbounded time. Stored bodies are capped at 1 MB already. */
export const MAX_REDACT_CHARS = 8 * 1024 * 1024;
const TRUNCATED = "\n[cut: too large to redact]";

/** Script variable names whose values are masked whatever they hold. */
export const SECRET_KEY_PATTERN = /token|secret|password|passwd|api[-_]?key|auth(?!or(?!ization))|bearer|cookie|session/i;

/** Structural strings that logic reads back; never user text. */
const STRUCTURAL = new Set(["status", "end", "method", "type", "nodeType", "id"]);

/**
 * Secret variables whose value is too short to be redacted (see MIN_SECRET_LENGTH): their value can still show up
 * in stored history or saved runs. Empty values are not listed.
 */
export function shortSecretVariables(envs: readonly Environment[]): { envId: string; envName: string; varId: string; name: string }[] {
  const out: { envId: string; envName: string; varId: string; name: string }[] = [];
  for (const env of envs) {
    for (const v of env.vars) {
      if (v.secret && v.value !== "" && v.value.length < MIN_SECRET_LENGTH) out.push({ envId: env.id, envName: env.name, varId: v.id, name: v.key });
    }
  }
  return out;
}

/** The secrets worth redacting: long enough, de-duplicated, longest first. */
export function usableSecrets(secrets: readonly string[]): string[] {
  const out = new Set<string>();
  for (const s of secrets) if (typeof s === "string" && s.length >= MIN_SECRET_LENGTH) out.add(s);
  return [...out].sort((a, b) => b.length - a.length);
}

function maskString(text: string, secrets: readonly string[]): string {
  if (text.length < MIN_SECRET_LENGTH) return text;
  const bounded = text.length > MAX_REDACT_CHARS ? text.slice(0, MAX_REDACT_CHARS) + TRUNCATED : text;
  return maskSecrets(bounded, secrets);
}

function walk(value: unknown, secrets: readonly string[], field: string): unknown {
  if (typeof value === "string") return STRUCTURAL.has(field) ? value : maskString(value, secrets);
  if (Array.isArray(value)) return value.map((v) => walk(v, secrets, ""));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    // Keys are copied untouched: they are how the data is found again when loaded.
    for (const [k, v] of Object.entries(value)) out[k] = walk(v, secrets, k);
    return out;
  }
  return value;
}

/**
 * A copy of JSON-like `value` with every known secret value in its strings replaced by the mask.
 * Structure and keys are left as they are, `{{placeholders}}` are untouched (they are not secrets),
 * and the input is never changed. With no usable secrets the input is returned as is.
 */
export function redactForStorage<T>(value: T, secrets: readonly string[] = storedSecrets()): T {
  const usable = usableSecrets(secrets);
  if (usable.length === 0) return value;
  return walk(value, usable, "") as T;
}

const remembered = new Set<string>();

/**
 * Keeps today's secret values for the rest of the session, in memory only. A run that started with a value, or an
 * answer saved before, may still show it after it was changed or removed. Call it when a run starts and when the list
 * has settled, not while a value is being typed: each half of a word would be masked from then on.
 */
export function rememberSecrets(): void {
  for (const s of usableSecrets([...storedSecrets(), ...replacedValues()])) remembered.add(s);
}

/** Every secret value known in this session, also those that were changed or removed since. */
export function knownSecrets(): string[] {
  return usableSecrets([...remembered, ...replacedValues(), ...storedSecrets()]);
}

/** For tests. */
export function forgetSecretsForTests(): void {
  remembered.clear();
}

/** The secrets, and the encoded forms they may come back in. */
export function withEncodedForms(secrets: readonly string[]): string[] {
  return usableSecrets(secrets.flatMap((s) => [s, ...encodedForms(s)]));
}

/** Bytes in the JSON of run data, which a search of that JSON cannot see into. */
const BYTES = /"bodyBase64":"([A-Za-z0-9+/=]+)"/g;

/** The most characters the search moves on at a time. Offsets below it fit in four bits. */
const MAX_STEP = 16;

/**
 * Finds which of many credentials are in some run data, in one pass over it however many there are: a run can send a
 * different token in every row. Each is looked for in every form `maskSecrets` would find once it is given back.
 *
 * Only every `step`th place is looked at. The shortest text has `step + 3` characters, so each of them covers one such
 * place with one of its first `step` runs of four characters.
 */
export class SecretFinder {
  private readonly learned = new Set<string>();
  /** From a text as it stands in JSON, to the form of a credential that it shows. */
  private readonly forms = new Map<string, string>();
  private step = MAX_STEP;
  /** For four characters: the length of each text that has them, and where, as `length * MAX_STEP + offset`. */
  private readonly places = new Map<number, Set<number>>();
  /** The credentials that are also a number, by that number: an answer can give one back as one. */
  private readonly numbers = new Map<number, string[]>();
  /** Says of most places at once that nothing is there. */
  private readonly starts = new Uint8Array(0x10000);

  add(credentials: Iterable<string>): void {
    const added = [...credentials].filter((c) => !this.learned.has(c));
    if (!added.length) return;
    for (const c of added) {
      this.learned.add(c);
      const number = c.trim() === "" ? NaN : Number(c);
      if (Number.isFinite(number)) this.numbers.set(number, [...(this.numbers.get(number) ?? []), c]);
    }
    const texts: string[] = [];
    let step = this.step;
    for (const form of withEncodedForms(added)) {
      for (const variant of variants(form)) {
        const escaped = JSON.stringify(variant).slice(1, -1);
        // Half a character is written as a code on its own, and as itself where the other half is beside it.
        for (const text of new Set([escaped, escaped.replace(/\\u(d[89a-f][0-9a-f]{2})/g, (_, code: string) => String.fromCharCode(parseInt(code, 16)))])) {
          if (!this.forms.has(text)) texts.push(text);
          this.forms.set(text, form);
          step = Math.min(step, text.length - 3);
        }
      }
    }
    const shorter = step < this.step;
    this.step = step;
    if (shorter) {
      this.places.clear();
      this.starts.fill(0);
    }
    for (const text of shorter ? this.forms.keys() : texts) this.index(text);
  }

  /** The forms that are somewhere in the data with this JSON, also in the text of a body kept as bytes. */
  find(json: string): string[] {
    const found = new Set<string>();
    if (this.forms.size === 0) return [];
    this.scan(json, found);
    if (json.includes("\\u0000")) this.scan(json.replaceAll("\\u0000", ""), found);
    for (const [, bytes] of json.matchAll(BYTES)) this.scan(JSON.stringify(byteTexts(bytes as Base64)), found);
    return [...found];
  }

  /** The credentials equal to a number anywhere in this value. */
  equalTo(value: unknown): string[] {
    if (!this.numbers.size) return [];
    if (typeof value === "number") return this.numbers.get(value) ?? [];
    return value && typeof value === "object" ? Object.values(value).flatMap((v) => this.equalTo(v)) : [];
  }

  private index(text: string): void {
    for (let offset = 0; offset < this.step; offset++) {
      const key = fourAt(text, offset);
      let places = this.places.get(key);
      if (!places) this.places.set(key, (places = new Set()));
      places.add(text.length * MAX_STEP + offset);
      this.starts[(key ^ (key >>> 16)) & 0xffff] = 1;
    }
  }

  private scan(json: string, found: Set<string>): void {
    for (let at = 0; at + 4 <= json.length; at += this.step) {
      const key = fourAt(json, at);
      if (!this.starts[(key ^ (key >>> 16)) & 0xffff]) continue;
      for (const place of this.places.get(key) ?? []) {
        const start = at - (place % MAX_STEP);
        if (start < 0) continue;
        const form = this.forms.get(json.substring(start, start + Math.floor(place / MAX_STEP)));
        if (form !== undefined) found.add(form);
      }
    }
  }
}

/** Four characters as one number. */
function fourAt(text: string, at: number): number {
  return (text.charCodeAt(at) << 24) ^ (text.charCodeAt(at + 1) << 16) ^ (text.charCodeAt(at + 2) << 8) ^ text.charCodeAt(at + 3);
}

/** Run data with secrets masked, using the same rules as exported reports. `inRequests`: what to mask inside a request as it was typed. */
export function redactRunForStorage<T>(run: T, secrets: readonly string[] = knownSecrets(), inRequests: readonly string[] = secrets): T {
  return redactReport(run, usableSecrets(secrets), "", { inRequests: usableSecrets(inRequests) });
}

/**
 * Takes out every value that holds a secret and names it, so that nothing can load the mask again and send it.
 * `before`: names withheld earlier. All names, kept or withheld, stay different. `hide`: names to withhold whatever they hold.
 */
export function withhold(values: Record<string, string>, secrets: readonly string[], before: readonly string[] = [], hide: (name: string) => boolean = () => false): { values: Record<string, string>; withheld: string[] } {
  const kept = new Map<string, string>();
  const withheld: string[] = [];
  const taken = new Set<string>();
  const shown = (name: string) => {
    const free = freeName(maskSecrets(name, secrets), (n) => taken.has(n));
    taken.add(free);
    return free;
  };
  for (const name of before) withheld.push(shown(name));
  for (const [name, value] of Object.entries(values)) {
    // The mask itself: what an older copy of these values already hid.
    if (hide(name) || (typeof value === "string" && (value.includes(SECRET_MASK) || maskString(value, secrets) !== value))) withheld.push(shown(name));
    else kept.set(shown(name), value);
  }
  return { values: Object.fromEntries(kept), withheld };
}

/**
 * History: everything but the request as typed (`def`, which keeps its `{{placeholders}}`) is
 * redacted: the resolved url, the response, errors and script output.
 */
export function redactHistoryForStorage(value: unknown, secrets: readonly string[] = storedSecrets()): unknown {
  const usable = usableSecrets(secrets);
  if (usable.length === 0 || !Array.isArray(value)) return value;
  return value.map((entry) => redactHistoryEntry(entry, usable));
}

/** One send: `def` stays as typed. */
function redactHistoryEntry<T>(entry: T, usable: readonly string[]): T {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
  return Object.fromEntries(Object.entries(entry).map(([k, v]) => [k, k === "def" ? v : walk(v, usable, k)])) as T;
}

/**
 * Tabs, open and closed, hold only the requests as typed (placeholders kept, nothing resolved, no responses),
 * so they pass through. If a future version stores a response or resolved echo on a tab, it is redacted here.
 */
export function redactTabsForStorage(value: unknown, secrets: readonly string[] = storedSecrets()): unknown {
  const usable = usableSecrets(secrets);
  if (usable.length === 0 || !value || typeof value !== "object" || Array.isArray(value)) return value;
  const redactTab = (t: unknown) => {
    if (!t || typeof t !== "object" || Array.isArray(t)) return t;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(t)) out[k] = /^(response|outcome|resolved.*|echo.*)$/.test(k) ? walk(v, usable, k) : v;
    return out;
  };
  const out: Record<string, unknown> = { ...value };
  for (const key of ["tabs", "closed"]) {
    const list = out[key];
    if (Array.isArray(list)) out[key] = list.map(redactTab);
  }
  return out;
}

/** Applies `fn` to the `response` of every saved example in a collection tree, leaving everything else as it is. */
function mapExamples(nodes: unknown, fn: (response: unknown) => unknown): unknown {
  if (!Array.isArray(nodes)) return nodes;
  return nodes.map((node) => {
    if (!node || typeof node !== "object" || Array.isArray(node)) return node;
    const n = node as Record<string, unknown>;
    if (Array.isArray(n.items)) return { ...n, items: mapExamples(n.items, fn) };
    if (Array.isArray(n.examples)) {
      const examples = n.examples.map((ex) => (ex && typeof ex === "object" && !Array.isArray(ex) && "response" in ex ? { ...(ex as object), response: fn((ex as { response: unknown }).response) } : ex));
      return { ...n, examples };
    }
    return node;
  });
}

/**
 * Collections: only the saved example responses (headers and body, which a server may have echoed a secret into)
 * are redacted. Request definitions, names and `{{placeholders}}` are never touched.
 */
export function redactCollectionsForStorage(value: unknown, secrets: readonly string[] = storedSecrets()): unknown {
  const usable = usableSecrets(secrets);
  if (usable.length === 0 || !Array.isArray(value)) return value;
  return value.map((col) => {
    if (!col || typeof col !== "object" || Array.isArray(col)) return col;
    const c = col as Record<string, unknown>;
    return Array.isArray(c.items) ? { ...c, items: mapExamples(c.items, (r) => walk(r, usable, "")) } : col;
  });
}

/** True when a script variable name looks like it holds a credential. */
export function isSecretKey(key: string): boolean {
  return SECRET_KEY_PATTERN.test(key);
}

/** Script variables: values under credential-like names, and any value containing a known secret, are masked. */
export function redactScriptVarsForStorage(value: unknown, secrets: readonly string[] = storedSecrets()): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const usable = usableSecrets(secrets);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v !== "string") {
      out[k] = v;
      continue;
    }
    // A masked value would be reloaded and sent as a literal (for example as a bearer token), which is worse than
    // having the variable unset. So credential-looking variables, and values containing a known secret, are not
    // persisted at all; the next run of the script sets them again.
    if (v !== "" && isSecretKey(k)) continue;
    if (usable.length && maskString(v, usable) !== v) continue;
    out[k] = v;
  }
  return out;
}

let installed = false;

/** Makes `save()` redact history, tabs and script variables as they are written. Call once at startup. */
export function installStorageRedaction(): void {
  if (installed) return;
  installed = true;
  setSaveTransform(HISTORY_KEY, (v) => redactHistoryForStorage(v));
  setSaveTransform(TABS_KEY, (v) => redactTabsForStorage(v));
  setSaveTransform(SCRIPT_VARS_KEY, (v) => redactScriptVarsForStorage(v));
  setSaveTransform(COLLECTIONS_KEY, (v) => redactCollectionsForStorage(v));
}

/** For tests. */
export function uninstallStorageRedaction(): void {
  installed = false;
  for (const key of [HISTORY_KEY, TABS_KEY, SCRIPT_VARS_KEY, COLLECTIONS_KEY]) setSaveTransform(key, null);
}

// ---- Scrubbing data stored before redaction existed ----

function scrubLocal(key: string, redact: (v: unknown) => unknown): number {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return 0;
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null) return 0;
    const next = JSON.stringify(redact(parsed));
    if (next === raw) return 0;
    localStorage.setItem(key, next);
    return 1;
  } catch {
    return 0;
  }
}

/**
 * One-time, best-effort cleanup of data stored before redaction existed: rewrites history, tabs,
 * script variables and example responses with the given secrets masked. Saved runs have a scrub of
 * their own (runs/runStore.ts), which knows which runs need it. Safe to run
 * again (a second run changes nothing), never throws, and leaves anything it cannot parse alone.
 * Returns how many records were changed. Call it after secrets were moved out of environments.
 */
export async function scrubPersistedStores(secrets: readonly string[] = storedSecrets()): Promise<number> {
  const usable = usableSecrets(secrets);
  let changed = 0;
  try {
    changed += scrubLocal(HISTORY_KEY, (v) => redactHistoryForStorage(v, usable));
    changed += scrubLocal(TABS_KEY, (v) => redactTabsForStorage(v, usable));
    changed += scrubLocal(SCRIPT_VARS_KEY, (v) => redactScriptVarsForStorage(v, usable));
    changed += scrubLocal(COLLECTIONS_KEY, (v) => redactCollectionsForStorage(v, usable));
  } catch {
    /* ignore */
  }
  return changed;
}

let scrubbedThisLaunch = false;

/**
 * Runs `scrubPersistedStores` at most once per launch, and only when the secret store is ready and there is
 * something to mask. Best-effort and not awaited: never throws. Returns true when it started.
 */
export function scrubOncePerLaunch(): boolean {
  if (scrubbedThisLaunch) return false;
  try {
    if (secretStatus() !== "ready" || usableSecrets(storedSecrets()).length === 0) return false;
    scrubbedThisLaunch = true;
    void scrubPersistedStores().catch(() => {});
    return true;
  } catch {
    return false;
  }
}

/** For tests. */
export function resetScrubLaunchForTests(): void {
  scrubbedThisLaunch = false;
}

// ---- Literal secrets typed into requests (for a warning, never rewritten) ----

const PLACEHOLDER = /\{\{[^{}]*\}\}/g;
const SCHEME = /^\s*(bearer|basic|token|digest|apikey)\b/i;

/** True when nothing but placeholders (and an auth scheme word such as "Bearer") is in the value. */
export function isPlaceholderOnly(value: string): boolean {
  const rest = value.replace(PLACEHOLDER, "").replace(SCHEME, "");
  return !/[\p{L}\p{N}]/u.test(rest);
}

const CREDENTIAL_HEADERS = new Set(["authorization", "proxy-authorization", "cookie", "x-api-key"]);

/** True for header names that carry credentials: Authorization, Proxy-Authorization, Cookie, X-API-Key, *-Key, *-Token, *-Secret. */
export function isCredentialHeader(name: string): boolean {
  const n = name.trim().toLowerCase();
  return CREDENTIAL_HEADERS.has(n) || /[-_](key|token|secret)$/.test(n);
}

/** True when a header with a credential-like name holds a real value instead of only a `{{placeholder}}`. */
export function looksLikeLiteralSecret(headerName: string, value: string): boolean {
  if (!isCredentialHeader(headerName)) return false;
  return value.trim() !== "" && !isPlaceholderOnly(value);
}

export interface LiteralSecretFinding {
  /** Where, for example `headers[2].value` or `auth.token`. */
  path: string;
  /** What the field is, for the message: a header name, or "Bearer token" / "Basic password" / "API key value". */
  label: string;
}

interface RequestLike {
  headers?: { key: string; value: string; enabled?: boolean }[];
  auth?: { type: string; token?: string; password?: string; value?: string; key?: string };
}

/** Places in a request where a literal credential was typed instead of a `{{placeholder}}`. Disabled headers are skipped. */
export function findLiteralSecrets(request: RequestLike): LiteralSecretFinding[] {
  const out: LiteralSecretFinding[] = [];
  (request.headers ?? []).forEach((h, i) => {
    if (h && h.enabled !== false && typeof h.key === "string" && typeof h.value === "string" && looksLikeLiteralSecret(h.key, h.value))
      out.push({ path: `headers[${i}].value`, label: h.key.trim() });
  });
  const a = request.auth;
  const literal = (v: unknown) => typeof v === "string" && v.trim() !== "" && !isPlaceholderOnly(v);
  if (a?.type === "bearer" && literal(a.token)) out.push({ path: "auth.token", label: "Bearer token" });
  else if (a?.type === "basic" && literal(a.password)) out.push({ path: "auth.password", label: "Basic password" });
  else if (a?.type === "apikey" && literal(a.value)) out.push({ path: "auth.value", label: a.key ? `API key ${a.key}` : "API key value" });
  return out;
}

// ---- Credentials as they are sent ----

/** A shorter one, such as the password "admin" or the session "2024", is also an everyday word or number, and masking it would damage the answers. */
const MIN_SENT_LENGTH = 8;
/** An Idempotency-Key is an id of the row, often an order number, and opens nothing. */
const carriesCredential = (name: string) => isCredentialHeader(name) && !/idempotency/i.test(name);

/** The secret part of a header value: without its scheme, and the password inside a Basic one. */
function headerCredentials(value: string): string[] {
  const token = value.replace(SCHEME, "").trim();
  if (!/^\s*basic\b/i.test(value)) return [token];
  try {
    const pair = new TextDecoder().decode(Uint8Array.from(atob(token), (c) => c.charCodeAt(0)));
    return [token, pair, pair.slice(pair.indexOf(":") + 1)];
  } catch {
    return [token];
  }
}

function urlCredentials(url: string, names: ReadonlySet<string>): string[] {
  const query = url.split("#")[0].split("?").slice(1).join("?");
  return [...new URLSearchParams(query)].flatMap(([name, value]) => (names.has(name) || isSecretKey(name) ? [value] : []));
}

/**
 * Every credential in run data, in the form it was sent: from the headers and address of each request that went out, and
 * those typed straight into a saved request. The secret store does not know them, or only knows them before encoding.
 * `keyNames`: names an API key is sent under. Those found here are added to it.
 */
export function sentCredentials(data: unknown, keyNames = new Set<string>()): string[] {
  const found = new Set<string>();
  const urls: string[] = [];
  const visit = (value: unknown, field = ""): void => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) return value.forEach((v) => visit(v));
    // Columns and variables can have any name, also "auth" or "headers".
    if (holdsNames(field, value)) return;
    const v = value as Record<string, unknown>;
    if (isTypedRequest(value)) {
      const a: NonNullable<RequestLike["auth"]> = value.auth;
      const headers = value.headers.filter((h): h is { key: string; value: string; enabled?: boolean } => {
        const { key, value: text } = (h ?? {}) as Record<string, unknown>;
        return typeof key === "string" && typeof text === "string";
      });
      const typed = [a.token, a.password, a.type === "apikey" ? a.value : undefined, ...headers.filter((h) => h.enabled !== false && carriesCredential(h.key) && looksLikeLiteralSecret(h.key, h.value)).flatMap((h) => headerCredentials(h.value))];
      for (const t of typed) if (typeof t === "string" && t && !isPlaceholderOnly(t)) found.add(t);
      if (a.type === "apikey" && typeof a.key === "string" && a.key) keyNames.add(a.key);
    } else if (typeof v.url === "string" && typeof v.method === "string") {
      urls.push(v.url);
      const own = new Set((Array.isArray(v.credentialHeaders) ? v.credentialHeaders : []).map((n) => String(n).toLowerCase()));
      const headers = (Array.isArray(v.headers) ? v.headers : []).filter((h): h is [string, string] => Array.isArray(h) && typeof h[0] === "string" && typeof h[1] === "string");
      for (const [name, text] of headers) if (carriesCredential(name) || own.has(name.toLowerCase())) headerCredentials(text).forEach((c) => found.add(c));
    }
    if (typeof v.finalUrl === "string") urls.push(v.finalUrl);
    for (const [k, child] of Object.entries(v)) visit(child, k);
  };
  visit(data);
  for (const url of urls) urlCredentials(url, keyNames).forEach((c) => found.add(c));
  return usableSecrets([...found].filter((c) => c.length >= MIN_SENT_LENGTH && !c.includes(SECRET_MASK) && !isPlaceholderOnly(c)));
}
