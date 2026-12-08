/**
 * Copy formatters and syntax-highlighted Rich HTML generation for Request and Response code views.
 */
import { prettyBody } from "./format";
import { formatGraphql } from "./graphqlFormat";
import { formatJson, hasJsonComments, minifyJson } from "./jsonFormat";

export type CopyLanguage = "json" | "graphql" | "xml" | "html" | "text";

export type CopyFormatId =
  | "formatted"
  | "raw"
  | "minified"
  | "rich_html"
  | "markdown"
  | "escaped"
  | "resolved"
  | "graphql_payload";

export interface CopyResult {
  text: string;
  html?: string;
  toastMessage: string;
}

export interface CopyOption {
  id: CopyFormatId;
  label: string;
  hint?: string;
  title?: string;
  disabled?: boolean;
  separated?: boolean;
  run: () => CopyResult | null;
}

export interface HighlightPalette {
  bg: string;
  text: string;
  property: string;
  string: string;
  number: string;
  punct: string;
  keyword: string;
  comment: string;
  className: string;
  placeholderFg: string;
  placeholderBg: string;
}

export interface CopyPayload {
  raw: string;
  language: CopyLanguage;
  contentType?: string;
  resolveVariables?: () => { text: string; hasPlaceholders: boolean; hasSecrets: boolean };
  buildGraphqlPayload?: () => { json: string | null; error?: string };
}

export const DARK_PALETTE: HighlightPalette = {
  bg: "#010409",
  text: "#e6edf3",
  property: "#7ee787",
  string: "#a5d6ff",
  number: "#79c0ff",
  punct: "#e6edf3",
  keyword: "#ff7b72",
  comment: "#8b949e",
  className: "#ffa657",
  placeholderFg: "#ffa657",
  placeholderBg: "rgba(255, 166, 87, 0.12)",
};

export const LIGHT_PALETTE: HighlightPalette = {
  bg: "#dde3ea",
  text: "#18212b",
  property: "#116329",
  string: "#0a3069",
  number: "#0550ae",
  punct: "#18212b",
  keyword: "#b31d28",
  comment: "#586575",
  className: "#953800",
  placeholderFg: "#9a4a00",
  placeholderBg: "rgba(154, 74, 0, 0.08)",
};

/** Reads the active theme's syntax tokens from `:root`, falling back to the matching dark or Mist light palette. */
export function readActivePalette(): HighlightPalette {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") {
    return DARK_PALETTE;
  }
  const root = document.documentElement;
  const theme = root.getAttribute("data-theme");
  const prefersLight =
    theme === "light" ||
    (theme !== "dark" && typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: light)").matches);
  const fallback = prefersLight ? LIGHT_PALETTE : DARK_PALETTE;
  const style = getComputedStyle(root);
  const read = (token: string, def: string) => style.getPropertyValue(token).trim() || def;
  return {
    bg: read("--bg-inset", fallback.bg),
    text: read("--text", fallback.text),
    property: read("--syn-property", fallback.property),
    string: read("--syn-string", fallback.string),
    number: read("--syn-number", fallback.number),
    punct: read("--syn-punct", fallback.punct),
    keyword: read("--syn-keyword", fallback.keyword),
    comment: read("--syn-comment", fallback.comment),
    className: read("--syn-class", fallback.className),
    placeholderFg: read("--placeholder-fg", fallback.placeholderFg),
    placeholderBg: read("--placeholder-bg", fallback.placeholderBg),
  };
}

export function detectCopyLanguage(contentType?: string, body?: string): CopyLanguage {
  const ct = contentType ?? "";
  if (/json/i.test(ct)) return "json";
  if (/graphql/i.test(ct)) return "graphql";
  if (/html/i.test(ct)) return "html";
  if (/xml/i.test(ct)) return "xml";
  if (body && prettyBody(body).isJson) return "json";
  return "text";
}

export function formatCopyText(raw: string, language: CopyLanguage): string | null {
  if (language === "json") {
    const formatted = formatJson(raw);
    if (formatted !== null) return formatted;
    if (!hasJsonComments(raw)) {
      const p = prettyBody(raw);
      if (p.isJson) return p.text;
    }
    return null;
  }
  if (language === "graphql") return formatGraphql(raw);
  const p = prettyBody(raw);
  return p.isJson ? p.text : null;
}

