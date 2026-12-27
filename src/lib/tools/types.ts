import type { ResponseResult } from "../types";

/** A tool is a small lookup page: inputs, saved requests that run in dependency order, and blocks that show the answers. */

/**
 * The ways an input can be filled. `dropdown` is the plain dropdown of a fixed list (the name stays "dropdown" because tools
 * saved before the other kinds exist use it); `select-from-call` is a dropdown whose choices come from another call's answer.
 */
export const INPUT_KINDS = ["text", "dropdown", "number", "date", "date-range", "toggle", "select-from-call"] as const;
export type ToolInputKind = (typeof INPUT_KINDS)[number];

/** The kinds added in tools file version 6. A tool that has one cannot be read by an older app. */
export const V6_INPUT_KINDS: readonly ToolInputKind[] = ["number", "date", "date-range", "toggle", "select-from-call"];

/**
 * Every input value is kept as text (what was typed or picked), so a lookup's saved inputs and the history key stay plain text:
 * - number: the number as typed ("12", "0.5"); empty means none
 * - date: an ISO date, "2026-12-15"; empty means none
 * - date-range: both ends, "2026-12-01/2026-12-15" (see splitRange); empty means none
 * - toggle: "true" or "false"
 * - select-from-call: the chosen option's value
 */
interface InputBase {
  /** The name a call's placeholder maps to. Unique within a tool. */
  name: string;
  label: string;
  /** Used when the field is left empty. Its form depends on the kind (see above); a toggle's is "true" or "false". */
  default?: string;
}

export interface TextInput extends InputBase {
  kind: "text";
}

export interface DropdownInput extends InputBase {
  kind: "dropdown";
  options: string[];
}

export interface NumberInput extends InputBase {
  kind: "number";
  min?: number;
  max?: number;
  /** The step of the field's arrows. A typed value between steps is still allowed. */
  step?: number;
}

export interface DateInput extends InputBase {
  kind: "date";
}

/** Two dates, `{{name.from}}` and `{{name.to}}` in a request. */
export interface DateRangeInput extends InputBase {
  kind: "date-range";
}

export interface ToggleInput extends InputBase {
  kind: "toggle";
  /** What a request gets when the switch is on / off. Default "true" / "false". */
  onText?: string;
  offText?: string;
}

/** Where a select-from-call input reads its choices: a list in the answer of another call, which runs first. */
export interface InputSource {
  callId: string;
  /** JSON path of the list in the response. Empty or "$" means the response itself is the list. */
  listPath: string;
  /** JSON path inside an item of the text shown. Empty shows the whole item. */
  labelPath: string;
  /** JSON path inside an item of the value a request gets. Empty uses the label. */
  valuePath: string;
}

export interface SelectFromCallInput extends InputBase {
  kind: "select-from-call";
  source: InputSource;
}

export type ToolInput = TextInput | DropdownInput | NumberInput | DateInput | DateRangeInput | ToggleInput | SelectFromCallInput;

/** A value worked out before the calls run, from the inputs and the date helpers, used as `{{name}}` like an input. */
export interface DerivedVariable {
  /** A word (letters, digits, underscore) other values can use by name. Unique among the inputs and derived values. */
  name: string;
  /** See transforms.ts: inputs by name (`days`, `dates.from`), earlier derived values, today(), daysAgo(n), startOfMonth(), format(date, "yyyy-MM-dd"). */
  expr: string;
}

/**
 * Where one `{{placeholder}}` of a call gets its value. Sources are tried in this order:
 * the input, another call's field, the fixed value. A placeholder with no mapping at all
 * (or an empty one) falls back to the environment, the same as in a request.
 * When a call field is mapped and has no value, the call is skipped rather than
 * sending with the environment's value of the same name.
 */
export interface PlaceholderMapping {
  /** Name of a tool input. */
  input?: string;
  /**
   * A field (JSON path) of another call's response. For a pick-a-row call, the path is read from the picked row.
   * With `list`, the path is read from an item of one of that call's lists instead (see ListRef).
   */
  call?: { callId: string; path: string; list?: ListRef };
  fixed?: string;
}

/** A condition on the items of a list: the item's field (JSON path inside the item) equals, or does not equal, a value. */
export interface Where {
  field: string;
  op: "eq" | "ne";
  value: PlaceholderMapping;
}

