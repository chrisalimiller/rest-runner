import type { Collection, TreeNode } from "./collections";
import type { RunSummary } from "./run";
import type { TestRunSummary } from "./testing/testRun";
import type { TestSuite } from "./testing/types";
import type { HistoryEntry } from "./types";
import type { Flow, FlowRunSummary } from "./flows/types";
import type { Tool } from "./tools/types";
import { whenLabel } from "./earlierSends";
import { maskSentUrl } from "./requestSummary";
import { storedSecrets } from "./secrets";

/** Quick open (Ctrl/Cmd + K): one search over everything you can jump to. */

export type QuickKind = "command" | "request" | "example" | "history" | "batch-run" | "suite" | "case" | "test-run" | "flow" | "flow-run" | "tool";

export interface QuickItem {
  kind: QuickKind;
  /** The id to open: request, example, history entry, run, suite or case id. */
  id: string;
  /** For a case, the suite it belongs to. */
  parentId?: string;
  title: string;
  /** Shown muted after the title: folder path, URL, time and so on. */
  detail: string;
  method?: string;
  /** Pasted text a command was opened with (Import from cURL). */
  payload?: string;
  /** Extra words that find the item, for commands. */
  keywords?: string;
  /** For commands: keys to show at the right, as in shortcuts.ts ("Mod+Enter"). */
  shortcut?: string;
  /** Sort key for "most recent first" when there is no query (ISO time), if the item has one. */
  at?: string;
}

export const KIND_LABELS: Record<QuickKind, string> = {
  command: "Commands",
  request: "Requests",
  example: "Examples",
  history: "History",
  "batch-run": "Batch runs",
  suite: "Suites",
  case: "Test cases",
  "test-run": "Test runs",
  flow: "Flows",
  "flow-run": "Flow runs",
  tool: "Tools",
};

/** Group order, per mode: the mode you are in comes first. */
export const KIND_ORDER: Record<"requests" | "testing" | "flows" | "tools", QuickKind[]> = {
  requests: ["command", "request", "example", "history", "batch-run", "suite", "case", "test-run", "flow", "flow-run", "tool"],
  testing: ["command", "suite", "case", "test-run", "flow", "flow-run", "request", "example", "history", "batch-run", "tool"],
  tools: ["command", "tool", "request", "example", "history", "batch-run", "suite", "case", "test-run", "flow", "flow-run"],
  flows: ["command", "flow", "flow-run", "suite", "case", "test-run", "request", "example", "history", "batch-run", "tool"],
};

export const CURL_COMMAND_ID = "import-curl";
export const UPDATES_COMMAND_ID = "check-for-updates";
export const IMPORT_COMMAND_ID = "import";

/** A command matches when the query is inside its title or starts one of its keywords: "cu", "paste", "import" find it, "r" does not. */
function commandMatches(item: QuickItem, query: string): boolean {
  const q = query.toLowerCase().trim();
  if (q.length < 2) return false;
  return item.title.toLowerCase().includes(q) || (item.keywords ?? "").split(/\s+/).some((w) => w.startsWith(q));
}

/** Text typed after a leading ">" (commands-only mode, as in VS Code), or null when the query does not start with one. */
export function commandOnlyQuery(query: string): string | null {
  const q = query.trimStart();
  return q.startsWith(">") ? q.slice(1).trim() : null;
}

/**
 * Commands-only mode: all of them with nothing typed, else the ones whose title or keywords contain what was typed, best first.
 * A title match beats a keyword match, and a title that starts with it beats one that only contains it. Scattered letters
 * (">send" inside "Settings and about") do not count; only a short query (3 letters or fewer) may match as the initials of the title ("gt" for Go to Testing).
 */