export function markdownFenceLanguage(language: CopyLanguage, contentType?: string, raw?: string): string {
  if (language === "json" || (raw && prettyBody(raw).isJson)) return "json";
  if (language === "graphql") return "graphql";
  if (language === "html") return "html";
  if (language === "xml") return "xml";
  if (contentType && /ya?ml/i.test(contentType)) return "yaml";
  return "";
}

export function formatMarkdownCodeBlock(text: string, fenceLang: string): string {
  let maxTicks = 0;
  for (const m of text.matchAll(/`+/g)) {
    if (m[0].length > maxTicks) maxTicks = m[0].length;
  }
  const fence = "`".repeat(Math.max(3, maxTicks + 1));
  return `${fence}${fenceLang}\n${text}\n${fence}`;
}

function safeJsonMinify(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    return JSON.stringify(JSON.parse(trimmed));
  } catch {
    return null;
  }
}

export function formatEscapedJsonString(raw: string, language: CopyLanguage): string {
  const isJsonLike = language === "json" || prettyBody(raw).isJson;
  if (isJsonLike) {
    const compact = minifyJson(raw) ?? safeJsonMinify(raw);
    return JSON.stringify(compact ?? raw);
  }
  return JSON.stringify(raw);
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function span(color: string, content: string, italic = false): string {
  return `<span style="color:${color};${italic ? "font-style:italic;" : ""}">${content}</span>`;
}

function renderWithPlaceholders(text: string, baseColor: string | null, p: HighlightPalette): string {
  const re = /\{\{[^{}\n]*\}\}/g;
  let out = "";
  let last = 0;
  for (const m of text.matchAll(re)) {
    const idx = m.index ?? 0;
    if (idx > last) {
      const chunk = escapeHtml(text.slice(last, idx));
      out += baseColor ? span(baseColor, chunk) : chunk;
    }
    out += `<span style="color:${p.placeholderFg};background-color:${p.placeholderBg};border-radius:3px;padding:0 2px;">${escapeHtml(m[0])}</span>`;
    last = idx + m[0].length;
  }
  if (last < text.length) {
    const tail = escapeHtml(text.slice(last));
    out += baseColor ? span(baseColor, tail) : tail;
  }
  return out;
}

function skipWsAndComments(text: string, from: number): number {
  let i = from;
  while (i < text.length) {
    const ch = text[i];
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      i += 1;
    } else if (ch === "/" && text[i + 1] === "/") {
      const nl = text.indexOf("\n", i + 2);
      i = nl === -1 ? text.length : nl + 1;
    } else if (ch === "/" && text[i + 1] === "*") {
      const close = text.indexOf("*/", i + 2);
      i = close === -1 ? text.length : close + 2;
    } else {
      break;
    }
  }
  return i;
}

function highlightJsonHtml(text: string, p: HighlightPalette): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "/" && text[i + 1] === "/") {
      const nl = text.indexOf("\n", i + 2);
      const end = nl === -1 ? text.length : nl;
      out += span(p.comment, escapeHtml(text.slice(i, end)), true);
      i = end;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const close = text.indexOf("*/", i + 2);
      const end = close === -1 ? text.length : close + 2;
      out += span(p.comment, escapeHtml(text.slice(i, end)), true);
      i = end;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"' && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1;
      const end = text[j] === '"' ? j + 1 : j;
      const after = skipWsAndComments(text, end);
      const isKey = text[after] === ":";
      out += renderWithPlaceholders(text.slice(i, end), isKey ? p.property : p.string, p);
      i = end;
      continue;
    }
    if (ch === "{" && text[i + 1] === "{") {
      const close = text.indexOf("}}", i + 2);
      const inner = close === -1 ? "" : text.slice(i + 2, close);
      if (close !== -1 && !/[{}\n]/.test(inner)) {
        out += renderWithPlaceholders(text.slice(i, close + 2), null, p);
        i = close + 2;
        continue;
      }
    }
    if ("{}[],:".includes(ch)) {
      out += span(p.punct, escapeHtml(ch));
      i += 1;
      continue;
    }
    const numMatch = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(i));
    if (numMatch && (i === 0 || /[\s[:,{\]]/.test(text[i - 1]))) {
      out += span(p.number, escapeHtml(numMatch[0]));
      i += numMatch[0].length;
      continue;
    }
    const litMatch = /^(?:true|false|null)(?![A-Za-z0-9_$])/.exec(text.slice(i));
    if (litMatch && (i === 0 || /[\s[:,{\]]/.test(text[i - 1]))) {
      out += span(p.number, escapeHtml(litMatch[0]));
      i += litMatch[0].length;
      continue;
    }
    let next = i + 1;
    while (next < text.length && !'"/{}[],:-0123456789tfn'.includes(text[next])) next += 1;
    out += escapeHtml(text.slice(i, next));
    i = next;
  }
  return out;
}

