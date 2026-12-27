import { MIN_SECRET_LENGTH, redactRunForStorage, usableSecrets, withEncodedForms } from "./redactStorage";
import { encodedForms, SECRET_MASK } from "./secrets";

/**
 * Takes the values of columns marked "Do not save its values" out of what a run stores. The setting decides, not the
 * length. A long value is masked wherever it is found. A short one, such as "7", is also part of ordinary text, so it is
 * masked only where it is a whole value: of JSON, a header, a query or form field, or a part of a path, as is or encoded.
 */

/** Words the app or the server's protocol wrote, names, and bytes. */
const LEFT = new Set(["status", "statusText", "method", "kind", "sentAt", "certificate", "bodyBase64", "unfilledPlaceholders", "credentialHeaders"]);
/** An address as it was filled in, so it can still have a space in it. */
const ADDRESSES = new Set(["url", "finalUrl"]);
/** Our own words, with an address somewhere in them. */
const MESSAGES = new Set(["error", "detail", "logs"]);
const JSON_VALUE = /"[^"\\]*(?:\\.[^"\\]*)*"|-?\d[\d.eE+-]*/g;
const ADDRESS = /^\s*(?:[a-z][\w+.-]*:\/\/[^\s/?#]*)?(?=[/?#])\S*\s*$/i;
const ORIGIN = /^\s*[a-z][\w+.-]*:\/\/[^/?#]*/i;
const FORM = /^[^\s=&]+=[^\s&]*(?:&[^\s&]*)*$/;
const PART = /(^|[/?#&=])([^/?#&=]+)(?=[/?#&]|$)/g;

function decoded(part: string): string[] {
  try {
    return [decodeURIComponent(part), decodeURIComponent(part.replaceAll("+", " "))];
  } catch {
    return [];
  }
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function wholeHider(values: readonly string[]): <T>(data: T) => T {
  const plain = new Set(values);
  const forms = new Set(values.flatMap((v) => [v, ...encodedForms(v)]));
  const numbers = new Set(values.filter((v) => v.trim() !== "").map(Number));
  /** Values that hold a "/" or "&" themselves, as they are in an address. */
  const inParts = new RegExp(`(^|[/?#&=])(?:${[...forms].sort((a, b) => b.length - a.length).map(escaped).join("|")})(?=[/?#&]|$)`, "g");

  const isWhole = (text: string) => forms.has(text) || forms.has(text.trim());
  const parts = (text: string) => text.replace(inParts, `$1${SECRET_MASK}`).replace(PART, (all, before: string, part: string) => (decoded(part).some((d) => plain.has(d)) ? before + SECRET_MASK : all));
  const address = (text: string) => {
    const origin = ORIGIN.exec(text)?.[0] ?? "";
    return origin + parts(text.slice(origin.length));
  };
  const json = (text: string): string | null => {
    try {
      JSON.parse(text);
    } catch {
      return null;
    }
    return text.replace(JSON_VALUE, (token, at: number) => {
      if (!token.startsWith('"')) return numbers.has(Number(token)) ? `"${SECRET_MASK}"` : token;
      let next = at + token.length;
      while (/\s/.test(text.charAt(next))) next++;
      if (text[next] === ":") return token;
      const value = JSON.parse(token) as string;
      const hidden = hideText(value);
      return hidden === value ? token : JSON.stringify(hidden);
    });
  };
  const hideText = (text: string): string => {
    if (isWhole(text)) return SECRET_MASK;
    if (/^\s*[[{"]/.test(text)) return json(text) ?? text;
    if (ADDRESS.test(text)) return address(text);
    return FORM.test(text) ? parts(text) : text;
  };
  const header = (text: string): string => {
    const hidden = hideText(text);
    if (hidden !== text) return hidden;
    const [, scheme, rest] = /^(\s*[\w-]+\s+)(\S+)\s*$/.exec(text) ?? [];
    if (scheme && isWhole(rest)) return scheme + SECRET_MASK;
    if (/^\s*basic\s/i.test(text)) {
      try {
        const pair = new TextDecoder().decode(Uint8Array.from(atob(rest), (c) => c.charCodeAt(0)));
        const colon = pair.indexOf(":");
        if (plain.has(pair.slice(0, colon)) || plain.has(pair.slice(colon + 1))) return scheme + SECRET_MASK;
      } catch {
        // Not Base64, so there is no pair in it.
      }
    }
    // Cookies, and parameters such as those of Content-Disposition.
    return text.replace(/([;,]\s*|^\s*)([^=;,\s]+=)("?)([^;,"]*)\3/g, (all, before: string, name: string, quote: string, value: string) =>
      isWhole(value) || decoded(value).some((d) => plain.has(d)) ? `${before}${name}${quote}${SECRET_MASK}${quote}` : all,
    );
  };

  const walk = (value: unknown, field: string): unknown => {
    if (LEFT.has(field)) return value;
    if (typeof value === "string" && ADDRESSES.has(field) && !isWhole(value)) return address(value);
    if (typeof value === "string") return MESSAGES.has(field) && !isWhole(value) ? value.replace(/[a-z][\w+.-]*:\/\/[^\s)"'<>]+/gi, address) : hideText(value);
    if (Array.isArray(value)) return /headers$/i.test(field) ? value.map((h: unknown) => (Array.isArray(h) && typeof h[1] === "string" ? [h[0], header(h[1])] : h)) : value.map((v) => walk(v, field));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, k)]));
    return value;
  };
  return <T,>(data: T) => walk(data, "") as T;
}

/** What hides these values in an answer or the output of a script, or null when there is nothing to hide. */
export function unsavedHider(values: readonly (string | undefined)[]): (<T>(data: T) => T) | null {
  const hidden = [...new Set(values.filter((v): v is string => typeof v === "string" && v !== ""))];
  if (!hidden.length) return null;
  const short = hidden.filter((v) => v.length < MIN_SECRET_LENGTH);
  const long = withEncodedForms(usableSecrets(hidden));
  const whole = short.length ? wholeHider(short) : null;
  // The short ones first: a long one can leave a bare mask in the place of a number, which is no JSON any more.
  return <T,>(data: T) => {
    const once = whole ? whole(data) : data;
    return long.length ? redactRunForStorage(once, long, []) : once;
  };
}
