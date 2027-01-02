import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { isPicked, togglePath } from "../../lib/tools/builder";
import { pickMappingPath } from "../../lib/tools/listBuilder";
import { sampleFindRequest, sampleTool } from "../../lib/tools/sample";
import { newBlock, newCall, newTool } from "../../lib/tools/tools";
import type { CallResult } from "../../lib/tools/types";
import type { SessionState } from "../../lib/tools/session";
import type { Paginate, Tool, ToolCall, Transform } from "../../lib/tools/types";
import { ConnectDialog, PaginateEditor, ResponseDetails, StepFields } from "./ConnectDialog";

const sample: CallResult = {
  callId: "c-subscriber",
  name: "Subscriber",
  state: "done",
  status: 200,
  durationMs: 87,
  response: { status: 200, statusText: "OK", headers: [["Content-Type", "application/xml"], ["X-Total-Count", "42"]], body: "<a/>", sizeBytes: 4, durationMs: 87 },
};

describe("ResponseDetails (the picker's @status, @duration and header fields)", () => {
  it("lists the status, the time and each header of the sample response as pickable values", () => {
    const html = renderToStaticMarkup(<ResponseDetails result={sample} label="Response details" isPicked={() => false} onPick={() => {}} />);
    for (const path of ["@status", "@duration", "@header.content-type", "@header.x-total-count"]) expect(html).toContain(`data-path="${path}"`);
    expect(html).toContain(">200<");
    expect(html).toContain(">87 ms<");
    expect(html).toContain(">42<");
  });

  it("marks the ones already picked, and shows nothing without a response", () => {
    const html = renderToStaticMarkup(<ResponseDetails result={sample} label="Response details" isPicked={(p) => p === "@status"} onPick={() => {}} />);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(renderToStaticMarkup(<ResponseDetails result={undefined} label="x" isPicked={() => false} onPick={() => {}} />)).toBe("");
    expect(renderToStaticMarkup(<ResponseDetails result={{ callId: "a", name: "A", state: "network-error", error: "refused" }} label="x" isPicked={() => false} onPick={() => {}} />)).toBe("");
  });
});

describe("clicking a response detail", () => {
  it("adds it to a block as a labelled field, and a second click takes it off", () => {
    const block = newBlock("fields", 0, { callId: "c-subscriber", fields: [] });
    const picked = togglePath(block, "@header.x-total-count", undefined);
    expect(picked.fields).toEqual([{ path: "@header.x-total-count", label: "x-total-count header", format: "text" }]);
    expect(isPicked(picked, "@header.x-total-count")).toBe(true);
    expect(togglePath(picked, "@header.x-total-count", undefined).fields).toEqual([]);
    expect(togglePath(newBlock("number", 0, { callId: "c-subscriber", fields: [] }), "@duration", undefined).fields[0].label).toBe("Duration");
  });

  it("fills a placeholder of another request from it", () => {
    const t = pickMappingPath(sampleTool(), "c-account", "accountId", "c-subscriber", undefined, "@header.x-total-count");
    expect(t.calls.find((c) => c.id === "c-account")!.mappings.accountId.call).toEqual({ callId: "c-subscriber", path: "@header.x-total-count" });
  });
});