const GQL_KEYWORDS = new Set([
  "query",
  "mutation",
  "subscription",
  "fragment",
  "on",
  "extend",
  "schema",
  "type",
  "interface",
  "union",
  "enum",
  "input",
  "scalar",
  "directive",
  "implements",
  "repeatable",
]);

function highlightGraphqlHtml(text: string, p: HighlightPalette): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "#") {
      const nl = text.indexOf("\n", i + 1);
      const end = nl === -1 ? text.length : nl;
      out += span(p.comment, escapeHtml(text.slice(i, end)), true);
      i = end;
      continue;
    }
    if (text.startsWith('"""', i)) {
      let end = i + 3;
      while (end < text.length && !(text.startsWith('"""', end) && text[end - 1] !== "\\")) end += 1;
      end = Math.min(text.length, end + 3);
      out += renderWithPlaceholders(text.slice(i, end), p.string, p);
      i = end;
      continue;
    }
    if (ch === '"') {
      let end = i + 1;
      while (end < text.length && text[end] !== '"' && text[end] !== "\n") end += text[end] === "\\" ? 2 : 1;
      if (text[end] === '"') end += 1;
      out += renderWithPlaceholders(text.slice(i, end), p.string, p);
      i = end;
      continue;
    }
    if (ch === "{" && text[i + 1] === "{") {
      const close = text.indexOf("}}", i + 2);
      const inner = close === -1 ? "" : text.slice(i + 2, close);
      if (close !== -1 && !/[{}\n]/.test(inner)) {
        out += renderWithPlaceholders(text.slice(i, close + 2), null, p);
        i = close + 2;
        continue;
      }
    }
    if (ch === "$" || ch === "@") {
      const m = /^[$@][A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i));
      if (m) {
        out += span(ch === "$" ? p.number : p.keyword, escapeHtml(m[0]));
        i += m[0].length;
        continue;
      }
    }
    const wordMatch = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i));
    if (wordMatch) {
      const w = wordMatch[0];
      const end = i + w.length;
      if (GQL_KEYWORDS.has(w)) out += span(p.keyword, escapeHtml(w));
      else if (w === "true" || w === "false" || w === "null") out += span(p.number, escapeHtml(w));
      else if (/^[A-Z]/.test(w)) out += span(p.className, escapeHtml(w));
      else if (/^\s*:/.test(text.slice(end))) out += span(p.property, escapeHtml(w));
      else out += escapeHtml(w);
      i = end;
      continue;
    }
    const numMatch = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(i));
    if (numMatch) {
      out += span(p.number, escapeHtml(numMatch[0]));
      i += numMatch[0].length;
      continue;
    }
    if ("{}[]():=!".includes(ch)) {
      out += span(p.punct, escapeHtml(ch));
      i += 1;
      continue;
    }
    out += escapeHtml(ch);
    i += 1;
  }
  return out;
}