/**
 * Which item of a list a value comes from (or how the list is reduced to one value).
 * - none: no item is chosen; the list is only shown
 * - ask: the row the user picks in the table
 * - index: 0 is the first item, -1 the last, n the item at that position
 * - where: the first item that matches
 */
export type ItemRule = { kind: "none" } | { kind: "ask" } | { kind: "index"; index: number } | { kind: "where"; field: string; op: "eq" | "ne"; value: PlaceholderMapping };

/** How a value reads a list: a different item rule than the list's own, or all items joined, or how many there are. */
export type ListItemChoice = ItemRule | { kind: "all"; join: string; where?: Where } | { kind: "count"; where?: Where } | EachChoice | RowsChoice;

/** One column of a table made from a list: a path inside one item. */
export interface RowsColumn {
  path: string;
  label: string;
  format: FieldFormat;
}

/**
 * Shows the items of the list as a small table inside a Fields block. Only a field of a Fields block may use it.
 * Rows past `max` are left out of the page ("and N more"); Save as HTML keeps all of them.
 */
export interface RowsChoice {
  kind: "rows";
  columns: RowsColumn[];
  /** Rows shown before "and N more". Default DEFAULT_ROWS_MAX. */
  max?: number;
  where?: Where;
}

export const DEFAULT_ROWS_MAX = 5;

/**
 * Runs the call once for every item of the list, each time with that item's value. Only a value of a call's own
 * `{{placeholder}}` may use it, and a call has at most one such value. The answers go in `CallResult.each`.
 */
export interface EachChoice {
  kind: "each";
}

export interface ListRef {
  listId: string;
  /** Overrides the list's own rule for this one value. */
  item?: ListItemChoice;
}

export const TRANSFORM_OPS = ["eq", "ne", "gt", "gte", "lt", "lte", "contains", "exists"] as const;
export type TransformOp = (typeof TRANSFORM_OPS)[number];

export const AGGREGATE_FNS = ["count", "sum", "avg", "min", "max"] as const;
export type AggregateFn = (typeof AGGREGATE_FNS)[number];

/** One number a group step works out for each group. `count` counts the group's items (or, with a path, the ones that have a value there). */
export type Aggregate = { name: string; fn: "count"; path?: string } | { name: string; fn: Exclude<AggregateFn, "count">; path: string };

/**
 * One step that reshapes a list before anything reads it. Paths are read inside an item, like a table column's path.
 * - where: keeps the items whose value at `path` compares true with `value` (text, or numbers when both read as numbers)
 * - sort: orders the items by the value at `path`; items with no value there go last
 * - limit: keeps the first `count` items
 * - group: one item per distinct value at `by` (an empty `by` makes one group of every item, which is how a number block reads a count or a sum).
 *   Each group item is `{ key, <one field per aggregate> }`; a group of every item has no `key`.
 * - compute: adds the field `name` to every item, worked out by `expr` (see transforms.ts)
 */
export type Transform =
  | { kind: "where"; path: string; op: TransformOp; value: string }
  | { kind: "sort"; path: string; dir: "asc" | "desc" }
  | { kind: "limit"; count: number }
  | { kind: "group"; by: string; aggregates: Aggregate[] }
  | { kind: "compute"; name: string; expr: string };

/** A named list inside one call's response, for example the services or devices of a customer. */
export interface ToolList {
  /** Unique within the call. */
  id: string;
  name: string;
  /** JSON path of the list, read from the whole response (or, with parentListId, from the parent's chosen item). Empty or "$" means the response itself. */
  path: string;
  /** A list inside an item of another list of the same call: its path is read from that list's chosen item. */
  parentListId?: string;
  /** JSON path inside an item of the text that names it (waiting messages, history, remembered picks). Empty uses the whole item. */
  labelPath: string;
  /** Which item this list hands on by default. */
  choose: ItemRule;
  /** With "ask", a list of one item is picked without asking. Default true. */
  autoPickSingle?: boolean;
  transforms?: Transform[];
}

export interface PickRowSetting {
  /** JSON path of the list in the response. Empty or "$" means the response itself is the list. */
  listPath: string;
  /** JSON path inside a row of the text shown when choosing. Empty shows the whole row. */
  labelPath: string;
}

