import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { sampleFindRequest, sampleTool } from "../../lib/tools/sample";
import type { SessionState } from "../../lib/tools/session";
import type { CallResult, Tool, ToolList } from "../../lib/tools/types";
import { tableRows, tableView } from "../../lib/tools/view";
import { BlockCard, ToolBoard, blockRows, headerStatus, nextRowIndex, pickBlocking, pickWaitingFor, type BoardActions } from "./ToolBlocks";
import { InputControl } from "./InputControl";

const tool = sampleTool();
const findRequest = sampleFindRequest();
const actions: BoardActions = { onInput: () => {}, onRunKey: () => {}, onRetry: () => {}, onOpenRequest: () => {}, onCopy: () => {}, onPick: () => {}, onRunAction: () => {} };

function done(callId: string, body: unknown, status = 200): CallResult {
  const text = JSON.stringify(body);
  return { callId, name: callId, state: "done", status, durationMs: 80, response: { status, statusText: status === 200 ? "OK" : "Bad", headers: [], body: text, sizeBytes: text.length, durationMs: 80 } };
}

function stateOf(results: CallResult[], extra: Partial<SessionState> = {}): SessionState {
  return { inputs: {}, results: Object.fromEntries(results.map((r) => [r.callId, r])), sending: [], writes: {}, writing: [], running: false, startedAt: null, viewing: null, recordId: null, answersFrom: null, lateAction: null, pending: [], error: null, stopped: false, loaded: true, refreshing: false, ranAt: null, refreshFailed: [], stamps: {}, recording: false, releasedFrom: null, answersLost: false, ...extra };
}

function card(blockId: string, state: SessionState, t = tool, a: Partial<BoardActions> = {}): string {
  const block = t.blocks.find((b) => b.id === blockId)!;
  return renderToStaticMarkup(<BlockCard block={block} tool={t} state={state} findRequest={findRequest} actions={{ ...actions, ...a }} />);
}

const subscriber = done("c-subscriber", { name: "Ada Lovelace", joined: "2021-03-14", autoPay: true, account: { id: "A-77", planId: "P-5" } });

describe("the refresh button of a block", () => {
  const live = stateOf([subscriber], { ranAt: Date.now() });
  const withRefresh: Partial<BoardActions> = { onRefreshBlock: () => {} };
  const button = (html: string) => html.match(/<button[^>]*tool-block-refresh[^>]*>/)?.[0];

  it("is in a data block's header when the page can refresh blocks", () => {
    expect(button(card("b-subscriber", live, tool, withRefresh))).toContain('aria-label="Refresh Subscriber"');
    expect(button(card("b-subscriber", live, tool, withRefresh))).not.toContain("disabled");
    expect(card("b-invoices", stateOf([]), tool, withRefresh)).toContain("tool-block-refresh");
  });
  it("is not there without a handler (Build mode), for a saved lookup, or for blocks that show no call", () => {
    expect(card("b-subscriber", live)).not.toContain("tool-block-refresh");
    expect(card("b-subscriber", { ...live, viewing: {} as never }, tool, withRefresh)).not.toContain("tool-block-refresh");
    for (const id of ["b-note", "b-input", "b-suspend"]) expect(card(id, live, tool, withRefresh)).not.toContain("tool-block-refresh");
  });
  it("waits while a lookup, a refresh or its own call is running, and until there is something to refresh", () => {
    expect(button(card("b-subscriber", { ...live, running: true }, tool, withRefresh))).toContain("disabled");
    expect(button(card("b-subscriber", { ...live, refreshing: true }, tool, withRefresh))).toContain("disabled");
    expect(button(card("b-subscriber", { ...live, sending: ["c-subscriber"] }, tool, withRefresh))).toContain("disabled");
    expect(button(card("b-subscriber", stateOf([]), tool, withRefresh))).toContain("disabled");
  });
});

