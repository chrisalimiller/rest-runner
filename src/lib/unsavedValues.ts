import { MIN_SECRET_LENGTH, redactRunForStorage, usableSecrets, withEncodedForms } from "./redactStorage";
import { encodedForms, SECRET_MASK } from "./secrets";

/**
 * Takes the values of columns marked "Do not save its values" out of what a run stores. The setting decides, not the
 * length. A long value is masked wherever it is found. A short one, such as "7", is also part of ordinary text, so it is
 * masked only where it is a whole value: of JSON, a header, a query or form field, or a part of a path, as is or encoded.
 */

/** Words the app or the server's protocol wrote, names, and bytes. */
const LEFT = new Set(["status", "statusText", "method", "kind", "sentAt", "certificate", "bodyBase64", "unfilledPlaceholders", "credentialHeaders", "ruleId", "label"]);
/** Maps whose keys are user-chosen variable names, never structural fields. */
const VARS_MAP = new Set(["vars", "scriptVars"]);
/** An address as it was filled in, so it can still have a space in it. */
const ADDRESSES = new Set(["url", "finalUrl"]);
/** Our own words, with an address somewhere in them. */
const MESSAGES = new Set(["error", "detail", "logs"]);
const JSON_VALUE = /"[^"\\]*(?:\\.[^"\\]*)*"|-?\d[\d.eE+-]*|\b(?:true|false)\b/g;
const JSON_NUMBER = /^\s*-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?\s*$/;
const ADDRESS = /^\s*(?:[a-z][\w+.-]*:\/\/[^\s/?#]*)?(?=[/?#])\S*\s*$/i;
const ORIGIN = /^\s*[a-z][\w+.-]*:\/\/[^/?#]*/i;
const FORM = /^[^\s=&]+=[^\s&]*(?:&[^\s&]*)*$/;
const PART = /(^|[/?#&=])([^/?#&=]+)(?=[/?#&]|$)/g;
const MULTIPART = /^--[^\r\n]+\r?\n/;

function decoded(part: string): string[] {
  try {
    return [decodeURIComponent(part), decodeURIComponent(part.replaceAll("+", " "))];
  } catch {
    return [];
  }
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function wholeHider(short: readonly string[], all: readonly string[], long: readonly string[]): <T>(data: T) => T {
  const plain = new Set(short);
  const allPlain = new Set(all);
  const forms = new Set(short.flatMap((v) => [v, ...encodedForms(v)]));
  const numbers = new Set(all.filter((v) => JSON_NUMBER.test(v)).map(Number));
  const booleans = new Set(all.map((v) => v.trim()).filter((v) => v === "true" || v === "false"));
  const hasShort = short.length > 0;
  /** Values that hold a "/" or "&" themselves, as they are in an address. */
  const inParts = hasShort ? new RegExp(`(^|[/?#&=])(?:${[...forms].sort((a, b) => b.length - a.length).map(escaped).join("|")})(?=[/?#&]|$)`, "g") : null;
  const longSet = long.length > 0 ? long : null;

  const isWhole = (text: string) => hasShort && (forms.has(text) || forms.has(text.trim()));
  const parts = (text: string) =>
    inParts ? text.replace(inParts, `$1${SECRET_MASK}`).replace(PART, (allMatch, before: string, part: string) => (decoded(part).some((d) => plain.has(d)) ? before + SECRET_MASK : allMatch)) : text;
  const address = (text: string) => {
    const origin = ORIGIN.exec(text)?.[0] ?? "";
    return origin + parts(text.slice(origin.length));
  };
  const xml = (text: string): string =>
    text
      .replace(/>([^<]+)</g, (allMatch, inner: string) => (isWhole(inner) ? `>${SECRET_MASK}<` : allMatch))
      .replace(/(\s[^\s=/>]+=\s*)(["'])([^"']*)\2/g, (allMatch, before: string, quote: string, value: string) => (isWhole(value) ? `${before}${quote}${SECRET_MASK}${quote}` : allMatch));
  const multipart = (text: string): string =>
    text.replace(/(\r?\n\r?\n)([\s\S]*?)(?=\r?\n--)/g, (allMatch, sep: string, body: string) => {
      const hidden = hideText(body);
      return hidden === body ? allMatch : sep + hidden;
    });
  const json = (text: string): string | null => {
    try {
      JSON.parse(text);
    } catch {
      return null;
    }
    return text.replace(JSON_VALUE, (token, at: number) => {
      if (!token.startsWith('"')) {
        if (token === "true" || token === "false") return booleans.has(token) ? `"${SECRET_MASK}"` : token;
        if (numbers.has(Number(token)) || (longSet && longSet.some((s) => token.includes(s)))) return `"${SECRET_MASK}"`;
        return token;
      }
      if (!hasShort) return token;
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
    if (!hasShort) return text;
    if (/^\s*</.test(text)) return xml(text);
    if (MULTIPART.test(text)) return multipart(text);
    if (ADDRESS.test(text)) return address(text);
    return FORM.test(text) ? parts(text) : text;
  };
  const header = (text: string): string => {
    const hidden = hideText(text);
    if (hidden !== text) return hidden;
    const [, scheme, rest] = /^(\s*[\w-]+\s+)(.+?)\s*$/.exec(text) ?? [];
    if (scheme && isWhole(rest)) return scheme + SECRET_MASK;
    if (scheme && /^\s*basic\s/i.test(text)) {
      try {
        const pair = new TextDecoder().decode(Uint8Array.from(atob(rest), (c) => c.charCodeAt(0)));
        const colon = pair.indexOf(":");
        if (colon >= 0 && (allPlain.has(pair.slice(0, colon)) || allPlain.has(pair.slice(colon + 1)))) return scheme + SECRET_MASK;
      } catch {
        // Not Base64, so there is no pair in it.
      }
    }
    if (!hasShort) return text;
    // Cookies, and parameters such as those of Content-Disposition.
    return text.replace(/([;,]\s*|^\s*)([^=;,\s]+=)(?:"([^"]*)"|([^;]*))/g, (allMatch, before: string, name: string, quoted: string | undefined, bare: string | undefined) => {
      const value = quoted ?? bare ?? "";
      if (!isWhole(value) && !decoded(value).some((d) => plain.has(d))) return allMatch;
      return quoted !== undefined ? `${before}${name}"${SECRET_MASK}"` : `${before}${name}${SECRET_MASK}`;
    });
  };

  const walk = (value: unknown, field: string): unknown => {
    if (LEFT.has(field)) return value;
    if (typeof value === "string" && ADDRESSES.has(field) && !isWhole(value)) return address(value);
    if (typeof value === "string") return MESSAGES.has(field) && !isWhole(value) ? value.replace(/[a-z][\w+.-]*:\/\/[^\s)"'<>]+/gi, address) : hideText(value);
    if (Array.isArray(value)) return /headers$/i.test(field) ? value.map((h: unknown) => (Array.isArray(h) && typeof h[1] === "string" ? [h[0], header(h[1])] : h)) : value.map((v) => walk(v, field));
    if (value && typeof value === "object") {
      const isVars = VARS_MAP.has(field);
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, isVars ? "" : k)]));
    }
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
  const whole = wholeHider(short, hidden, long);
  // Structure-aware pass first: numbers, booleans and Basic auth stay valid JSON and masked at every length.
  return <T,>(data: T) => {
    const once = whole(data);
    return long.length ? redactRunForStorage(once, long, []) : once;
  };
}