export type PaginateStyle =
  | { kind: "next-link"; path: string }
  | { kind: "cursor"; cursorPath: string; param: string }
  /** Page numbers: `param` counts up from `start`. With `size`, a page with fewer items is the last. */
  | { kind: "page"; param: string; start: number; size?: number }
  /** Offsets: `param` counts up by `size` (and `sizeParam`, when set, tells the server the size). A page with fewer than `size` items is the last. */
  | { kind: "offset"; param: string; size: number; sizeParam?: string };

export type Paginate = PaginateStyle & {
  /** JSON path of the list on each page. Empty or "$" means the page itself is the list. */
  itemsPath: string;
  maxPages?: number;
};

export const DEFAULT_MAX_PAGES = 10;
export const MAX_PAGES_CAP = 50;

export interface PageRun {
  pages: number;
  stoppedReason?: string;
}

export interface ToolCall {
  id: string;
  /** Own name, so the same saved request can appear twice, filled differently. */
  name: string;
  /** A saved request or example, by id (not a copy). */
  requestId: string;
  /** By placeholder name. */
  mappings: Record<string, PlaceholderMapping>;
  /** Write calls (POST/PUT/PATCH/DELETE) run only from an Action button, never in Look up. */
  write: boolean;
  /** Ask which row to use when the response is a list. A call has either pickRow or lists, never both. */
  pickRow?: PickRowSetting;
  /** Named lists inside the response. Fields that name no list read the whole response, as before. */
  lists?: ToolList[];
  paginate?: Paginate;
  /** Lookup calls only: reuse a successful answer to the same request for this many seconds. Missing: always send. Version 7. */
  cacheSeconds?: number;
}

/** The longest cacheSeconds a call may ask for (one day). */
export const MAX_CACHE_SECONDS = 86400;

/** How an answer reached a call without its own send: it joined an identical send in flight, or reused a stored answer. */
export type ShareReuse = "in-flight" | "stored";

export const BLOCK_TYPES = ["input", "fields", "table", "number", "status", "json", "text", "image", "chart", "note", "action"] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];

export const FIELD_FORMATS = ["text", "number", "date", "money", "yes-no", "percent", "bytes", "duration", "relative", "link"] as const;
export type FieldFormat = (typeof FIELD_FORMATS)[number];

/** The formats added in tools file version 6. A field that uses one cannot be read by an older app. */
export const V6_FORMATS: readonly FieldFormat[] = ["percent", "bytes", "duration", "relative", "link"];

export const RULE_OPS = ["gt", "gte", "lt", "lte", "eq", "ne", "contains", "empty", "not-empty"] as const;
export type RuleOp = (typeof RULE_OPS)[number];

export const RULE_TONES = ["good", "warning", "critical", "info", "muted"] as const;
export type RuleTone = (typeof RULE_TONES)[number];

/**
 * Colours a value when it matches. `value` is what the value is compared with; `empty` and `not-empty` take none.
 * A field's rules are tried in order and the first match wins (see toneFor in formatRules.ts).
 */
export interface FormatRule {
  when: { op: RuleOp; value?: string };
  tone: RuleTone;
}

export interface BlockField {
  path: string;
  label: string;
  format: FieldFormat;
  /** Colours the value by what it is: the first matching rule's tone. Used by a Fields value, a Table cell and a Number value. */
  rules?: FormatRule[];
  /** Reads the path from an item of a list of the block's call. Without it the path is read as before. */
  list?: ListRef;
  /**
   * For a column of a table on a list: the call that runs once per item of that list. The cell shows that item's
   * answer, read at `path` of its response, or the item's error status.
   */
  callId?: string;
  /** For a column of a table: kept in the tool but not shown. An expanded row shows its value with the item's other fields. */
  hidden?: true;
  /**
   * "Keep history": after each completed lookup or refresh, the value (every row, for a table column) is stored as a
   * MetricPoint, so the page can show how it changed. Only numbers are stored. See trackable.ts for where it may be set.
   */
  track?: true;
  /** With `track`: a notice when this value's critical or warning colour rule starts to match (see newAlerts in metrics.ts). */
  alert?: true;
}

/** One reading of one tracked value. `metricKey` names the value (see metricKey in metrics.ts); `at` is when the lookup that read it started. */
export interface MetricPoint {
  toolId: string;
  metricKey: string;
  /** Epoch milliseconds. */
  at: number;
  /** Always a finite number. */
  value: number;
}

/** The drawings a Chart block can make. A sparkline is a small line with no axes, for a tile. */
export const CHART_KINDS = ["line", "bar", "area", "sparkline"] as const;
export type ChartKind = (typeof CHART_KINDS)[number];