describe("PaginateEditor (the Pages setting of a call)", () => {
  const call = sampleTool().calls.find((c) => c.id === "c-subscriber")!;
  const state = (result?: CallResult): SessionState => ({ inputs: {}, results: result ? { [call.id]: result } : {}, sending: [], writes: {}, writing: [], running: false, startedAt: null, viewing: null, recordId: null, answersFrom: null, lateAction: null, pending: [], error: null, stopped: false, loaded: true, refreshing: false, ranAt: null, refreshFailed: [], stamps: {}, recording: false, releasedFrom: null, answersLost: false });
  const render = (c: ToolCall, result?: CallResult) => renderToStaticMarkup(<PaginateEditor setWork={() => {}} call={c} state={state(result)} onRunSample={() => {}} />);
  const json = (body: unknown, headers: [string, string][] = []): CallResult => {
    const text = JSON.stringify(body);
    return { callId: call.id, name: "S", state: "done", status: 200, durationMs: 5, response: { status: 200, statusText: "OK", headers, body: text, sizeBytes: text.length, durationMs: 5 } };
  };

  it("is off by default, with just the switch", () => {
    const html = render(call);
    expect(html).toContain("Fetch every page");
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain('data-state="unchecked"');
    expect(html).not.toContain("The next page is asked for with");
  });

  it("shows the style and its fields once on, with the paths of the sample to pick", () => {
    const setting: Paginate = { kind: "cursor", cursorPath: "$.meta.cursor", param: "after", itemsPath: "$.data" };
    const html = render({ ...call, paginate: setting }, json({ data: [{ id: 1 }], meta: { cursor: "abc" } }));
    expect(html).toContain("checked");
    expect(html).toContain("A cursor to send back");
    expect(html).toContain("Where the cursor is");
    expect(html).toContain("Send it as the query parameter");
    expect(html).toContain("Where the list is on each page");
    for (const path of ["$.meta.cursor", "$.data"]) expect(html).toContain(`>${path}</button>`);
    expect(html).toContain('aria-pressed="true"');
    expect(html).not.toContain("Fill in every field");
  });

  it("shows the fields of each style", () => {
    expect(render({ ...call, paginate: { kind: "page", param: "page", start: 1, itemsPath: "$" } })).toContain("First page is");
    const offset = render({ ...call, paginate: { kind: "offset", param: "offset", size: 25, sizeParam: "limit", itemsPath: "$" } });
    expect(offset).toContain("Items on a full page");
    expect(offset).toContain("Page size parameter");
    expect(render({ ...call, paginate: { kind: "next-link", path: "@header.link", itemsPath: "$" } }, json([], [["Link", '<x>; rel="next"']]))).toContain(">@header.link</button>");
  });

  it("says when a field is missing and offers a lookup when there is none", () => {
    const html = render({ ...call, paginate: { kind: "page", param: "", start: 1, itemsPath: "$" } });
    expect(html).toContain("Fill in every field above");
    expect(html).toContain("Look up");
  });

  it("reports what the lookup fetched", () => {
    const withRun = { ...json({ data: [] }), pageRun: { pages: 3, stoppedReason: "Stopped after page 3: 500" } };
    expect(render({ ...call, paginate: { kind: "page", param: "page", start: 1, itemsPath: "$.data" } }, withRun)).toContain("The lookup fetched 3 pages. Stopped after page 3: 500.");
  });
});

describe("suggested views in the Connect dialog (static markup)", () => {
  const find = sampleFindRequest();
  const noop = () => {};
  const bare: Tool = { ...sampleTool(), blocks: [] };
  const body = JSON.stringify({ orders: Array.from({ length: 42 }, (_, i) => ({ id: i, name: "n" })) });
  const result: CallResult = { callId: "c-subscriber", name: "Subscriber", state: "done", status: 200, durationMs: 5, response: { status: 200, statusText: "OK", headers: [["Content-Type", "application/json"]], body, sizeBytes: body.length, durationMs: 5 } };
  const state = (results: CallResult[]): SessionState => ({ inputs: {}, results: Object.fromEntries(results.map((r) => [r.callId, r])), sending: [], writes: {}, writing: [], running: false, startedAt: null, viewing: null, recordId: null, answersFrom: null, lateAction: null, pending: [], error: null, stopped: false, loaded: true, refreshing: false, ranAt: null, refreshFailed: [], stamps: {}, recording: false, releasedFrom: null, answersLost: false });
  const render = (tool: Tool, results: CallResult[]) =>
    renderToStaticMarkup(<ConnectDialog tool={tool} target={{ callId: "c-subscriber" }} findRequest={find} state={state(results)} onRunSample={noop} onStop={noop} onCancel={noop} onDone={noop} />);

  it("offers cards with a short why once the sample has run, and a way to set up by hand", () => {
    const html = render(bare, [result]);
    expect(html).toContain('aria-label="Suggested views"');
    expect(html).toContain("List of 42 orders");
    expect(html).toContain("Set up by hand");
  });

  it("offers nothing before the sample has run", () => {
    expect(render(bare, [])).not.toContain("Suggested views");
  });

  it("offers nothing for a call a block already shows", () => {
    const shown = { ...bare, blocks: [newBlock("table", 0, { callId: "c-subscriber" })] };
    expect(render(shown, [result])).not.toContain("Suggested views");
  });
});

