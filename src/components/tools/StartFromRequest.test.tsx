import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { sampleFindRequest } from "../../lib/tools/sample";
import type { SessionState } from "../../lib/tools/session";
import type { Suggestion } from "../../lib/tools/suggest";
import { newTool } from "../../lib/tools/tools";
import { BlockPage } from "./BlockPage";
import { StartFromRequest } from "./StartFromRequest";
import { StarterViews } from "./StarterViews";
import type { BoardActions } from "./ToolBlocks";
import { ToolBuild, type StarterHints } from "./ToolBuild";
import { toolFromRequest } from "../../lib/tools/fromRequest";
import { newRequest } from "../../lib/defaults";

const noop = () => {};
const actions: BoardActions = { onInput: noop, onRunKey: noop, onRetry: noop, onOpenRequest: noop, onCopy: noop, onPick: noop, onRunAction: noop };
const state: SessionState = { inputs: {}, results: {}, sending: [], writes: {}, writing: [], running: false, startedAt: null, viewing: null, recordId: null, answersFrom: null, lateAction: null, pending: [], error: null, stopped: false, loaded: true, refreshing: false, ranAt: null, refreshFailed: [], stamps: {}, recording: false, releasedFrom: null, answersLost: false };
const find = sampleFindRequest();

const view = (type: Suggestion["type"], why: string): Suggestion => ({ type, title: "T", why, fields: [{ path: "$.id", label: "ID", format: "text" }] });

describe("Start from a request", () => {
  it("is a button that opens the request picker", () => {
    const html = renderToStaticMarkup(<StartFromRequest onPick={noop} />);
    expect(html).toContain("Start from a request");
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-expanded="false"');
  });

  it("is on a block page with no request and no block, and only there", () => {
    const page = (tool = newTool()) => renderToStaticMarkup(<BlockPage tool={tool} state={state} findRequest={find} actions={actions} selectedId={null} onSelect={noop} onConnect={noop} onBlocks={noop} onAdd={noop} onDuplicate={noop} onDelete={noop} onStartFromRequest={noop} />);
    expect(page()).toContain("Start from a request");
    const withCall = toolFromRequest({ ...newRequest(), id: "r", name: "Orders", url: "https://x.test/orders" }, null).tool;
    expect(page(withCall)).not.toContain("Start from a request");
  });

  it("is left out of a block page that was not given a way to start", () => {
    const html = renderToStaticMarkup(<BlockPage tool={newTool()} state={state} findRequest={find} actions={actions} selectedId={null} onSelect={noop} onConnect={noop} onBlocks={noop} onAdd={noop} onDuplicate={noop} onDelete={noop} />);
    expect(html).not.toContain("Start from a request");
  });
});

describe("views offered after the sample", () => {
  it("shows the one on the page and the others that fit", () => {
    const html = renderToStaticMarkup(<StarterViews views={[view("table", "List of 3 orders"), view("json", "The response")]} shownIndex={0} onChoose={noop} onDismiss={noop} />);
    expect(html).toContain("List of 3 orders");
    expect(html).toContain("The response");
    expect(html).toContain("on the page");
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('aria-pressed="false"');
  });
});

describe("Build, for a tool made from a request", () => {
  const made = toolFromRequest({ ...newRequest(), id: "r", name: "Orders", url: "https://x.test/orders/{{orderId}}" }, null);
  const build = (starter: StarterHints | null, s: SessionState = state) =>
    renderToStaticMarkup(
      <ToolBuild tool={made.tool} dirty findRequest={() => ({ ...newRequest(), id: "r", name: "Orders", url: "https://x.test/orders/{{orderId}}" })} state={s} onChange={noop} onSave={noop} onDiscard={noop} onRunSample={noop} onStop={noop} actions={actions} starter={starter} onStarterView={noop} onStarterDismiss={noop} />,
    );

  it("asks for the inputs by name and says what to press, and shows Unsaved changes", () => {
    const html = build({ focusKey: 1, askFor: ["Order id"], views: null });
    expect(html).toContain("Type Order id, then press Run with sample.");
    expect(html).toContain("Unsaved changes");
    expect(html).toContain("Order id");
  });

  it("stops asking once there is an answer", () => {
    const html = build({ focusKey: 1, askFor: ["Order id"], views: null }, { ...state, running: true });
    expect(html).not.toContain("Type Order id");
  });

  it("lists the views that fit once the sample answered", () => {
    const html = build({ focusKey: 1, askFor: [], views: { list: [view("fields", "One record with 3 fields"), view("json", "The response")], shownIndex: 0 } });
    expect(html).toContain("Views that fit this answer");
    expect(html).toContain("One record with 3 fields");
  });

  it("shows nothing extra for a tool that was not made from a request", () => {
    const html = build(null);
    expect(html).not.toContain("Views that fit this answer");
    expect(html).not.toContain("then press Run with sample");
  });
});