function highlightMarkupTag(tagText: string, p: HighlightPalette): string {
  let out = "";
  let i = 0;
  const open = /^<\/?[A-Za-z_][\w:.-]*/.exec(tagText);
  if (open) {
    const prefixLen = tagText.startsWith("</") ? 2 : 1;
    out += span(p.punct, escapeHtml(tagText.slice(0, prefixLen)));
    out += span(p.keyword, escapeHtml(open[0].slice(prefixLen)));
    i = open[0].length;
  }
  while (i < tagText.length) {
    const ch = tagText[i];
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < tagText.length && tagText[j] !== ch) j += 1;
      if (tagText[j] === ch) j += 1;
      out += renderWithPlaceholders(tagText.slice(i, j), p.string, p);
      i = j;
      continue;
    }
    if (tagText.startsWith("/>", i)) {
      out += span(p.punct, "/&gt;");
      i += 2;
      continue;
    }
    if (ch === ">" || ch === "=") {
      out += span(p.punct, escapeHtml(ch));
      i += 1;
      continue;
    }
    const attr = /^[A-Za-z_:][\w:.-]*(?=\s*=)/.exec(tagText.slice(i));
    if (attr) {
      out += span(p.property, escapeHtml(attr[0]));
      i += attr[0].length;
      continue;
    }
    out += escapeHtml(ch);
    i += 1;
  }
  return out;
}

function highlightXmlHtml(text: string, p: HighlightPalette): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (text.startsWith("<!--", i)) {
      const close = text.indexOf("-->", i + 4);
      const end = close === -1 ? text.length : close + 3;
      out += span(p.comment, escapeHtml(text.slice(i, end)), true);
      i = end;
      continue;
    }
    if (text[i] === "<" && /^<\/?[A-Za-z_!]/.test(text.slice(i))) {
      let j = i + 1;
      let quote: string | null = null;
      while (j < text.length) {
        const c = text[j];
        if (quote) {
          if (c === quote) quote = null;
        } else if (c === '"' || c === "'") {
          quote = c;
        } else if (c === ">") {
          j += 1;
          break;
        }
        j += 1;
      }
      out += highlightMarkupTag(text.slice(i, j), p);
      i = j;
      continue;
    }
    let next = text.indexOf("<", i + 1);
    if (next === -1) next = text.length;
    out += renderWithPlaceholders(text.slice(i, next), null, p);
    i = next;
  }
  return out;
}

/**
 * Formats code into an inline-styled `<pre>` HTML snippet using the active theme's syntax tokens
 * for pasting with syntax highlighting into rich-text editors (Slack, Notion, Docs, Confluence).
 */
export function highlightToHtml(text: string, language: CopyLanguage, palette: HighlightPalette = readActivePalette()): string {
  const effectiveLang: CopyLanguage = language === "text" && prettyBody(text).isJson ? "json" : language;
  let inner: string;
  if (effectiveLang === "json") inner = highlightJsonHtml(text, palette);
  else if (effectiveLang === "graphql") inner = highlightGraphqlHtml(text, palette);
  else if (effectiveLang === "xml" || effectiveLang === "html") inner = highlightXmlHtml(text, palette);
  else inner = renderWithPlaceholders(text, null, palette);
  return `<pre style="margin:0;padding:10px 12px;border-radius:6px;background-color:${palette.bg};color:${palette.text};font-family:'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.55;white-space:pre;overflow-x:auto;">${inner}</pre>`;
}

/** What the primary left half of `[ Copy | ▾ ]` copies: formatted when valid, raw otherwise. */
export function primaryCopyResult(payload: CopyPayload): CopyResult {
  const formatted = formatCopyText(payload.raw, payload.language);
  if (formatted !== null) {
    return {
      text: formatted,
      toastMessage: payload.language === "graphql" ? "Copied formatted GraphQL" : "Copied formatted JSON",
    };
  }
  return {
    text: payload.raw,
    toastMessage: "Copied body",
  };
}