/** Colours a chart has: a series takes the slot of its place, or the one it chose. Slots are 1 to CHART_SLOTS. */
export const CHART_SLOTS = 6;

/** A path inside one item of the list, with the label and format its values are shown in. */
export interface ChartAxis {
  path: string;
  label: string;
  format: FieldFormat;
}

/** One line, area or set of bars: a numeric path with its own label and an optional colour slot. */
export interface ChartSeries extends ChartAxis {
  slot?: number;
}

/**
 * Where a chart's points come from. A union so another source can be added without reshaping the block:
 * - list: the items of a list of the block's call, read the same way a table reads them. One point per item.
 * - metric: the stored history of one tracked value (Keep history) of another block of the same tool, plotted by time. It needs no
 *   call of its own. `fieldKey` is that value's metricKey without an item or an input scope (see chartFieldKey in chartMetric.ts), so
 *   it survives a reorder of the fields; it holds no typed input, which the page adds when it reads the history.
 */
export type ListChartSource = { kind: "list"; listId?: string; x: ChartAxis; y: ChartSeries[] };
export type MetricChartSource = { kind: "metric"; blockId: string; fieldKey: string };
export type ChartSource = ListChartSource | MetricChartSource;

export interface ChartSpec {
  kind: ChartKind;
  /** Bars (and areas) of several series sit on top of each other. */
  stacked?: true;
  source: ChartSource;
}

export const MAX_BLOCKS_PER_ROW = 3;

export const GRID_COLUMNS = 12;
export const MIN_BLOCK_SPAN = 3;
/** Allowed explicit block widths on a 12-column row: 1/4, 1/3, 1/2, 2/3, 3/4, full. */
export const BLOCK_SPANS = [3, 4, 6, 8, 9, 12] as const;
export type BlockSpan = (typeof BLOCK_SPANS)[number];

/** A titled section that groups rows of blocks on a tool's page. */
export interface ToolSection {
  id: string;
  title: string;
}

/**
 * Page-level section layout. Omitted when the tool has no sections, so `tabs` cannot exist without
 * sections and tools that do not use sections stay unchanged on save.
 */
export interface ToolLayout {
  /** Ordered list of sections (always non-empty when `layout` is present). */
  sections: ToolSection[];
  /** Show sections as tabs in Use mode instead of stacked collapsible sections. Omitted when off. */
  tabs?: true;
}

export interface ToolBlock {
  id: string;
  type: BlockType;
  title: string;
  /** Which call fills the block (for an action button, the write call it runs). */
  callId?: string;
  /** For an input block, the input it shows. */
  inputName?: string;
  fields: BlockField[];
  text?: string;
  /** For a Text block: a regular expression, matched per line (^ and $ mark a line). The block shows its first match, or its first capture group; without it, the whole body. Kept exactly as typed. */
  pattern?: string;
  /** For a table block, which list of the call it shows. Without it: the pick-a-row list, else the response if it is a list, else its first list. */
  listId?: string;
  /** For a table block: each row opens to show the item's other fields and the lists inside it. Off when missing. */
  expandable?: boolean;
  /** For a chart block: what it draws and where its points come from. The block's `fields` are not used. */
  chart?: ChartSpec;
  /** Row within the page (or within the block's section), counted from 0. */
  row: number;
  /** Explicit width in 12ths of a row (3, 4, 6, 8, 9, 12). Omitted means auto (equal share of the row). */
  span?: BlockSpan;
  /** Section id matching an entry in `Tool.layout.sections`. Omitted for unsectioned blocks. */
  sectionId?: string;
}

export type ToolEnvironment = { kind: "follow" } | { kind: "locked"; environmentId: string | null };

export interface ToolSettings {
  environment: ToolEnvironment;
  runOnOpen: boolean;
  /** Off means this tool keeps no recent lookups. */
  keepHistory: boolean;
}

/** The choices for how often Use mode looks up again by itself. */
export const REFRESH_SECONDS = [30, 60, 300, 900] as const;
export type RefreshSeconds = (typeof REFRESH_SECONDS)[number];

export interface ToolRefresh {
  everySeconds: RefreshSeconds;
}

