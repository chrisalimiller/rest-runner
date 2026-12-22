import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { sampleFindRequest, sampleTool } from "../../lib/tools/sample";
import type { SessionState } from "../../lib/tools/session";
import type { Tool } from "../../lib/tools/types";
import type { BoardActions } from "./ToolBlocks";
import { ToolUse, mayTakeFocus } from "./ToolUse";

const tool = sampleTool();
const actions: Omit<BoardActions, "onRunKey"> = { onInput: () => {}, onRetry: () => {}, onOpenRequest: () => {}, onCopy: () => {}, onPick: () => {}, onRunAction: () => {} };
const base: SessionState = { inputs: {}, results: {}, sending: [], writes: {}, writing: [], running: false, startedAt: null, viewing: null, recordId: null, answersFrom: null, lateAction: null, pending: [], error: null, stopped: false, loaded: true, refreshing: false, ranAt: null, refreshFailed: [], stamps: {}, recording: false, releasedFrom: null, answersLost: false };

function page(state: SessionState, t: Tool = tool, refreshPaused: string | null = null): string {
  return renderToStaticMarkup(
    <ToolUse tool={t} state={state} findRequest={sampleFindRequest()} environment={null} problems={[]} refreshPaused={refreshPaused} onRefreshChange={() => {}} onLookup={() => {}} onStop={() => {}} onCopyAll={() => {}} onSaveHtml={() => {}} actions={actions} />,
  );
}

describe("ToolUse header", () => {
  it("puts the input and Look up in one form, with no separate Input block", () => {
    const html = page(base);
    expect(html).toContain("Subscriber ID");
    expect(html.match(/>Look up</g)).toHaveLength(1);
    expect(html).not.toContain('data-block="input"');
    expect(html).not.toContain("tool-status-line");
  });

  it("marks a saved lookup and says nothing was sent", () => {
    const viewing = { id: "r1", startedAt: new Date(Date.now() - 3 * 3600_000).toISOString(), inputs: { subscriberId: "42" }, environmentName: "Dev" } as unknown as SessionState["viewing"];
    const html = page({ ...base, viewing, startedAt: viewing!.startedAt });
    expect(html).toContain("tool-status saved");
    expect(html).toContain("Saved lookup");
    expect(html).toContain("Nothing was sent");
  });

  it("a fresh lookup is not tinted", () => {
    expect(page({ ...base, startedAt: new Date().toISOString() })).not.toContain("tool-status saved");
  });

  it("shows a loading line instead of the blocks while answers are read back from history", () => {
    const html = page({ ...base, releasedFrom: "r1", startedAt: new Date().toISOString(), results: { "c-subscriber": { callId: "c-subscriber", name: "S", state: "done", status: 200, response: { status: 200, statusText: "OK", headers: [], body: "", sizeBytes: 0, durationMs: 1 } } } });
    expect(html).toContain("Loading the last answers");
    expect(html).not.toContain("data-block=");
    expect(html).not.toContain("Not looked up yet");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Copy all/);
  });

  it("says when answers let go from memory can't be read back, and asks for a new lookup", () => {
    const html = page({ ...base, answersLost: true });
    expect(html).toContain("The last answers could not be restored from history. Look up to get them again.");
    expect(html).not.toContain("Look up to fill these in");
    expect(html).not.toContain("Not looked up yet.</span>");
  });
});