describe("block types", () => {
  it("fields: label and value pairs, with only the time in the header and no request line", () => {
    const html = card("b-subscriber", stateOf([subscriber]));
    expect(html).toContain("Subscriber");
    expect(html).toContain("<dt>Name</dt><dd>Ada Lovelace</dd>");
    expect(html).toContain("<dt>Auto-pay</dt><dd>Yes</dd>");
    expect(html).not.toContain("m-get");
    expect(html).not.toContain("tool-block-request");
    expect(html).toContain("tone-faint");
    expect(html).toContain(">80 ms<");
    expect(html).not.toContain("200 · 80 ms");
    // The request stays reachable: it is the tooltip of the status.
    expect(html).toContain('title="GET /subscribers/{{subscriberId}}"');
    expect(html).toContain('data-state="ok"');
  });

  it("table: a row per list item", () => {
    const html = card("b-invoices", stateOf([done("c-invoices", { invoices: [{ number: "INV-1", amount: 40, paid: true }, { number: "INV-2", amount: 40, paid: false }] })]));
    expect(html).toContain('<th scope="col" aria-sort="none"><button type="button" class="tool-th-sort">Invoice<');
    expect(html.match(/<tr/g)).toHaveLength(3);
    expect(html).toContain("INV-2");
    expect(html).toContain("<td>No</td>");
  });

  it("fields: a list shown as rows draws a table with the first rows and \"and N more\"", () => {
    const t: Tool = {
      ...tool,
      calls: tool.calls.map((c) => (c.id === "c-subscriber" ? { ...c, lists: [{ id: "L", name: "Items", path: "$.items", labelPath: "", choose: { kind: "none" as const } }] } : c)),
      blocks: tool.blocks.map((b) => (b.id === "b-subscriber" ? { ...b, fields: [{ path: "$", label: "Items", format: "text" as const, list: { listId: "L", item: { kind: "rows" as const, columns: [{ path: "$.n", label: "Name", format: "text" as const }], max: 2 } } }] } : b)),
    };
    const html = card("b-subscriber", stateOf([done("c-subscriber", { items: [{ n: "a" }, { n: "b" }, { n: "c" }, { n: "d" }] })]), t);
    expect(html).toContain("tool-field-table");
    expect(html).toContain("<th>Name</th>");
    expect(html).toContain("<td>b</td>");
    expect(html).not.toContain("<td>c</td>");
    expect(html).toContain("Show 2 more (2 left)");
    expect(html).not.toContain("and 2 more");
  });

  it("number: the big number with its unit", () => {
    const html = card("b-balance", stateOf([done("c-account", { status: "active", balance: 1250 })]));
    expect(html).toContain("tool-number-value");
    expect(html).toContain(">USD<");
    expect(html).toMatch(/1[.,\s ]?250[.,]00/);
  });

  it("status: a badge in the mapped colour", () => {
    expect(card("b-status", stateOf([done("c-account", { status: "suspended" })]))).toContain("badge-red");
    expect(card("b-status", stateOf([done("c-account", { status: "active" })]))).toContain("badge-green");
    expect(card("b-status", stateOf([done("c-account", { status: "weird" })]))).toContain("badge-grey");
  });

  it("json: read-only and foldable, whole response", () => {
    const html = card("b-json", stateOf([subscriber]));
    expect(html).toContain("<details");
    expect(html).toContain("<summary>");
    expect(html).toContain("&quot;name&quot;: &quot;Ada Lovelace&quot;");
  });

  it("note: typed text, no request line", () => {
    const html = card("b-note", stateOf([]));
    expect(html).toContain("Tip");
    expect(html).toContain("The account number comes from the subscriber record.");
    expect(html).not.toContain("tool-block-status");
  });

  it("action: an enabled button before it is pressed", () => {
    const html = card("b-suspend", stateOf([]));
    expect(html).not.toMatch(/<button[^>]*disabled/);
    expect(html).toContain("Suspend");
  });

  const cardWith = (state: SessionState, a: Partial<BoardActions> = {}) =>
    renderToStaticMarkup(<BlockCard block={tool.blocks.find((b) => b.id === "b-suspend")!} tool={tool} state={state} findRequest={findRequest} actions={{ ...actions, ...a }} />);

  it("action: shows what the write call got back, including an error body", () => {
    const ok = cardWith(stateOf([], { writes: { "c-suspend": done("c-suspend", { suspended: true }, 201) } }));
    expect(ok).toContain("201");
    expect(ok).toContain("suspended");
    const bad = cardWith(stateOf([], { writes: { "c-suspend": done("c-suspend", { error: "no" }, 409) } }));
    expect(bad).toContain("tone-bad");
    expect(bad).toContain("409");
    const net = cardWith(stateOf([], { writes: { "c-suspend": { callId: "c-suspend", name: "Suspend", state: "network-error", error: "connection refused" } } }));
    expect(net).toContain("connection refused");
  });

  it("action: a declined confirm reads Not confirmed, a missing value reads its message", () => {
    const no = cardWith(stateOf([], { writes: { "c-suspend": { callId: "c-suspend", name: "Suspend", state: "skipped", reason: "not-confirmed", message: "Not sent: Prod needs confirming first." } } }));
    expect(no).toContain("Not confirmed");
    const need = cardWith(stateOf([], { writes: { "c-suspend": { callId: "c-suspend", name: "Suspend", state: "skipped", reason: "needs-value", message: "Needs id from Subscriber" } } }));
    expect(need).toContain("Needs id from Subscriber");
  });

  it("action: says which production environment it asks about, and is off while sending or looking up", () => {
    const guarded = cardWith(stateOf([]), { guard: { name: "Prod", cssColor: "var(--env-red)", production: true } });
    expect(guarded).toContain("on Prod");
    expect(guarded).toContain("guarded");
    expect(cardWith(stateOf([], { writing: ["c-suspend"] }))).toMatch(/<button[^>]*disabled=""[^>]*>Sending…/);
    expect(cardWith(stateOf([], { running: true }))).toMatch(/<button[^>]*disabled=""/);
  });

  it("labels an in-flight Action with the environment it started on", () => {
    const state = stateOf([], {
      writing: ["c-suspend"],
      writingOn: { "c-suspend": { id: "local", name: "Local" } },
    });
    const html = cardWith(state, { guard: { name: "Production", cssColor: "var(--env-red)", production: true } });
    expect(html).toContain("Sending on Local…");
  });

  it("action: a lookup call cannot be run from a button", () => {
    const t = { ...tool, blocks: tool.blocks.map((b) => (b.id === "b-suspend" ? { ...b, callId: "c-subscriber" } : b)) };
    const html = renderToStaticMarkup(<BlockCard block={t.blocks.find((b) => b.id === "b-suspend")!} tool={t} state={stateOf([])} findRequest={findRequest} actions={actions} />);
    expect(html).toMatch(/<button[^>]*disabled=""/);
    expect(html).toContain("runs with Look up");
  });

  it("input: the input's box with its default as the hint", () => {
    const html = card("b-input", stateOf([], { inputs: { subscriberId: "42" } }));
    expect(html).toContain('value="42"');
    expect(html).toContain('placeholder="100234"');
    expect(html).toContain("Subscriber ID");
  });
});