/** Builds all copy menu options applicable to the current Request or Response code view. */
export function buildCopyOptions(payload: CopyPayload): CopyOption[] {
  const formatted = formatCopyText(payload.raw, payload.language);
  const isJsonLike = payload.language === "json" || prettyBody(payload.raw).isJson;
  const minified = isJsonLike ? minifyJson(payload.raw) ?? safeJsonMinify(payload.raw) : null;
  const displayText = formatted ?? payload.raw;
  const fenceLang = markdownFenceLanguage(payload.language, payload.contentType, payload.raw);

  const options: CopyOption[] = [];

  if (payload.language === "json" || payload.language === "graphql" || formatted !== null) {
    options.push({
      id: "formatted",
      label: "Copy formatted",
      hint: "Default",
      disabled: formatted === null,
      title:
        formatted === null
          ? payload.language === "json" && hasJsonComments(payload.raw)
            ? "Remove comments to format"
            : "Body cannot be formatted"
          : "Pretty-printed",
      run: () =>
        formatted !== null
          ? {
              text: formatted,
              toastMessage: payload.language === "graphql" ? "Copied formatted GraphQL" : "Copied formatted JSON",
            }
          : null,
    });
  }

  options.push({
    id: "raw",
    label: "Copy raw",
    title: "Copy exact text as-is",
    run: () => ({ text: payload.raw, toastMessage: "Copied raw body" }),
  });

  if (isJsonLike) {
    options.push({
      id: "minified",
      label: "Copy minified",
      disabled: minified === null,
      title: minified === null ? "Body is not valid JSON" : "Single-line JSON",
      run: () => (minified !== null ? { text: minified, toastMessage: "Copied minified JSON" } : null),
    });
  }

  options.push({
    id: "rich_html",
    label: "Copy with syntax highlighting",
    separated: true,
    title: "Rich HTML matching the active theme, with plain text fallback",
    run: () => ({
      text: displayText,
      html: highlightToHtml(displayText, payload.language),
      toastMessage: "Copied with syntax highlighting",
    }),
  });

  options.push({
    id: "markdown",
    label: "Copy as Markdown",
    hint: fenceLang ? `\`\`\`${fenceLang}` : "```",
    title: "Fenced Markdown code block",
    run: () => ({
      text: formatMarkdownCodeBlock(displayText, fenceLang),
      toastMessage: "Copied as Markdown",
    }),
  });

  options.push({
    id: "escaped",
    label: "Copy as escaped JSON string",
    title: "Double-encoded JSON string literal",
    run: () => ({
      text: formatEscapedJsonString(payload.raw, payload.language),
      toastMessage: "Copied as escaped JSON string",
    }),
  });

  if (payload.resolveVariables) {
    const resolved = payload.resolveVariables();
    options.push({
      id: "resolved",
      label: "Copy with {{variables}} resolved",
      separated: true,
      disabled: !resolved.hasPlaceholders,
      title: resolved.hasPlaceholders ? "Substitutes active variables (secrets stay masked)" : "No {{variables}} in body",
      run: () => ({
        text: resolved.text,
        toastMessage: resolved.hasSecrets ? "Copied with variables resolved (secrets masked)" : "Copied with variables resolved",
      }),
    });
  }

  if (payload.buildGraphqlPayload) {
    const gql = payload.buildGraphqlPayload();
    options.push({
      id: "graphql_payload",
      label: "Copy GraphQL HTTP payload",
      separated: !payload.resolveVariables,
      disabled: gql.json === null,
      title: gql.error ?? "Combined { query, variables, operationName } JSON envelope",
      run: () => (gql.json !== null ? { text: gql.json, toastMessage: "Copied GraphQL HTTP payload" } : null),
    });
  }

  return options;
}

/** Writes plain text or Rich HTML (`text/html` + `text/plain` fallback) to the system clipboard. */
export async function writeClipboard(result: { text: string; html?: string }): Promise<boolean> {
  const clip = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
  if (!clip) return false;
  if (result.html && typeof ClipboardItem !== "undefined" && typeof Blob !== "undefined" && typeof clip.write === "function") {
    try {
      await clip.write([
        new ClipboardItem({
          "text/html": new Blob([result.html], { type: "text/html" }),
          "text/plain": new Blob([result.text], { type: "text/plain" }),
        }),
      ]);
      return true;
    } catch {
      // Fall through to plain-text writeText.
    }
  }
  if (typeof clip.writeText === "function") {
    await clip.writeText(result.text);
    return true;
  }
  return false;
}