function filterCommands(commands: QuickItem[], query: string): QuickItem[] {
  if (query === "") return commands;
  const q = query.toLowerCase().replace(/\s+/g, "");
  return commands
    .map((item, order) => {
      const title = item.title.toLowerCase().replace(/\s+/g, "");
      const words = (item.keywords ?? "").toLowerCase().split(/\s+/);
      let score = -Infinity;
      if (title.startsWith(q)) score = 100;
      else if (item.title.toLowerCase().split(/\s+/).some((w) => w.startsWith(q))) score = 90;
      else if (title.includes(q)) score = 70;
      else if (words.some((w) => w === q)) score = 60;
      else if (words.some((w) => w.startsWith(q))) score = 50;
      else if (q.length <= 3 && item.title.toLowerCase().split(/\s+/).map((w) => w[0]).join("").startsWith(q)) score = 10;
      else {
        // Several words (">env staging", ">density comfortable"): each must start a word of the title or a keyword.
        const tokens = query.toLowerCase().replace(/[:…]/g, " ").split(/\s+/).filter(Boolean);
        const titleWords = item.title.toLowerCase().replace(/[:…]/g, " ").split(/\s+/).filter(Boolean);
        if (tokens.length > 1 && tokens.every((t) => titleWords.some((w) => w.startsWith(t)) || words.some((w) => w.startsWith(t)))) {
          score = 40 + tokens.filter((t) => titleWords.some((w) => w.startsWith(t))).length;
        }
      }
      return { item, order, score };
    })
    .filter((x) => x.score > -Infinity)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((x) => x.item);
}

function walk(items: TreeNode[], path: string[], out: QuickItem[]) {
  for (const item of items) {
    if (item.kind === "folder") {
      walk(item.items, [...path, item.name], out);
      continue;
    }
    const r = item.request;
    out.push({ kind: "request", id: item.id, title: r.name, detail: path.join(" › "), method: r.method });
    for (const ex of item.examples) {
      out.push({ kind: "example", id: ex.id, title: ex.name, detail: [...path, r.name].join(" › "), method: ex.request.method });
    }
  }
}

export function collectionItems(collections: Collection[]): QuickItem[] {
  const out: QuickItem[] = [];
  for (const c of collections) walk(c.items, [c.name], out);
  return out;
}