describe("block states", () => {
  it("before a lookup the block says to look up", () => {
    const html = card("b-subscriber", stateOf([]));
    expect(html).not.toContain("Look up to fill this in");
    expect(html).toContain("tool-idle");
  });

  it("waiting and running show a loading placeholder", () => {
    const waiting = card("b-balance", stateOf([], { running: true }));
    expect(waiting).toContain("tool-skeleton");
    expect(waiting).toContain('data-state="waiting"');
    const running = card("b-balance", stateOf([], { running: true, sending: ["c-account"] }));
    expect(running).toContain('data-state="running"');
    expect(running).toContain(">Running<");
  });

  it("a fast call shows while a slow one is still loading", () => {
    const html = renderToStaticMarkup(<ToolBoard tool={tool} state={stateOf([subscriber], { running: true, sending: ["c-devices", "c-account"] })} findRequest={findRequest} actions={actions} />);
    expect(html).toContain("Ada Lovelace");
    expect(html).toContain('data-block="table" data-state="running"');
  });

  it("a 4xx or 5xx shows the status and body in red with Retry, and Open request", () => {
    const html = card("b-subscriber", stateOf([done("c-subscriber", { error: "no such subscriber" }, 404)]), tool, { retryAlone: () => true });
    expect(html).toContain('data-state="http-error"');
    expect(html).toContain("tone-bad");
    expect(html).toContain("<strong>404</strong>");
    expect(html).toContain("no such subscriber");
    expect(html).toContain(">Retry<");
    expect(html).toContain(">Open request<");
    expect(html).not.toContain("Ada");
    expect(html).toContain("404 · 80 ms");
  });

  it("Retry says what it reruns: Retry for one call, Run lookup again when dependants need the whole lookup", () => {
    const state = stateOf([{ callId: "c-subscriber", name: "Subscriber", state: "network-error", error: "connection refused" }]);
    expect(card("b-subscriber", state, tool, { retryAlone: () => true })).toContain(">Retry<");
    const whole = card("b-subscriber", state, tool, { retryAlone: () => false });
    expect(whole).toContain(">Run lookup again<");
    expect(whole).not.toContain(">Retry<");
  });

  it("header status: 2xx shows only the time, everything else says its status", () => {
    expect(headerStatus({ kind: "ok", status: 200, ms: 80 })).toMatchObject({ text: "80 ms", tone: "faint", loud: false });
    expect(headerStatus({ kind: "http-error", status: 500, ms: 80 })).toMatchObject({ text: "500 · 80 ms", tone: "bad", loud: true });
    expect(headerStatus({ kind: "ok", status: 304, ms: 80 })?.text).toBe("304 · 80 ms");
    expect(headerStatus({ kind: "idle" })).toBeNull();
  });

  it("a paginated call shows its page count next to the time", () => {
    expect(headerStatus({ kind: "ok", status: 200, ms: 80, pages: 4 })).toMatchObject({ text: "4 pages · 80 ms", tone: "faint" });
    expect(headerStatus({ kind: "ok", status: 200, ms: 80, pages: 1 })?.text).toBe("1 page · 80 ms");
    expect(headerStatus({ kind: "http-error", status: 500, ms: 80, pages: 2 })?.text).toBe("500 · 2 pages · 80 ms");
    const paged = { ...subscriber, pageRun: { pages: 4 } };
    const html = card("b-subscriber", stateOf([paged]));
    expect(html).toContain(">4 pages · 80 ms<");
    expect(html).not.toContain("tool-page-note");
  });

  it("a paginated call that stopped short says why, in view", () => {
    const html = card("b-subscriber", stateOf([{ ...subscriber, pageRun: { pages: 3, stoppedReason: "Stopped after page 3: 500" } }]));
    expect(html).toContain(">3 pages · 80 ms<");
    expect(html).toContain("Stopped after page 3: 500");
  });

  it("a skipped call shows the engine's message", () => {
    const html = card("b-balance", stateOf([{ callId: "c-account", name: "Account", state: "skipped", reason: "needs-value", message: "Needs accountId from Subscriber" }]));
    expect(html).toContain("Needs accountId from Subscriber");
    expect(html).toContain(">Skipped<");
    expect(html).not.toContain(">Retry<");
  });

  it("a deleted request shows Request missing", () => {
    const html = renderToStaticMarkup(
      <BlockCard block={tool.blocks.find((b) => b.id === "b-balance")!} tool={tool} state={stateOf([{ callId: "c-account", name: "Account", state: "skipped", reason: "missing-request", message: "Request missing" }])} findRequest={() => null} actions={actions} />,
    );
    expect(html).toContain("Request missing");
    expect(html).not.toContain("tool-block-request");
    expect(html).not.toContain("Choose another request");
  });

  it("a missing request offers Choose another request when the page can switch to Build", () => {
    const state = stateOf([{ callId: "c-account", name: "Account", state: "skipped", reason: "missing-request", message: "Request missing" }]);
    const html = renderToStaticMarkup(<BlockCard block={tool.blocks.find((b) => b.id === "b-balance")!} tool={tool} state={state} findRequest={() => null} actions={{ ...actions, onChooseRequest: () => {} }} />);
    expect(html).toContain(">Choose another request<");
  });

  it("a network error shows the text and Retry", () => {
    const html = card("b-subscriber", stateOf([{ callId: "c-subscriber", name: "Subscriber", state: "network-error", error: "connection refused" }]), tool, { retryAlone: () => true });
    expect(html).toContain("connection refused");
    expect(html).toContain(">Retry<");
    expect(html).toContain(">No response<");
  });

  it("stopped shows nothing new", () => {
    const html = card("b-subscriber", stateOf([{ callId: "c-subscriber", name: "Subscriber", state: "stopped" }]));
    expect(html).toContain("Stopped");
    expect(html).not.toContain(">Retry<");
    expect(html).not.toContain("<dl");
  });

  const pickTool = { ...tool, calls: tool.calls.map((c) => (c.id === "c-devices" ? { ...c, pickRow: { listPath: "$.devices", labelPath: "$.model" } } : c)) };
  const devices = done("c-devices", { devices: [{ model: "Pixel 9", imei: "1" }, { model: "iPad", imei: "2" }] });

  it("a pick-a-row table is a radio group while the lookup waits for the choice, with no per-row link", () => {
    const waiting = card("b-devices", stateOf([devices], { running: true, pending: [{ callId: "c-devices", rows: [{}, {}] }] }), pickTool);
    expect(waiting).not.toContain("Use this row");
    expect(waiting.match(/role="radio"/g)).toHaveLength(2);
    expect(waiting).toContain('role="radiogroup"');
    expect(waiting.match(/tabindex="0"/g)).toHaveLength(1);
    expect(waiting.match(/>Use none</g)).toHaveLength(1);
    expect(waiting).toContain("Pick a row");
  });

  it("after the pick the chosen row is checked, and rows are selectable again only when the page can change the row", () => {
    const state = stateOf([{ ...devices, picked: { index: 1 } }]);
    const readOnly = card("b-devices", state, pickTool);
    expect(readOnly).toContain('class="picked"');
    expect(readOnly).toContain('aria-checked="true"');
    expect(readOnly).not.toContain("Use none");
    expect(readOnly).not.toContain("tabindex");
    const changeable = card("b-devices", state, pickTool, { onChangeRow: () => {} });
    expect(changeable).toContain('tabindex="0"');
    expect(changeable).not.toContain("Use none");
  });

  it("row keys: arrows, Home and End move, other keys do nothing", () => {
    expect(nextRowIndex("ArrowDown", 0, 3)).toBe(1);
    expect(nextRowIndex("ArrowDown", 2, 3)).toBe(2);
    expect(nextRowIndex("ArrowUp", 0, 3)).toBe(0);
    expect(nextRowIndex("ArrowUp", 2, 3)).toBe(1);
    expect(nextRowIndex("Home", 2, 3)).toBe(0);
    expect(nextRowIndex("End", 0, 3)).toBe(2);
    expect(nextRowIndex("a", 0, 3)).toBeNull();
    expect(nextRowIndex("ArrowDown", 0, 0)).toBeNull();
  });

  it("calls that need the pick say they are waiting for a row in the table, with a link to it", () => {
    const t = {
      ...pickTool,
      calls: pickTool.calls.map((c) => (c.id === "c-plan" ? { ...c, mappings: { planId: { call: { callId: "c-devices", path: "$.imei" } } } } : c)),
    };
    const state = stateOf([devices], { running: true, pending: [{ callId: "c-devices", rows: [{}, {}] }] });
    const html = card("b-plan", state, t);
    expect(html).toContain("Waiting for a row in");
    expect(html).toContain(">Go to the table<");
    expect(pickBlocking(t, t.calls.find((c) => c.id === "c-plan")!, state)).toBe("c-devices");
    expect(pickBlocking(t, t.calls.find((c) => c.id === "c-account")!, state)).toBeNull();
  });
});