describe("the Fields step for a list that has steps (static markup)", () => {
  const orders = [{ id: "o1", status: "failed" }, { id: "o2", status: "paid" }, { id: "o3", status: "failed" }];
  const body = JSON.stringify({ orders });
  const result: CallResult = { callId: "c", name: "Orders", state: "done", status: 200, durationMs: 5, response: { status: 200, statusText: "OK", headers: [["Content-Type", "application/json"]], body, sizeBytes: body.length, durationMs: 5 } };
  const state: SessionState = { inputs: {}, results: { c: result }, sending: [], writes: {}, writing: [], running: false, startedAt: null, viewing: null, recordId: null, answersFrom: null, lateAction: null, pending: [], error: null, stopped: false, loaded: true, refreshing: false, ranAt: null, refreshFailed: [], stamps: {}, recording: false, releasedFrom: null, answersLost: false };
  const steps: Transform[] = [{ kind: "where", path: "$.status", op: "eq", value: "failed" }, { kind: "group", by: "", aggregates: [{ name: "count", fn: "count" }] }];
  const render = (transforms?: Transform[], type: "number" | "table" = "number") => {
    const list = { id: "l", name: "Orders", path: "$.orders", labelPath: "$.id", choose: { kind: "index" as const, index: 0 }, ...(transforms ? { transforms } : {}) };
    const call: ToolCall = { ...newCall("r", "Orders"), id: "c", lists: [list] };
    const block = newBlock(type, 0, { id: "b", callId: "c", ...(type === "table" ? { listId: "l" } : {}) });
    const tool: Tool = { ...newTool("T"), calls: [call], blocks: [block] };
    return renderToStaticMarkup(<StepFields work={tool} setWork={() => {}} block={block} setBlock={() => {}} call={call} state={state} onRunSample={() => {}} onStop={() => {}} />);
  };

  it("lists the keys of the items after the steps, next to the response's own", () => {
    const html = render(steps);
    expect(html).toContain("Orders, after its steps");
    expect(html.match(/data-path="\$\.count"/g)).toHaveLength(1);
    expect(html).toContain('data-path="$.orders"');
  });

  it("has no such list for a list without steps, or for a table, which already reads the reshaped rows", () => {
    expect(render()).not.toContain("after its steps");
    expect(render(steps, "table")).not.toContain("after its steps");
  });
});

describe("Reuse answers (a lookup call's opt-in cacheSeconds, in the Values step)", () => {
  const find = sampleFindRequest();
  const noop = () => {};
  const state: SessionState = { inputs: {}, results: {}, sending: [], writes: {}, writing: [], running: false, startedAt: null, viewing: null, recordId: null, answersFrom: null, lateAction: null, pending: [], error: null, stopped: false, loaded: true, refreshing: false, ranAt: null, refreshFailed: [], stamps: {}, recording: false, releasedFrom: null, answersLost: false };
  const render = (tool: Tool, callId: string) => renderToStaticMarkup(<ConnectDialog tool={tool} target={{ callId }} findRequest={find} state={state} onRunSample={noop} onStop={noop} onCancel={noop} onDone={noop} />);
  const field = (html: string) => html.match(/<section class="cd-paginate" aria-label="Reuse answers">.*?<\/section>/)?.[0];

  it("is offered for a lookup call, empty (off) until a time is typed, bounded to one day", () => {
    const html = field(render(sampleTool(), "c-subscriber"));
    expect(html).toContain('min="1"');
    expect(html).toContain('max="86400"');
    expect(html).toContain('value=""');
    expect(html).toContain('placeholder="Off"');
  });

  it("shows the time a call keeps", () => {
    const t = sampleTool();
    const tool = { ...t, calls: t.calls.map((c) => (c.id === "c-subscriber" ? { ...c, cacheSeconds: 300 } : c)) };
    expect(field(render(tool, "c-subscriber"))).toContain('value="300"');
  });

  it("is not offered for a write call", () => {
    expect(field(render(sampleTool(), "c-suspend"))).toBeUndefined();
  });
});
