/**
 * CSV and XML bodies read as data, so `$.path` reads them the same way it reads JSON. Pure: no DOMParser.
 * The mapping is documented in docs/tools.md ("CSV and XML responses"); keep the two in step.
 *
 * CSV: a list with one record per row, keyed by the header row (`$[0].name`). With `header=absent` in the
 * Content-Type, each row is a list of cells (`$[0][1]`). Cells stay text.
 *
 * XML: `{ <root>: value }`. An element with only text is that text; any other element is a record of
 * `@attribute`s, child elements by name (a name that repeats becomes a list, in document order) and `#text`.
 * Names drop their namespace prefix, and xmlns declarations are left out. Text is trimmed and stays text.
 */

export type DataRead = { ok: true; value: unknown } | { ok: false; message: string };

/** Sets a key as an own property, so a name such as `__proto__` is data and not the object's prototype. */
function put(record: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(record, key, { value, enumerable: true, writable: true, configurable: true });
}

const has = (record: Record<string, unknown>, key: string) => Object.prototype.hasOwnProperty.call(record, key);

// ---- CSV ----

const DELIMITERS = [",", "\t", ";", "|"];

/** The delimiter the first line uses most outside quotes; comma when it has none. */
function detectDelimiter(text: string): string {
  const counts = new Map(DELIMITERS.map((d) => [d, 0]));
  let quoted = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === "\n" || ch === "\r")) break;
    else if (!quoted && counts.has(ch)) counts.set(ch, counts.get(ch)! + 1);
  }
  let best = ",";
  for (const d of DELIMITERS) if (counts.get(d)! > counts.get(best)!) best = d;
  return best;
}

/** RFC 4180 records: quotes around a cell allow the delimiter, line breaks and "" (one quote) inside it. Blank lines are skipped. */
function csvRecords(text: string, delimiter: string): string[][] | string {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let cellStarted = false;
  const endRow = () => {
    row.push(cell);
    if (row.length > 1 || row[0] !== "") rows.push(row);
    row = [];
    cell = "";
    cellStarted = false;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && !cellStarted) {
      quoted = true;
      cellStarted = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = "";
      cellStarted = false;
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else {
      cell += ch;
      cellStarted = true;
    }
  }
  if (quoted) return "a quoted value is never closed";
  if (cellStarted || row.length > 0) endRow();
  return rows;
}

/** Header names made usable as keys: trimmed, an empty one named by its column, a repeated one numbered. */
function headerKeys(header: string[]): string[] {
  const seen = new Set<string>();
  return header.map((h, i) => {
    let key = h.trim() || `column${i + 1}`;
    for (let n = 2; seen.has(key); n++) key = `${h.trim() || `column${i + 1}`}_${n}`;
    seen.add(key);
    return key;
  });
}