describe("tables on lists you pick in", () => {
  const listTool = (): Tool => {
    const lists: ToolList[] = [
      { id: "devices", name: "Devices", path: "$.devices", labelPath: "$.model", choose: { kind: "ask" } },
      { id: "services", name: "Services", path: "$.services", labelPath: "$.name", choose: { kind: "ask" } },
    ];
    const cols = [{ path: "$.model", label: "Model", format: "text" as const }];
    return {
      ...tool,
      calls: tool.calls.map((c) =>
        c.id === "c-devices"
          ? { ...c, lists }
          : c.id === "c-plan"
            ? { ...c, mappings: { planId: { call: { callId: "c-devices", path: "$.imei", list: { listId: "devices" } } } } }
            : c.id === "c-usage"
              ? { ...c, mappings: { accountId: { call: { callId: "c-devices", path: "$.id", list: { listId: "services" } } } } }
              : c,
      ),
      blocks: [
        ...tool.blocks.filter((b) => b.id !== "b-devices"),
        { id: "b-devices", type: "table", title: "Devices", callId: "c-devices", listId: "devices", fields: cols, row: 9 },
        { id: "b-services", type: "table", title: "Services", callId: "c-devices", listId: "services", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 9 },
        { id: "b-first", type: "fields", title: "Chosen", callId: "c-devices", fields: [{ path: "$.model", label: "Model", format: "text", list: { listId: "devices" } }], row: 9 },
      ],
    };
  };
  const body = { devices: [{ model: "Pixel 9", imei: "1" }, { model: "iPad", imei: "2" }], services: [{ name: "Mobile", id: "m" }, { name: "TV", id: "t" }, { name: "Net", id: "n" }] };
  const answer = (extra: Partial<CallResult> = {}) => ({ ...done("c-devices", body), ...extra });
  const open = [{ callId: "c-devices", listId: "devices", rows: body.devices }, { callId: "c-devices", listId: "services", rows: body.services }];

  it("each list's table is its own radio group while its pick is open, and says which list it is for", () => {
    const state = stateOf([answer()], { running: true, pending: open });
    const devices = card("b-devices", state, listTool());
    expect(devices).toContain('role="radiogroup"');
    expect(devices).toContain('data-pick-list="devices"');
    expect(devices.match(/role="radio"/g)).toHaveLength(2);
    expect(devices).toContain("Pick a row");
    const services = card("b-services", state, listTool());
    expect(services).toContain('data-pick-list="services"');
    expect(services.match(/role="radio"/g)).toHaveLength(3);
    // Answering one list leaves the other open.
    const half = stateOf([answer({ picks: { devices: { index: 0, key: "Pixel 9" } } })], { running: true, pending: [open[1]] });
    expect(card("b-devices", half, listTool())).not.toContain("Pick a row");
    expect(card("b-devices", half, listTool())).toContain('aria-checked="true"');
    expect(card("b-services", half, listTool())).toContain("Pick a row");
  });

  it("a value that reads the list you have not picked in says it is waiting, and links to that table", () => {
    const state = stateOf([answer()], { running: true, pending: open });
    const html = card("b-first", state, listTool());
    expect(html).toContain("Waiting for a row in Devices");
    expect(html).toContain(">Go to the table<");
  });

  it("calls that read a list wait for that list only, and name it", () => {
    const t = listTool();
    const state = stateOf([answer()], { running: true, pending: [open[1]] });
    // The plan call reads devices (no open pick); the usage call reads services.
    expect(pickWaitingFor(t, t.calls.find((c) => c.id === "c-plan")!, state)).toBeNull();
    expect(pickWaitingFor(t, t.calls.find((c) => c.id === "c-usage")!, state)).toMatchObject({ callId: "c-devices", listId: "services" });
    const html = card("b-usage", stateOf([answer()], { running: true, pending: [open[1]] }), t);
    expect(html).toContain("Waiting for a row in Services");
  });

  it("after the lookup the picked item is checked, and can be changed when the page can change it", () => {
    const state = stateOf([answer({ picks: { devices: { index: 1, key: "iPad" }, services: { index: 0, key: "Mobile" } } })]);
    const readOnly = card("b-devices", state, listTool());
    expect(readOnly).toContain('aria-checked="true"');
    expect(readOnly).not.toContain("tabindex");
    const changeable = card("b-devices", state, listTool(), { onChangeRow: () => {} });
    expect(changeable).toContain('tabindex="0"');
    expect(changeable).not.toContain("Use none");
    // A list nobody picks in is only a table.
    const plain = listTool();
    plain.calls = plain.calls.map((c) => (c.id === "c-devices" ? { ...c, lists: c.lists!.map((l) => ({ ...l, choose: { kind: "none" as const } })) } : c));
    plain.calls = plain.calls.map((c) => (c.id === "c-plan" || c.id === "c-usage" ? { ...c, mappings: {} } : c));
    expect(card("b-devices", state, plain, { onChangeRow: () => {} })).not.toContain("radiogroup");
  });

  it("a list with nothing in it says so", () => {
    const html = card("b-devices", stateOf([done("c-devices", { devices: [], services: [] })]), listTool());
    expect(html).toContain("No devices");
  });

  it("tables of more than 10 rows get a filter box, on a list or a pick-a-row call; shorter ones do not", () => {
    const rows = (n: number) => ({ devices: Array.from({ length: n }, (_, i) => ({ model: `Phone ${i}`, imei: String(i) })), services: [] });
    const html = card("b-devices", stateOf([done("c-devices", rows(11))]), listTool());
    expect(html).toContain('type="search"');
    expect(html).toContain("Filter Devices rows");
    expect(card("b-devices", stateOf([answer()]), listTool())).not.toContain('type="search"');
    expect(card("b-devices", stateOf([done("c-devices", rows(10))]), listTool())).not.toContain('type="search"');
    const legacy = { ...tool, calls: tool.calls.map((c) => (c.id === "c-devices" ? { ...c, pickRow: { listPath: "$.devices", labelPath: "$.model" } } : c)) };
    expect(card("b-devices", stateOf([done("c-devices", rows(11))]), legacy)).toContain('type="search"');
    expect(card("b-devices", stateOf([done("c-devices", rows(10))]), legacy)).not.toContain('type="search"');
  });

  it("a table draws 100 rows and a button for the rest; every column heading sorts", () => {
    const many = { devices: Array.from({ length: 250 }, (_, i) => ({ model: `Phone ${i}`, imei: String(i) })), services: [] };
    const html = card("b-devices", stateOf([done("c-devices", many)]), listTool());
    expect(html.match(/<tr role="radio"/g)).toHaveLength(100);
    expect(html).toContain("Show 100 more (150 left)");
    expect(html).toContain("Phone 99<");
    expect(html).not.toContain("Phone 100<");
    expect(html).toContain('class="tool-th-sort"');
    const few = card("b-devices", stateOf([done("c-devices", { devices: many.devices.slice(0, 100), services: [] })]), listTool());
    expect(few).not.toContain("tool-show-more");
  });

  const expandBody = { devices: [{ model: "iPhone", imei: "1", colour: "black", features: [{ name: "5G", on: true }] }, { model: "Pixel" }], services: [] };
  const expandTool = (on: boolean) => {
    const t = listTool();
    return { ...t, blocks: t.blocks.map((b) => (b.id === "b-devices" ? { ...b, ...(on ? { expandable: true } : {}) } : b)) };
  };

  it("expandable rows show a closed disclosure button on rows that have more to show", () => {
    const html = card("b-devices", stateOf([done("c-devices", expandBody)]), expandTool(true));
    expect(html).toContain('class="tool-row-toggle"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Show details of iPhone");
    expect(html.match(/class="tool-row-toggle"/g)).toHaveLength(1);
    expect(html).not.toContain("tool-row-detail");
  });

  it("builds no row's details while every row is closed", () => {
    const result = done("c-devices", expandBody);
    const t = expandTool(true);
    const tableBlock = t.blocks.find((b) => b.id === "b-devices")!;
    const call = t.calls.find((c) => c.id === "c-devices")!;
    // The parsed body is cached per response, so these are the items the card reads. Only building a row's details reads `secret`.
    let reads = 0;
    for (const item of tableRows(call, result, tableBlock.listId)) Object.defineProperty(item, "secret", { enumerable: true, get: () => (reads++, "s") });
    const html = card("b-devices", stateOf([result]), t);
    expect(html.match(/class="tool-row-toggle"/g)).toHaveLength(2);
    expect(reads).toBe(0);
    expect(tableView(tableBlock, call, result).details?.[1].pairs).toEqual([{ label: "secret", value: "s" }]);
    expect(reads).toBe(2);
  });

  it("without the option the table is as before", () => {
    expect(card("b-devices", stateOf([done("c-devices", expandBody)]), expandTool(false))).not.toContain("tool-row-toggle");
  });
});

describe("when a block draws again", () => {
  type Compare = (a: Parameters<typeof BlockCard>[0], b: Parameters<typeof BlockCard>[0]) => boolean;
  const skips = (BlockCard as unknown as { compare: Compare }).compare;
  const props = (blockId: string, state: SessionState) => ({ block: tool.blocks.find((b) => b.id === blockId)!, tool, state, findRequest, actions });
  const before = stateOf([subscriber], { running: true, sending: ["c-devices"] });
  const landed = (r: CallResult) => ({ ...before, results: { ...before.results, [r.callId]: r }, sending: before.sending.filter((id) => id !== r.callId) });

  it("not when another call's answer lands", () => {
    const after = landed(done("c-devices", []));
    for (const id of ["b-subscriber", "b-invoices", "b-balance", "b-note", "b-suspend"]) expect(skips(props(id, before), props(id, after)), id).toBe(true);
  });
  it("when its own answer lands, the lookup ends, or a prop changes", () => {
    expect(skips(props("b-devices", before), props("b-devices", landed(done("c-devices", []))))).toBe(false);
    expect(skips(props("b-subscriber", before), props("b-subscriber", { ...before, running: false }))).toBe(false);
    expect(skips(props("b-subscriber", before), { ...props("b-subscriber", before), actions: { ...actions } })).toBe(false);
    expect(skips(props("b-subscriber", before), { ...props("b-subscriber", before), tool: { ...tool } })).toBe(false);
  });
});

describe("the board", () => {
  it("groups blocks into rows in order, up to three to a row", () => {
    const rows = blockRows(tool.blocks);
    expect(rows.map((r) => r.length)).toEqual([1, 3, 2, 2, 1, 2]);
    expect(rows.every((r) => r.length <= 3)).toBe(true);
  });

  it("draws every block of the example tool", () => {
    const html = renderToStaticMarkup(<ToolBoard tool={tool} state={stateOf([])} findRequest={findRequest} actions={actions} />);
    expect(html.match(/<section/g)).toHaveLength(tool.blocks.length);
  });
});

describe("InputControl", () => {
  it("renders a dropdown with its choices", () => {
    const html = renderToStaticMarkup(<InputControl input={{ name: "region", label: "Region", kind: "dropdown", options: ["EU", "US"], default: "US" }} value="" onChange={() => {}} onEnter={() => {}} />);
    expect(html).toContain("<select");
    expect(html).toContain("<option value=\"EU\"");
    expect(html).toContain("selected");
  });
});

function raw(callId: string, body: string, headers: [string, string][] = [], status = 200): CallResult {
  return { callId, name: callId, state: "done", status, durationMs: 80, response: { status, statusText: "OK", headers, body, sizeBytes: body.length, durationMs: 80 } };
}

describe("an empty value says why", () => {
  it("Fields: names the kind of a response that is not JSON, and the first missing step of a path", () => {
    const page = card("b-subscriber", stateOf([raw("c-subscriber", "<html><body>hi</body></html>", [["content-type", "text/html"]])]));
    expect(page).toContain("Response is HTML, not JSON");
    expect(page).toContain('data-empty="not-json"');
    expect(page).not.toContain("<dd>—</dd>");
    const miss = card("b-subscriber", stateOf([done("c-subscriber", { other: 1 })]));
    expect(miss).toContain("No field &quot;name&quot; in the response");
    expect(miss).toContain('data-empty="path-missing"');
  });

  it("Fields: a value that was found and is empty keeps the dash", () => {
    const html = card("b-subscriber", stateOf([done("c-subscriber", { name: null, joined: "2021-03-14", autoPay: false })]));
    expect(html).toContain("<dt>Name</dt><dd>—</dd>");
    expect(html).not.toContain("tool-empty");
  });

  it("Number and Status: the reason replaces the big dash and the badge", () => {
    const num = card("b-balance", stateOf([raw("c-account", "all fine", [["content-type", "text/plain"]])]));
    expect(num).toContain("Response is text, not JSON");
    expect(num).not.toContain("tool-number-value");
    const status = card("b-status", stateOf([done("c-account", { nothing: true })]));
    expect(status).toContain("No field &quot;status&quot; in the response");
    expect(status).not.toContain("tool-badge");
  });

  it("Table: not JSON, or no list, instead of \"No rows.\"", () => {
    const html = card("b-invoices", stateOf([raw("c-invoices", "<html></html>", [["content-type", "text/html"]])]));
    expect(html).toContain("Response is HTML, not JSON");
    expect(html).not.toContain("No rows.");
    expect(card("b-invoices", stateOf([done("c-invoices", { total: 3 })]))).toContain("No list in the response to show as rows");
    expect(card("b-invoices", stateOf([done("c-invoices", { invoices: [] })]))).toContain("No rows.");
  });

  it("shows the status, time and a header of any response, JSON or not", () => {
    const t: Tool = {
      ...tool,
      blocks: tool.blocks.map((b) => (b.id === "b-subscriber" ? { ...b, fields: ["@status", "@duration", "@header.x-total-count"].map((path) => ({ path, label: path, format: "text" as const })) } : b)),
    };
    const html = card("b-subscriber", stateOf([raw("c-subscriber", "<a/>", [["X-Total-Count", "42"]], 206)]), t);
    expect(html).toContain("<dt>@status</dt><dd>206</dd>");
    expect(html).toContain("<dt>@duration</dt><dd>80</dd>");
    expect(html).toContain("<dt>@header.x-total-count</dt><dd>42</dd>");
  });
});

describe("a GraphQL answer with errors and data", () => {
  const t: Tool = {
    ...tool,
    blocks: tool.blocks.map((b) => (b.id === "b-subscriber" ? { ...b, fields: [{ path: "$.data.name", label: "Name", format: "text" as const }] } : b)),
  };

  it("shows the errors and still fills the blocks from the data", () => {
    const body = JSON.stringify({ data: { name: "Ada" }, errors: [{ message: "Field x is not allowed" }] });
    const result: CallResult = { ...raw("c-subscriber", body), graphqlErrors: ["Field x is not allowed"] };
    const html = card("b-subscriber", stateOf([result]), t);
    expect(html).toContain("GraphQL errors");
    expect(html).toContain("Field x is not allowed");
    expect(html).toContain("<dt>Name</dt><dd>Ada</dd>");
    expect(html).toContain('data-state="http-error"');
  });

  it("shows only the errors when there is no data", () => {
    const body = JSON.stringify({ data: null, errors: [{ message: "boom" }] });
    const result: CallResult = { ...raw("c-subscriber", body), graphqlErrors: ["boom"] };
    const html = card("b-subscriber", stateOf([result]), t);
    expect(html).toContain("boom");
    expect(html).not.toContain("<dt>Name</dt>");
  });
});

describe("Use mode has no edit controls", () => {
  it("shows no pencil and no title button on the board", () => {
    const html = renderToStaticMarkup(<ToolBoard tool={tool} state={stateOf([subscriber])} findRequest={findRequest} actions={actions} />);
    expect(html).toContain("<dd>Ada Lovelace</dd>");
    expect(html).not.toContain("tool-edit-btn");
    expect(html).not.toContain("tool-title-btn");
    expect(html).toContain('<h3 class="tool-block-title">Subscriber</h3>');
  });
});

describe("colour rules and links in Use mode", () => {
  /** The sample tool with the first field of one block changed. */
  function withField(blockId: string, patch: Partial<Tool["blocks"][number]["fields"][number]>): Tool {
    return { ...tool, blocks: tool.blocks.map((b) => (b.id === blockId ? { ...b, fields: b.fields.map((f, i) => (i === 0 ? { ...f, ...patch } : f)) } : b)) };
  }
  const critical = { when: { op: "eq" as const, value: "suspended" }, tone: "critical" as const };

  it("a Fields value is a pill in its tone, and a value no rule matches stays plain text", () => {
    const t = withField("b-subscriber", { path: "$.state", rules: [critical] });
    expect(card("b-subscriber", stateOf([done("c-subscriber", { state: "suspended" })]), t)).toContain('<dd><span class="tool-badge tool-rule rule-critical">suspended</span></dd>');
    expect(card("b-subscriber", stateOf([done("c-subscriber", { state: "active" })]), t)).toContain("<dd>active</dd>");
  });

  it("a Table cell is a pill in its tone", () => {
    const t = withField("b-invoices", { rules: [{ when: { op: "contains" as const, value: "INV-2" }, tone: "warning" as const }] });
    const html = card("b-invoices", stateOf([done("c-invoices", { invoices: [{ number: "INV-1", amount: 40, paid: true }, { number: "INV-2", amount: 40, paid: false }] })]), t);
    expect(html).toContain('<span class="tool-badge tool-rule rule-warning">INV-2</span>');
    expect(html).toContain("<td>INV-1</td>");
  });

  it("a Number value takes the tone as a colour of its text", () => {
    const t = withField("b-balance", { rules: [{ when: { op: "gt" as const, value: "1000" }, tone: "good" as const }] });
    expect(card("b-balance", stateOf([done("c-account", { balance: 1250 })]), t)).toContain('class="tool-number-value rule-good"');
    expect(card("b-balance", stateOf([done("c-account", { balance: 5 })]), t)).toContain('class="tool-number-value"');
  });

  it("a link value is an anchor that opens outside the app, and only for http and https", () => {
    const t = withField("b-subscriber", { path: "$.url", format: "link" });
    const html = card("b-subscriber", stateOf([done("c-subscriber", { url: "https://example.com/a?b=1&c=2" })]), t);
    expect(html).toContain('<a class="tool-link" href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">https://example.com/a?b=1&amp;c=2</a>');
    const bad = card("b-subscriber", stateOf([done("c-subscriber", { url: "javascript:alert(1)" })]), t);
    expect(bad).toContain("<dd>javascript:alert(1)</dd>");
    expect(bad).not.toContain("<a ");
  });

  it("a link that also has a rule is one pill link", () => {
    const t = withField("b-subscriber", { path: "$.url", format: "link", rules: [{ when: { op: "not-empty" as const }, tone: "info" as const }] });
    expect(card("b-subscriber", stateOf([done("c-subscriber", { url: "https://example.com" })]), t)).toContain('<a class="tool-badge tool-rule rule-info tool-link" href="https://example.com"');
  });
});

describe("a reused answer in a block's header", () => {
  const at = new Date(Date.now() - 40_000).toISOString();
  it("says a kept answer was reused and how long ago it was fetched", () => {
    const html = card("b-subscriber", stateOf([{ ...subscriber, reused: "stored", sentAt: at }]));
    expect(html).toMatch(/Reused · fetched (40|41) s ago/);
    expect(html).toContain("Refresh sends it again");
  });
  it("marks an answer shared with an identical call sent at the same time", () => {
    expect(card("b-subscriber", stateOf([{ ...subscriber, reused: "in-flight" }]))).toContain(">Shared<");
  });
  it("says nothing for an answer sent for this call", () => {
    const html = card("b-subscriber", stateOf([{ ...subscriber, sentAt: at }]));
    expect(html).not.toContain("Reused");
    expect(html).not.toContain("Shared");
  });
});
