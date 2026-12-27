import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { addFoundList, findLists, pickMappingPath, setListShow, toggleListEntry } from "../../lib/tools/listBuilder";
import { sampleFindRequest, sampleTool } from "../../lib/tools/sample";
import type { SessionState } from "../../lib/tools/session";
import type { CallResult, Tool } from "../../lib/tools/types";
import { AnswersPanel } from "./AnswersPanel";
import { BlockPage } from "./BlockPage";
import { ConnectDialog, stepsFor } from "./ConnectDialog";
import { JsonTree } from "./JsonTree";
import { ListEntryControls, hasShowAs } from "./ListEntryControls";
import type { BoardActions } from "./ToolBlocks";
import { ToolSettingsDialog } from "./ToolSettingsDialog";
import { UnsavedDialog } from "./UnsavedDialog";

const find = sampleFindRequest();
const noop = () => {};
const actions: BoardActions = { onInput: noop, onRunKey: noop, onRetry: noop, onOpenRequest: noop, onCopy: noop, onPick: noop, onRunAction: noop };

function done(callId: string, body: unknown, status = 200, contentType = "application/json"): CallResult {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return {
    callId,
    name: callId,
    state: "done",
    status,
    durationMs: 5,
    response: { status, statusText: status === 200 ? "OK" : "Not Found", headers: [["content-type", contentType]], body: text, sizeBytes: text.length, durationMs: 5 },
  };
}

function stateOf(results: CallResult[] = [], extra: Partial<SessionState> = {}): SessionState {
  return {
    inputs: {},
    results: Object.fromEntries(results.map((r) => [r.callId, r])),
    sending: [],
    writes: {},
    writing: [],
    running: false,
    startedAt: null,
    viewing: null,
    recordId: null,
    answersFrom: null,
    lateAction: null,
    pending: [],
    error: null,
    stopped: false,
    loaded: true,
    refreshing: false,
    ranAt: null,
    refreshFailed: [],
    stamps: {},
    recording: false,
    releasedFrom: null,
    answersLost: false,
    ...extra,
  };
}

const subscriber = done("c-subscriber", { id: "100234", name: "Ada", joined: "2021-03-14", autoPay: true, account: { id: "A-77", planId: "P-5" } });

describe("AnswersPanel", () => {
  const render = (t = sampleTool(), s = stateOf([subscriber], { inputs: { subscriberId: "100234" } })) =>
    renderToStaticMarkup(
      <AnswersPanel
        tool={t}
        findRequest={find}
        state={s}
        onChange={noop}
        onAddField={noop}
        onAddNonJson={noop}
        onAddAction={noop}
        onRemoveMissingField={noop}
        onCallSettings={noop}
        onEditInputs={noop}
        onOpenRequest={noop}
        onRetry={noop}
        retryAlone={() => true}
      />,
    );

  it("shows the mockup heading, lookup subtitle, call headings, on-page fields and value previews", () => {
    const html = render();
    expect(html).toContain("Answers you can add");
    expect(html).toContain("From the lookup of 100234. Drag one onto the page.");
    expect(html).toContain("Subscriber");
    expect(html).toContain("on page");
    expect(html).toContain("&quot;100234&quot;");
    expect(html).toContain("Add another request");
  });

  it("explains write calls, deleted requests, failed calls, non-JSON answers and missing fields", () => {
    const t = sampleTool();
    t.calls[1] = { ...t.calls[1], requestId: "deleted" };
    const failed = done("c-usage", { error: "boom" }, 404);
    const plain = done("c-plan", "plain text answer", 200, "text/plain");
    const changedSub = done("c-subscriber", { id: "100234", name: "Ada", autoPay: true });
    const html = render(t, stateOf([changedSub, failed, plain]));
    expect(html).toContain("Write call. Never sent while editing.");
    expect(html).toContain("This request was deleted from the library.");
    expect(html).toContain("Returned 404 Not Found.");
    expect(html).toContain("This answer is not JSON");
    expect(html).toContain("not in this answer");
  });

  it("shows a loop as an error", () => {
    const t = sampleTool();
    t.calls[0] = { ...t.calls[0], mappings: { subscriberId: { call: { callId: "c-account", path: "$.id" } } } };
    const html = render(t, stateOf());
    expect(html).toContain('role="alert"');
    expect(html).toContain("wait on each other");
    expect(html).toContain("in-loop");
  });
});