/** A CSV or TSV body as data. `contentType` picks tab for TSV and says whether there is a header row (`header=absent`). */
export function parseCsv(text: string, contentType = ""): DataRead {
  const body = text.replace(/^﻿/, "");
  const mime = contentType.split(";")[0].trim().toLowerCase();
  const delimiter = mime === "text/tab-separated-values" ? "\t" : detectDelimiter(body);
  const rows = csvRecords(body, delimiter);
  if (typeof rows === "string") return { ok: false, message: rows };
  if (/;\s*header\s*=\s*"?absent/i.test(contentType)) return { ok: true, value: rows };
  const [header = [], ...data] = rows;
  const keys = headerKeys(header);
  const value = data.map((cells) => {
    const record: Record<string, unknown> = {};
    cells.forEach((cell, i) => put(record, keys[i] ?? `column${i + 1}`, cell));
    // A short row still has every column, so a table lines up.
    for (const k of keys) if (!has(record, k)) put(record, k, "");
    return record;
  });
  return { ok: true, value };
}

// ---- XML ----

interface XmlElement {
  qname: string;
  record: Record<string, unknown>;
  text: string;
  hasChildren: boolean;
}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

/** The five XML entities and character references decoded. Anything else (an entity from a DTD) stays as written. */
function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);/g, (whole, name: string) => {
    if (name[0] !== "#") return ENTITIES[name] ?? whole;
    const code = name[1] === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

const localName = (qname: string) => qname.slice(qname.indexOf(":") + 1);

const NAME = /[A-Za-z_:\u00C0-\uFFFF][\w.\-:\u00B7-\uFFFF]*/y;

/** The value an element stands for once it closes: its text, or a record of attributes, children and text. */
function elementValue(el: XmlElement): unknown {
  const text = el.text.trim();
  if (!el.hasChildren && Object.keys(el.record).length === 0) return text;
  if (text !== "") put(el.record, "#text", text);
  return el.record;
}

/** Adds a child to its parent's record; the second child of a name turns that key into a list. */
function addChild(parent: XmlElement, name: string, value: unknown): void {
  parent.hasChildren = true;
  if (!has(parent.record, name)) return put(parent.record, name, value);
  const current = parent.record[name];
  if (Array.isArray(current)) current.push(value);
  else put(parent.record, name, [current, value]);
}

/** An XML body as data (see the top of this file). A body that is not well-formed XML gives a message, never a throw. */
export function parseXml(text: string): DataRead {
  const src = text.replace(/^﻿/, "");
  const stack: XmlElement[] = [];
  let root: { name: string; value: unknown } | null = null;
  let i = 0;
  const fail = (message: string): DataRead => ({ ok: false, message: `line ${src.slice(0, i).split("\n").length}: ${message}` });
  const nameAt = (at: number): string | undefined => {
    NAME.lastIndex = at;
    return NAME.exec(src)?.[0];
  };
  /** Moves past `end`, or returns false when it never comes. */
  const skipPast = (end: string): boolean => {
    const at = src.indexOf(end, i);
    if (at < 0) return false;
    i = at + end.length;
    return true;
  };

  while (i < src.length) {
    if (src[i] !== "<") {
      const next = src.indexOf("<", i);
      const raw = src.slice(i, next < 0 ? src.length : next);
      if (stack.length > 0) stack[stack.length - 1].text += decodeEntities(raw);
      else if (raw.trim() !== "") return fail(root ? "text after the root element" : "text before the root element");
      i = next < 0 ? src.length : next;
      continue;
    }
    if (src.startsWith("<!--", i)) {
      if (!skipPast("-->")) return fail("a comment is never closed");
    } else if (src.startsWith("<![CDATA[", i)) {
      const start = i + 9;
      if (stack.length === 0) return fail("CDATA outside the root element");
      if (!skipPast("]]>")) return fail("a CDATA section is never closed");
      stack[stack.length - 1].text += src.slice(start, i - 3);
    } else if (src.startsWith("<?", i)) {
      if (!skipPast("?>")) return fail("a processing instruction is never closed");
    } else if (src.startsWith("<!DOCTYPE", i)) {
      // Skipped, internal subset and all. Nothing in it is fetched or expanded.
      let depth = 0;
      for (; i < src.length; i++) {
        if (src[i] === "[") depth++;
        else if (src[i] === "]") depth--;
        else if (src[i] === ">" && depth <= 0) break;
      }
      if (i >= src.length) return fail("the DOCTYPE is never closed");
      i++;
    } else if (src[i + 1] === "/") {
      const close = src.indexOf(">", i);
      if (close < 0) return fail("a closing tag is never finished");
      const name = src.slice(i + 2, close).trim();
      const open = stack.pop();
      if (!open) return fail(`</${name}> closes nothing`);
      if (open.qname !== name) return fail(`expected </${open.qname}>, found </${name}>`);
      i = close + 1;
      const value = elementValue(open);
      if (stack.length > 0) addChild(stack[stack.length - 1], localName(name), value);
      else root = { name: localName(name), value };
    } else {
      const qname = nameAt(i + 1);
      if (!qname) return fail("a < that does not start a tag");
      if (stack.length === 0 && root) return fail("a second root element");
      const el: XmlElement = { qname, record: {}, text: "", hasChildren: false };
      i += 1 + qname.length;
      let selfClosing = false;
      for (;;) {
        while (/\s/.test(src[i] ?? "")) i++;
        if (i >= src.length) return fail(`<${qname}> is never finished`);
        if (src.startsWith("/>", i)) {
          selfClosing = true;
          i += 2;
          break;
        }
        if (src[i] === ">") {
          i++;
          break;
        }
        const attr = nameAt(i);
        if (!attr) return fail(`unexpected "${src[i]}" in <${qname}>`);
        i += attr.length;
        while (/\s/.test(src[i] ?? "")) i++;
        if (src[i] !== "=") return fail(`attribute ${attr} in <${qname}> has no value`);
        i++;
        while (/\s/.test(src[i] ?? "")) i++;
        const quote = src[i];
        if (quote !== '"' && quote !== "'") return fail(`the value of ${attr} in <${qname}> is not in quotes`);
        const end = src.indexOf(quote, i + 1);
        if (end < 0) return fail(`the value of ${attr} in <${qname}> is never closed`);
        if (attr !== "xmlns" && !attr.startsWith("xmlns:")) put(el.record, `@${localName(attr)}`, decodeEntities(src.slice(i + 1, end)));
        i = end + 1;
      }
      if (!selfClosing) stack.push(el);
      else if (stack.length > 0) addChild(stack[stack.length - 1], localName(qname), elementValue(el));
      else root = { name: localName(qname), value: elementValue(el) };
    }
  }
  if (stack.length > 0) return fail(`the body ends before </${stack[stack.length - 1].qname}>`);
  if (!root) return fail("no root element");
  const value: Record<string, unknown> = {};
  put(value, root.name, root.value);
  return { ok: true, value };
}