export interface Tool {
  id: string;
  /** The project it lives in. The library store sees to it that every saved item has one that exists. */
  projectId?: string;
  name: string;
  description: string;
  inputs: ToolInput[];
  /** Worked out after the inputs and before the calls, in this order. Off when missing. */
  derived?: DerivedVariable[];
  calls: ToolCall[];
  blocks: ToolBlock[];
  settings: ToolSettings;
  /** Use mode looks up again by itself this often while the tool is on screen. Off when missing. */
  refresh?: ToolRefresh;
  /** Optional sections and tab display for the page. Omitted when the tool has no sections. */
  layout?: ToolLayout;
}

/**
 * How a call ended. There is no pass or fail.
 * - done: a response came back (any status, 4xx and 5xx included)
 * - skipped: not sent (a needed value is missing, the request is missing, or a write call in Look up)
 * - network-error: no response; `error` says why
 * - stopped: the user pressed Stop
 */
export type CallState = "done" | "skipped" | "network-error" | "stopped";

export type SkipReason = "missing-request" | "needs-value" | "not-confirmed" | "invalid" | "other-environment";

export interface CallResult {
  callId: string;
  name: string;
  state: CallState;
  reason?: SkipReason;
  /** Plain-language note, e.g. "Needs accountId from Subscriber". */
  message?: string;
  /** Present when state is done. */
  status?: number;
  response?: ResponseResult;
  /** A GraphQL call whose 200 response held errors the request does not accept: the messages. Counts as a problem like an error status. */
  graphqlErrors?: string[];
  /** Present when state is network-error. */
  error?: string;
  /** What was sent (no headers, so no credentials end up in history). For a paginated call: the first page's request. */
  request?: { method: string; url: string };
  sentAt?: string;
  /** For a paginated call: the time of all its pages together. */
  durationMs?: number;
  /** Present on a call that fetched pages. `response` is then the merged response. */
  pageRun?: PageRun;
  /** Set when the answer was shared rather than sent for this call (see CallShare). `sentAt` is then the original send's time. */
  reused?: ShareReuse;
  /** For a pick-a-row call: how many rows the list had, and the row chosen. */
  rowCount?: number;
  picked?: { index: number };
  /** For a call with lists: the item picked in each list, by list id. `key` is the item's label, to recognise the same row in a later lookup. */
  picks?: Record<string, ListPick>;
  /** For a call that runs once per item of a list: one answer per item, in the list's order (at most MAX_EACH_ITEMS). The call's own state, status and response are not used. */
  each?: EachResult[];
  /** The number of items the list had, which can be more than `each` holds. */
  eachTotal?: number;
}

/** The answer for one item of a call that runs once per item. Same fields as a call's own answer. */
export interface EachResult {
  /** The item's position in its list. */
  index: number;
  /** The item's label (the list's label path), to name it in history and copied text. */
  key?: string;
  /** "pending": not finished yet (waiting for a free slot, or sent). */
  state: CallState | "pending";
  reason?: SkipReason;
  message?: string;
  status?: number;
  response?: ResponseResult;
  graphqlErrors?: string[];
  error?: string;
  request?: { method: string; url: string };
  sentAt?: string;
  durationMs?: number;
  pageRun?: PageRun;
}

export interface ListPick {
  index: number;
  key?: string;
}

export interface LookupRun {
  id: string;
  toolId: string;
  startedAt: string;
  inputs: Record<string, string>;
  /** In the order of the tool's calls. Write calls are not in here. */
  results: CallResult[];
  /** The user pressed Stop. */
  stopped: boolean;
}

/** One saved lookup (recent lookups). */
export interface LookupRecord extends LookupRun {
  toolName: string;
  environmentName?: string;
  /** Null: "No environment". Missing on lookups saved before it was kept, and on samples from a file. */
  environmentId?: string | null;
  /** Came with an imported tools file ("Sample from the file"): answers someone else got, not a lookup made here. */
  sample?: true;
  /** The calls and inputs it was looked up with (see setup.ts). Missing in lookups saved before this was kept. */
  setup?: string;
  broken?: string;
}

export interface ToolProblem {
  /** "error" means Look up refuses to run. */
  level: "error" | "warning";
  code: "cycle" | "missing-request" | "unknown-call" | "unknown-input" | "duplicate-input" | "invalid-input" | "bad-derived" | "too-many-in-row" | "unknown-block-call" | "unknown-list" | "per-item-twice" | "per-item-write" | "reads-per-item" | "per-item-column" | "per-item-block";
  message: string;
  callId?: string;
  blockId?: string;
}