describe("Call settings in ConnectDialog", () => {
  const customer = { devices: [{ model: "Pixel 9", imei: "3501", services: [{ id: "s1" }] }, { model: "iPad", imei: "3502", services: [] }], plans: [{ id: "p1" }] };
  const render = (t: Tool, callId = "c-devices", results: CallResult[] = []) =>
    renderToStaticMarkup(<ConnectDialog tool={t} target={{ callId }} findRequest={find} state={stateOf(results)} onRunSample={noop} onStop={noop} onCancel={noop} onDone={noop} />);
  const withList = () => addFoundList(sampleTool(), "c-devices", findLists(customer)[0]).tool;

  it("includes call name, Write call, Ask me to pick a row, and ListsSection", () => {
    const out = render(withList(), "c-devices", [done("c-devices", customer)]);
    expect(out).toContain("Call settings: Devices");
    expect(out).toContain("Write call");
    expect(out).toContain("Lists in Devices");
    expect(out).toContain("2 items");
    expect(out).toContain("+ Plans (1)");
  });

  it("offers Use lists instead for a legacy pick-a-row call", () => {
    const t = sampleTool();
    t.calls = t.calls.map((c) => (c.id === "c-devices" ? { ...c, pickRow: { listPath: "$.devices", labelPath: "$.model" } } : c));
    const out = render(t);
    expect(out).toContain("Use lists instead");
    expect(out).toContain("$.devices");
  });
});

describe("Connect dialog with lists", () => {
  const customer = { devices: [{ model: "Pixel 9", imei: "3501" }, { model: "iPad", imei: "3502" }] };
  const readsList = () => pickMappingPath(sampleTool(), "c-account", "accountId", "c-devices", customer, "$.devices[0].imei");

  it("asks which item a value reads, with the breadcrumb and what the answer gives", () => {
    const t = readsList();
    const listId = t.calls.find((c) => c.id === "c-devices")!.lists![0].id;
    const state = stateOf([done("c-devices", customer)]);
    state.results["c-devices"] = { ...state.results["c-devices"], picks: { [listId]: { index: 1, key: "iPad" } } };
    const html = renderToStaticMarkup(<ConnectDialog tool={t} target={{ callId: "c-account" }} findRequest={find} state={state} onRunSample={noop} onStop={noop} onCancel={noop} onDone={noop} />);
    expect(html).toContain("Which devices?");
    expect(html).toContain("Same as the list (row you pick)");
    for (const label of ["The row I pick", "First", "Last", "Row number", "First where…", "All, joined", "How many"]) expect(html).toContain(label);
    expect(html.replace(/<[^>]+>/g, "")).toContain("Devices › Devices › row you pick › imei");
    expect(html.replace(/<[^>]+>/g, "")).toContain("From the answer: 3502");
  });

  it("explains why a value cannot be read yet", () => {
    const t = readsList();
    const html = renderToStaticMarkup(<ConnectDialog tool={t} target={{ callId: "c-account" }} findRequest={find} state={stateOf([done("c-devices", customer)])} onRunSample={noop} onStop={noop} onCancel={noop} onDone={noop} />);
    expect(html).toContain("No row picked in Devices");
  });

  it("says a list was removed instead of showing a choice", () => {
    const t = readsList();
    const gone = { ...t, calls: t.calls.map((c) => (c.id === "c-devices" ? { ...c, lists: [] } : c)) };
    const html = renderToStaticMarkup(<ConnectDialog tool={gone} target={{ callId: "c-account" }} findRequest={find} state={stateOf([done("c-devices", customer)])} onRunSample={noop} onStop={noop} onCancel={noop} onDone={noop} />);
    expect(html).toContain("This list was removed");
    expect(html.replace(/<[^>]+>/g, "")).toContain("a removed list");
  });
});