function shortUrl(url: string): string {
  return url.replace(/^https?:\/\//, "");
}

/** The URL without its scheme, with %-escapes decoded so it reads as typed. */
export function readableUrl(url: string): string {
  const short = shortUrl(url);
  try {
    return decodeURIComponent(short);
  } catch {
    return short;
  }
}

export function historyItems(history: HistoryEntry[]): QuickItem[] {
  const secrets = storedSecrets();
  return history.map((h) => [h, maskSentUrl(h.url, h.def, secrets)] as const).map(([h, url]) => ({
    kind: "history",
    id: h.id,
    title: h.def?.name?.trim() || readableUrl(url) || "(no URL)",
    detail: [h.status ?? "ERR", whenLabel(h.sentAt), readableUrl(url)].filter(Boolean).join(" · "),
    method: h.method,
    at: h.sentAt,
  }));
}

export function batchRunItems(runs: RunSummary[]): QuickItem[] {
  return runs.map((r) => ({
    kind: "batch-run",
    id: r.id,
    title: r.requestName,
    detail: `${r.csvName} · ${r.passed}/${r.totalRows} passed`,
    method: r.method,
    at: r.startedAt,
  }));
}

export function suiteItems(suites: TestSuite[]): QuickItem[] {
  const out: QuickItem[] = [];
  for (const s of suites) {
    out.push({ kind: "suite", id: s.id, title: s.name || "(unnamed)", detail: `${s.cases.length} case${s.cases.length === 1 ? "" : "s"}` });
    for (const c of s.cases) out.push({ kind: "case", id: c.id, parentId: s.id, title: c.name, detail: s.name, method: c.request.method });
  }
  return out;
}

export function testRunItems(runs: TestRunSummary[]): QuickItem[] {
  return runs.map((r) => ({
    kind: "test-run",
    id: r.id,
    title: r.suiteName,
    detail: `${r.passed} passed${r.failed ? `, ${r.failed} failed` : ""}${r.csvName ? ` · ${r.csvName}` : ""}`,
    at: r.startedAt,
  }));
}

export function flowItems(flows: Flow[]): QuickItem[] {
  return flows.map((f) => {
    const steps = f.nodes.filter((n) => n.type !== "note" && n.type !== "start" && n.type !== "schedule").length;
    return { kind: "flow", id: f.id, title: f.name || "(unnamed)", detail: f.description || `${steps} step${steps === 1 ? "" : "s"}` };
  });
}

export function toolItems(tools: Tool[]): QuickItem[] {
  return tools.map((t) => ({ kind: "tool", id: t.id, title: t.name || "(unnamed)", detail: t.description || `${t.calls.length} call${t.calls.length === 1 ? "" : "s"}` }));
}

const FLOW_END: Record<FlowRunSummary["end"], string> = { passed: "passed", "passed-handled": "passed with handled failures", failed: "failed", cancelled: "stopped" };

export function flowRunItems(runs: FlowRunSummary[]): QuickItem[] {
  return runs.map((r) => ({
    kind: "flow-run",
    id: r.id,
    title: r.flowName,
    detail: `${r.broken ? "the app closed" : FLOW_END[r.end]} · ${r.passedSteps} passed${r.failedSteps ? `, ${r.failedSteps} failed` : ""}${r.trigger !== "manual" ? " · scheduled" : ""}`,
    at: r.startedAt,
  }));
}

const isWordStart = (text: string, i: number) => i === 0 || /[\s/›._\-:?&=]/.test(text[i - 1]) || (/[a-z]/.test(text[i - 1]) && /[A-Z]/.test(text[i]));

/**
 * Fuzzy match: every character of the query must appear in order. Higher is better;
 * null means no match. Runs of consecutive characters, matches at word starts, and
 * a match inside the title score higher.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.toLowerCase().replace(/\s+/g, "");
  if (q === "") return 0;
  const t = text.toLowerCase();
  const direct = t.indexOf(q);
  let score = 0;
  let ti = 0;
  let prev = -2;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found === -1) return null;
    score += 1;
    if (found === prev + 1) score += 3;
    if (isWordStart(text, found)) score += 2;
    prev = found;
    ti = found + 1;
  }
  if (direct !== -1) score += 10 + (direct === 0 ? 5 : 0);
  return score - text.length * 0.01;
}

export interface QuickGroup {
  kind: QuickKind;
  label: string;
  items: QuickItem[];
}

/** Scores an item: the title counts fully, the detail and method a bit less. */
function itemScore(query: string, item: QuickItem): number | null {
  const title = fuzzyScore(query, item.title);
  const full = fuzzyScore(query, `${item.method ?? ""} ${item.title} ${item.detail}`);
  if (title === null && full === null) return null;
  return Math.max(title !== null ? title + 5 : -Infinity, full ?? -Infinity);
}

/**
 * Matching items grouped by type in `order`, best first, at most `perGroup` each. With no query, recent items first.
 * Commands come after the other groups, unless the query names no request, example, run and so on
 * (no title contains it), then they come first. A query starting with ">" shows only commands, all of them.
 */
export function searchQuickOpen(items: QuickItem[], query: string, order: QuickKind[], perGroup = 6): QuickGroup[] {
  const commands = items.filter((i) => i.kind === "command");
  const onlyCommands = commandOnlyQuery(query);
  if (onlyCommands !== null) {
    const picked = filterCommands(commands, onlyCommands);
    return picked.length ? [{ kind: "command", label: KIND_LABELS.command, items: picked }] : [];
  }
  const q = query.trim();
  const groups: QuickGroup[] = [];
  for (const kind of order) {
    if (kind === "command") continue;
    const ofKind = items.filter((i) => i.kind === kind);
    let picked: QuickItem[];
    if (q === "") {
      picked = [...ofKind].sort((a, b) => (b.at ?? "").localeCompare(a.at ?? "")).slice(0, perGroup);
    } else {
      picked = ofKind
        .map((item) => ({ item, score: itemScore(q, item) }))
        .filter((x): x is { item: QuickItem; score: number } => x.score !== null)
        .sort((a, b) => b.score - a.score)
        .slice(0, perGroup)
        .map((x) => x.item);
    }
    if (picked.length) groups.push({ kind, label: KIND_LABELS[kind], items: picked });
  }
  const cmds = q === "" ? commands.slice(0, perGroup) : commands.filter((i) => commandMatches(i, q));
  if (cmds.length) {
    const group: QuickGroup = { kind: "command", label: KIND_LABELS.command, items: cmds };
    const lower = q.toLowerCase();
    const named = q !== "" && items.some((i) => i.kind !== "command" && i.title.toLowerCase().includes(lower));
    if (q === "" || named) groups.push(group);
    else groups.unshift(group);
  }
  return groups;
}
