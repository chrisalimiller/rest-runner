import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { isPicked, togglePath } from "../../lib/tools/builder";
import { pickMappingPath } from "../../lib/tools/listBuilder";
import { sampleTool } from "../../lib/tools/sample";
import { newBlock } from "../../lib/tools/tools";
import type { CallResult } from "../../lib/tools/types";
import { ResponseDetails } from "./ConnectDialog";

// The field picker in the Connect dialog (StepFields, and "Pick from sample" in StepFill) renders <ResponseDetails> under the
// sample response tree for any finished call, JSON or not. These tests cover that component and what a click does.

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