describe("block page", () => {
  const render = (selectedId: string | null = null, t = sampleTool()) =>
    renderToStaticMarkup(<BlockPage tool={t} state={stateOf([subscriber])} findRequest={find} actions={actions} selectedId={selectedId} onSelect={noop} onConnect={noop} onBlocks={noop} onAdd={noop} onDuplicate={noop} onDelete={noop} />);

  it("renders each block with a handle, Drop here slot, and a ⋯ menu for the rest", () => {
    const html = render();
    expect(html).toContain('draggable="true"');
    expect(html).toContain("More actions: Subscriber");
    expect(html).toContain("Drop here");
    expect(html).toContain("Actions do not run while editing.");
    expect(html).toContain("<dd>Ada</dd>");
  });

  it("puts blocks of one row side by side on the 12-column grid", () => {
    const html = render();
    expect(html).toContain('data-span="12"');
    expect(html).toContain('data-span="4"');
    expect(html).toContain('data-span="6"');
  });

  it("renders a keyboard-accessible right-edge resize handle on every block", () => {
    const html = render();
    expect(html).toContain('role="separator"');
    expect(html).toContain('aria-orientation="vertical"');
    expect(html).toContain('aria-label="Resize Subscriber, Third (1/3)"');
    expect(html).toContain('aria-valuenow="4"');
  });

  it("renders sections, including empty sections and section controls", () => {
    const t: Tool = {
      ...sampleTool(),
      layout: {
        sections: [
          { id: "s1", title: "Overview" },
          { id: "s2", title: "Empty draft" },
        ],
        tabs: true,
      },
      blocks: sampleTool().blocks.map((b, i) => (i === 0 ? { ...b, sectionId: "s1", span: 9 } : b)),
    };
    const html = renderToStaticMarkup(
      <BlockPage
        tool={t}
        state={stateOf([subscriber])}
        findRequest={find}
        actions={actions}
        selectedId={null}
        onSelect={noop}
        onConnect={noop}
        onBlocks={noop}
        onTool={noop}
        onAdd={noop}
        onDuplicate={noop}
        onDelete={noop}
      />,
    );
    expect(html).toContain("Add section");
    expect(html).toContain("Tabs in Use");
    expect(html).toContain('value="Overview"');
    expect(html).toContain('value="Empty draft"');
    expect(html).toContain("Empty · hidden in Use");
    expect(html).toContain('data-span="9"');
    expect(html).toContain(">3/4<");
    expect(html).toContain("Pinned above tabs");
  });

  it("marks the selected block", () => {
    expect(render("b-subscriber")).toContain("build-block selected");
    expect(render()).not.toContain("build-block selected");
  });

  it("offers the slash menu and Add block", () => {
    const html = render();
    expect(html).toContain("Type / to add a block");
    expect(html).toContain("Add block");
  });

  it("is empty-friendly", () => {
    const t = sampleTool();
    t.blocks = [];
    expect(render(null, t)).toContain("Drag a field from Answers");
  });

  describe("edit in place", () => {
    const account = done("c-account", { status: "active", balance: 12.5 });
    const invoices = done("c-invoices", [{ number: "I-1", amount: 5, paid: true }]);
    const full = (t = sampleTool()) =>
      renderToStaticMarkup(<BlockPage tool={t} state={stateOf([subscriber, account, invoices])} findRequest={find} actions={actions} selectedId={null} onSelect={noop} onConnect={noop} onBlocks={noop} onAdd={noop} onDuplicate={noop} onDelete={noop} />);
    const count = (html: string, needle: string) => html.split(needle).length - 1;

    it("puts a pencil on each field row, each table column heading and a number or status value", () => {
      const html = full();
      expect(html).toContain('aria-label="Edit Name"');
      expect(html).toContain('aria-label="Edit Customer since"');
      expect(html).toContain('aria-label="Edit Auto-pay"');
      expect(html).toContain('aria-label="Edit column Invoice"');
      expect(html).toContain('aria-label="Edit column Amount"');
      expect(html).toContain('aria-label="Edit Balance"');
      expect(html).toContain('aria-label="Edit Status"');
      expect(html).toContain('aria-haspopup="dialog"');
      expect(count(html, 'class="tool-edit-btn"')).toBe(8);
    });

    it("lets the block title be edited in place", () => {
      const html = full();
      expect(html).toContain('aria-label="Rename block Subscriber"');
      expect(html).toContain('class="tool-title-btn"');
    });

    it("leaves a block with no fields without a pencil", () => {
      const t = sampleTool();
      t.blocks = t.blocks.map((b) => (b.id === "b-subscriber" ? { ...b, fields: [] } : b));
      const html = full(t);
      expect(html).not.toContain('aria-label="Edit Name"');
      expect(html).toContain("No fields picked.");
    });

    it("points a column's pencil at its own field when another column is hidden", () => {
      const t = sampleTool();
      t.blocks = t.blocks.map((b) => (b.id === "b-invoices" ? { ...b, fields: b.fields.map((f, i) => (i === 0 ? { ...f, hidden: true } : f)) } : b));
      const html = full(t);
      expect(html).not.toContain('aria-label="Edit column Invoice"');
      expect(html).toContain('aria-label="Edit column Amount"');
      expect(html).toContain('aria-label="Edit column Paid"');
    });
  });
});