describe("ToolUse inputs", () => {
  const rich: Tool = {
    ...tool,
    inputs: [
      { name: "days", label: "Days back", kind: "number", min: 1, default: "7" },
      { name: "when", label: "Period", kind: "date-range" },
      { name: "dry", label: "Dry run", kind: "toggle" },
      { name: "acct", label: "Account", kind: "select-from-call", source: { callId: "c-subscriber", listPath: "$.items", labelPath: "name", valuePath: "id" } },
    ],
  };

  it("shows the control of each kind in the header, in order", () => {
    const html = page(base, rich);
    const at = ["Days back", "Period", "Dry run", "Account"].map((l) => html.indexOf(l));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(html).toContain('type="number"');
    expect(html).toContain("<fieldset");
    expect(html).toContain('role="switch"');
    expect(html).toContain("Look up to load the choices");
  });

  it("fills the dropdown from the finished call, and shows the typed value", () => {
    const body = JSON.stringify({ items: [{ id: "A1", name: "Alpha" }, { id: "B2", name: "Beta" }] });
    const result = { callId: "c-subscriber", name: "Subscriber", state: "done" as const, status: 200, response: { status: 200, statusText: "", headers: [], body, sizeBytes: body.length, durationMs: 1 } };
    const html = page({ ...base, inputs: { acct: "B2", days: "30", when: "2026-01-01/2026-01-31" }, results: { "c-subscriber": result } }, rich);
    expect(html).toContain('<option value="B2" selected');
    expect(html).toContain(">Alpha<");
    expect(html).toContain('value="30"');
    expect(html).toContain('value="2026-01-31"');
  });

  it("a value that stops the lookup disables Look up and says why", () => {
    const html = page(base, rich);
    expect(html).not.toContain("tool-error");
    const blocked = renderToStaticMarkup(
      <ToolUse tool={rich} state={base} findRequest={sampleFindRequest()} environment={null} problems={[{ level: "error", code: "invalid-input", message: "Days back needs a number." }]} onRefreshChange={() => {}} onLookup={() => {}} onStop={() => {}} onCopyAll={() => {}} onSaveHtml={() => {}} actions={actions} />,
    );
    expect(blocked).toContain("Days back needs a number.");
    expect(blocked).toMatch(/<button type="submit"[^>]*disabled/);
  });
});

describe("ToolUse refresh", () => {
  const options = (html: string) => [...html.matchAll(/<option[^>]*value="([^"]*)"[^>]*>([^<]*)</g)].filter(([, v]) => v === "" || /^\d+$/.test(v)).map(([, v, label]) => [v, label]);
  const live = { ...base, results: { "c-subscriber": { callId: "c-subscriber", name: "Subscriber", state: "done" as const, status: 200 } }, startedAt: new Date().toISOString(), ranAt: Date.now() - 40_000 };

  it("offers Off, 30 s, 1 min, 5 min and 15 min in the header, Off for a tool that does not refresh", () => {
    const html = page(base);
    expect(html).toContain("Refresh");
    expect(options(html).filter(([v]) => v === "" || ["30", "60", "300", "900"].includes(v))).toEqual([["", "Off"], ["30", "30 s"], ["60", "1 min"], ["300", "5 min"], ["900", "15 min"]]);
    expect(html).not.toMatch(/<option[^>]*selected[^>]*>(30|1|5|15)/);
  });
  it("shows the chosen interval as selected", () => {
    expect(page(base, { ...tool, refresh: { everySeconds: 300 } })).toMatch(/<option value="300" selected="">5 min</);
  });
  it("says how old the answers are", () => {
    expect(page(live)).toContain("Updated 40 s ago");
  });
  it("says Refreshing while a refresh runs, and keeps the counts", () => {
    const html = page({ ...live, refreshing: true });
    expect(html).toContain("Refreshing…");
    expect(html).not.toContain("Updated");
    expect(html).toContain("calls done");
  });
  it("notes a failed refresh quietly, naming the call, without an alert", () => {
    const html = page({ ...live, refreshFailed: ["c-devices"] });
    expect(html).toContain("Could not refresh Devices. Showing the earlier values.");
    expect(html).not.toContain('role="alert"');
  });
  it("says why a refreshing tool is paused, and only for a tool that refreshes", () => {
    const why = "Fill in Subscriber ID to keep refreshing.";
    expect(page(live, { ...tool, refresh: { everySeconds: 60 } }, why)).toContain(`Refresh paused. ${why}`);
    expect(page(live, tool, why)).not.toContain("Refresh paused");
  });
});

describe("mayTakeFocus", () => {
  it("allows focus from nothing or a button, not from a text field elsewhere", () => {
    expect(mayTakeFocus(null)).toBe(true);
    expect(mayTakeFocus({ tagName: "BODY" })).toBe(true);
    expect(mayTakeFocus({ tagName: "BUTTON" })).toBe(true);
    expect(mayTakeFocus({ tagName: "INPUT" })).toBe(false);
    expect(mayTakeFocus({ tagName: "DIV", isContentEditable: true })).toBe(false);
    expect(mayTakeFocus({ tagName: "INPUT" }, true)).toBe(true);
  });
});