describe("Connect dialog", () => {
  const tool = sampleTool();
  const dialog = (blockId: string, results: CallResult[] = [], t = tool) =>
    renderToStaticMarkup(<ConnectDialog tool={t} target={{ blockId }} findRequest={find} state={stateOf(results)} onRunSample={noop} onStop={noop} onCancel={noop} onDone={noop} />);

  it("has the four steps for a data block", () => {
    expect(stepsFor(tool.blocks.find((b) => b.id === "b-subscriber"))).toEqual(["request", "fill", "fields", "format"]);
    expect(stepsFor(tool.blocks.find((b) => b.id === "b-note"))).toEqual(["note"]);
    expect(stepsFor(tool.blocks.find((b) => b.id === "b-input"))).toEqual(["input"]);
    expect(stepsFor(tool.blocks.find((b) => b.id === "b-suspend"))).toEqual(["request", "fill", "format"]);
    expect(stepsFor(undefined)).toEqual(["fill"]);
    const html = dialog("b-subscriber");
    for (const s of ["Request", "Values", "Fields", "Labels"]) expect(html).toContain(s);
  });

  it("shows Done only on the last step, with Next before it", () => {
    const html = dialog("b-subscriber");
    expect(html).toContain("Next");
    expect(html).not.toMatch(/>Done</);
    expect(html).not.toContain('class="send"');
    const note = dialog("b-note");
    expect(note).toMatch(/>Done</);
    expect(note).not.toContain("Next");
  });

  it("step 1 lists the tool's calls with the chosen one checked", () => {
    const html = dialog("b-subscriber");
    expect(html).toContain("Which request fills this block?");
    expect(html).toMatch(/checked=""[^>]*\/><span class="cd-call-name">Subscriber/);
    expect(html).toContain("Add another saved request");
  });
});

describe("tree and settings", () => {
  it("the sample tree shows paths to click", () => {
    const html = renderToStaticMarkup(<JsonTree sample={{ name: "Ada", account: { id: "A-77" }, items: [1, 2, 3, 4, 5] }} isPicked={(p) => p === "$.name"} onPick={noop} label="Sample" />);
    expect(html).toContain('data-path="$.name"');
    expect(html).toContain('data-path="$.account.id"');
    expect(html).toContain('data-path="$.items[0]"');
    expect(html).not.toContain('data-path="$.items[3]"');
    expect(html).toContain("2 more like these");
    expect(html).toContain("json-line picked");
  });

  it("the settings dialog shows inputs and lookup settings", () => {
    const html = renderToStaticMarkup(<ToolSettingsDialog tool={sampleTool()} onChange={noop} onClose={noop} />);
    expect(html).toContain("Subscriber ID");
    expect(html).toContain("Add input");
    expect(html).toContain("Look up when the tool is opened");
  });

  it("the settings dialog offers the refresh choices, with the tool's own selected", () => {
    const render = (t: Tool) => renderToStaticMarkup(<ToolSettingsDialog tool={t} onChange={noop} onClose={noop} />);
    const html = render({ ...sampleTool(), refresh: { everySeconds: 900 } });
    expect(html).toContain("Refresh by itself");
    for (const label of ["Off", "Every 30 s", "Every 1 min", "Every 5 min", "Every 15 min"]) expect(html).toContain(`>${label}<`);
    expect(html).toMatch(/<option value="900" selected="">Every 15 min</);
    expect(render(sampleTool())).toMatch(/<option value="" selected="">Off</);
  });

  it("the settings dialog includes the Layout tabs option, disabled until a section exists", () => {
    const plain = renderToStaticMarkup(<ToolSettingsDialog tool={sampleTool()} onChange={noop} onClose={noop} />);
    expect(plain).toContain("Show sections as tabs in Use mode");
    expect(plain).toMatch(/<input type="checkbox" disabled=""\/><span>Show sections as tabs in Use mode/);

    const withTabs: Tool = { ...sampleTool(), layout: { sections: [{ id: "s1", title: "Main" }], tabs: true } };
    const enabled = renderToStaticMarkup(<ToolSettingsDialog tool={withTabs} onChange={noop} onClose={noop} />);
    expect(enabled).toMatch(/<input type="checkbox" checked=""\/><span>Show sections as tabs in Use mode/);
  });

  it("the unsaved dialog offers Save, Discard and Keep editing, and explains why Save is not possible", () => {
    const html = renderToStaticMarkup(<UnsavedDialog toolName="T" onSave={noop} onDiscard={noop} onCancel={noop} />);
    expect(html).toContain("Keep editing");
    expect(html).toContain("Discard");
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>Save/);
    const blocked = renderToStaticMarkup(<UnsavedDialog toolName="T" blocked="A needs its own result." onSave={noop} onDiscard={noop} onCancel={noop} />);
    expect(blocked).toContain("A needs its own result.");
    expect(blocked).toMatch(/disabled=""[^>]*>Save/);
  });
});

describe("Show as, under a field that shows a whole list", () => {
  const sample = { servItems: [{ name: "Roaming", id: 1 }, { name: "Voicemail", id: 2 }], tags: ["CID", "VM"], name: "Ada" };
  const base = (type: "fields" | "number" = "fields") => {
    const t = sampleTool();
    return { ...t, blocks: t.blocks.map((b) => (b.id === "b-subscriber" ? { ...b, type, callId: "c-devices", fields: [] } : b)) };
  };
  const render = (t: ReturnType<typeof base>) => {
    const block = t.blocks.find((b) => b.id === "b-subscriber")!;
    const call = t.calls.find((c) => c.id === "c-devices")!;
    return renderToStaticMarkup(<ListEntryControls work={t} setWork={noop} block={block} index={0} call={call} state={stateOf([done("c-devices", sample)])} sample={sample} onReveal={noop} onTableAdded={noop} />);
  };

  it("offers every way to show the list, with the size of the list", () => {
    const out = render(toggleListEntry(base(), "b-subscriber", sample, "$.servItems")!);
    expect(out).toContain("List · 2 items");
    for (const label of ["Table in this block", "Joined values", "How many", "Its own Table block", "One item&#x27;s fields", "JSON"]) expect(out).toContain(label);
    expect(out).toMatch(/<option value="table" selected="">Table in this block/);
  });

  it("Table: one checkbox per key found in the items, the first ones on, and the row cap", () => {
    const mixed = { servItems: [{ name: "Roaming", id: 1, tier: "a" }, { name: "Voicemail", id: 2, extra: true, features: ["x"] }] };
    const t = base();
    const made = toggleListEntry(t, "b-subscriber", mixed, "$.servItems")!;
    const block = made.blocks.find((b) => b.id === "b-subscriber")!;
    const call = made.calls.find((c) => c.id === "c-devices")!;
    const out = renderToStaticMarkup(<ListEntryControls work={made} setWork={noop} block={block} index={0} call={call} state={stateOf([done("c-devices", mixed)])} sample={mixed} onReveal={noop} onTableAdded={noop} />);
    expect(out).toContain("Columns");
    for (const key of ["name", "id", "tier", "extra", "features"]) expect(out).toContain(`aria-label="Column $.${key} of Serv items"`);
    expect(out.match(/type="checkbox"[^>]*checked=""/g)).toHaveLength(3);
    expect(out).toContain("Rows shown");
    expect(out).toContain('value="5"');
  });

  it("Table is not offered for a list of plain values by default, but is in the menu", () => {
    const out = render(toggleListEntry(base(), "b-subscriber", sample, "$.tags")!);
    expect(out).toMatch(/<option value="joined" selected="">Joined values/);
    expect(out).toContain('<option value="table">Table in this block');
  });

  it("asks which key to join and with what, and offers the filter", () => {
    const out = render(setListShow(toggleListEntry(base(), "b-subscriber", sample, "$.servItems")!, "b-subscriber", 0, sample, "joined"));
    expect(out).toMatch(/<option value="joined" selected="">Joined values/);
    expect(out).toContain('value="$.name"');
    expect(out).toContain("Separator");
    expect(out).toContain("Only where…");
  });

  it("has no Table block choice in a single-value block", () => {
    const out = render(toggleListEntry(base("number"), "b-subscriber", sample, "$.tags")!);
    expect(out).not.toContain("Its own Table block");
    expect(out).not.toContain("Table in this block");
    expect(out).toContain("Joined values");
  });

  it("is on a saved plain field whose value is a list, as JSON, and not on a plain value", () => {
    const t = base();
    t.blocks = t.blocks.map((b) => (b.id === "b-subscriber" ? { ...b, fields: [{ path: "$.servItems", label: "Items", format: "text" as const }, { path: "$.name", label: "Name", format: "text" as const }] } : b));
    const block = t.blocks.find((b) => b.id === "b-subscriber")!;
    const call = t.calls.find((c) => c.id === "c-devices")!;
    expect(hasShowAs(call, block, 0, sample)).toBe(true);
    expect(hasShowAs(call, block, 1, sample)).toBe(false);
    expect(render(t)).toMatch(/<option value="json" selected="">JSON/);
  });
});
