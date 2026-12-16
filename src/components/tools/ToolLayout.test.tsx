import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { saveActiveTab, saveCollapsedSections } from "../../lib/tools/layoutState";
import { sampleFindRequest, sampleTool } from "../../lib/tools/sample";
import type { SessionState } from "../../lib/tools/session";
import { newBlock, newTool } from "../../lib/tools/tools";
import type { Tool } from "../../lib/tools/types";
import { ToolBoard, type BoardActions } from "./ToolBlocks";

const findRequest = sampleFindRequest();
const noop = () => {};
const actions: BoardActions = { onInput: noop, onRunKey: noop, onRetry: noop, onOpenRequest: noop, onCopy: noop, onPick: noop, onRunAction: noop };
const emptyState: SessionState = {
  inputs: {},
  results: {},
  sending: [],
  writes: {},
  writing: [],
  running: false,
  startedAt: null,
  viewing: null,
  recordId: null,
  pending: [],
  error: null,
  stopped: false,
  loaded: true,
  refreshing: false,
  ranAt: null,
  refreshFailed: [],
  stamps: {},
  recording: false,
};

function fakeStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

beforeEach(() => {
  globalThis.localStorage = fakeStorage();
});

function sectionedTool(tabs?: true): Tool {
  return {
    ...newTool("Ops"),
    id: "ops-1",
    layout: {
      sections: [
        { id: "s-overview", title: "Overview" },
        { id: "s-empty", title: "Draft only" },
        { id: "s-logs", title: "Logs" },
      ],
      ...(tabs ? { tabs } : {}),
    },
    blocks: [
      newBlock("note", 0, { id: "top", title: "Pinned", text: "Always shown", span: 12 }),
      newBlock("note", 0, { id: "a", title: "Traffic", text: "Chart slot", span: 9, sectionId: "s-overview" }),
      newBlock("note", 0, { id: "b", title: "Errors", text: "Count slot", span: 3, sectionId: "s-overview" }),
      newBlock("note", 0, { id: "c", title: "Recent logs", text: "Secret tab body", sectionId: "s-logs" }),
    ],
  };
}

describe("Use mode layout: widths, sections, tabs, and narrow-width stacking", () => {
  it("renders legacy rows onto the 12-column grid with exact equal spans (12, 4+4+4, 6+6)", () => {
    const html = renderToStaticMarkup(<ToolBoard tool={sampleTool()} state={emptyState} findRequest={findRequest} actions={actions} />);
    expect(html).toContain('data-span="12"');
    expect(html).toContain('data-span="4"');
    expect(html).toContain('data-span="6"');
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain("tool-section");
  });

  it("renders explicit widths side by side and omits empty sections in Use mode", () => {
    const html = renderToStaticMarkup(<ToolBoard tool={sectionedTool()} state={emptyState} findRequest={findRequest} actions={actions} />);
    expect(html).toContain('data-span="9"');
    expect(html).toContain('data-span="3"');
    expect(html).toContain("Overview");
    expect(html).toContain("Logs");
    expect(html).not.toContain("Draft only");
    expect(html).toContain('aria-expanded="true"');
  });

  it("honors persisted collapsed sections in localStorage and does not mount collapsed blocks", () => {
    saveCollapsedSections("ops-1", ["s-overview"]);
    const html = renderToStaticMarkup(<ToolBoard tool={sectionedTool()} state={emptyState} findRequest={findRequest} actions={actions} />);
    expect(html).toMatch(/aria-expanded="false">/);
    expect(html).toMatch(/aria-expanded="true" aria-controls="[^"]+"/);
    expect(html).toContain("2 blocks");
    expect(html).not.toContain("Chart slot");
    expect(html).not.toContain("Count slot");
    // Uncollapsed section and pinned top block still render.
    expect(html).toContain("Always shown");
    expect(html).toContain("Secret tab body");
  });

  it("renders ARIA tabs with roving tabindex, respects saved active tab, and does not render hidden tabs' blocks", () => {
    const t = sectionedTool(true);
    const first = renderToStaticMarkup(<ToolBoard tool={t} state={emptyState} findRequest={findRequest} actions={actions} />);
    expect(first).toContain('role="tablist"');
    expect(first).toContain('role="tabpanel"');
    // Only the 2 non-empty sections become tabs (empty section omitted).
    expect(first.match(/role="tab"/g)).toHaveLength(2);
    expect(first).not.toContain("Draft only");
    // First tab active (tabIndex 0, aria-selected true), second tab inactive (tabIndex -1, aria-selected false).
    expect(first).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*tabindex="0"[^>]*>Overview<\/button>/);
    expect(first).toMatch(/role="tab"[^>]*aria-selected="false"[^>]*tabindex="-1"[^>]*>Logs<\/button>/);
    // Active tab's blocks render; hidden tab's blocks do NOT render.
    expect(first).toContain("Chart slot");
    expect(first).not.toContain("Secret tab body");
    // Pinned unsectioned block stays visible above tabs.
    expect(first).toContain("Always shown");

    // Saved active tab survives a reload/refresh and switches which tab's blocks mount.
    saveActiveTab("ops-1", "s-logs");
    const second = renderToStaticMarkup(<ToolBoard tool={t} state={emptyState} findRequest={findRequest} actions={actions} />);
    expect(second).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*tabindex="0"[^>]*>Logs<\/button>/);
    expect(second).toMatch(/role="tab"[^>]*aria-selected="false"[^>]*tabindex="-1"[^>]*>Overview<\/button>/);
    expect(second).toContain("Secret tab body");
    expect(second).not.toContain("Chart slot");
  });

  it("stacks every block to full width (span 12) in source order at narrow tool widths", () => {
    const html = renderToStaticMarkup(<ToolBoard tool={sectionedTool()} state={emptyState} findRequest={findRequest} actions={actions} widthPx={640} />);
    expect(html).toContain('data-stacked="true"');
    expect(html).not.toContain('data-span="9"');
    expect(html).not.toContain('data-span="3"');
    expect(html.match(/data-span="12"/g)).toHaveLength(4);
    // Source order preserved: Pinned -> Traffic -> Errors -> Recent logs.
    const pos = (s: string) => html.indexOf(s);
    expect(pos("Pinned")).toBeLessThan(pos("Traffic"));
    expect(pos("Traffic")).toBeLessThan(pos("Errors"));
    expect(pos("Errors")).toBeLessThan(pos("Recent logs"));
  });

  it("defines container-query stacking under 720px, overflow-x prevention, and reduced-motion rules in tools.css and toolBuild.css", () => {
    const css = readFileSync(resolve(process.cwd(), "src/components/tools/tools.css"), "utf8");
    expect(css).toContain("container-name: tool-pane");
    expect(css).toContain("@container tool-pane (max-width: 719px)");
    expect(css).toContain("grid-template-columns: minmax(0, 1fr)");
    expect(css).toContain("overflow-x: hidden");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain(".tool-section-chev");

    const buildCss = readFileSync(resolve(process.cwd(), "src/components/tools/toolBuild.css"), "utf8");
    expect(buildCss).toContain("@container tool-pane (max-width: 719px)");
    expect(buildCss).toContain(".build-resize-handle::after");
  });

  it("renders collapsed sections and switched tabs without invoking any lookup or refresh action", () => {
    let calls = 0;
    const tracked: BoardActions = {
      ...actions,
      onRunKey: () => calls++,
      onRetry: () => calls++,
      onRefreshBlock: () => calls++,
    };
    saveCollapsedSections("ops-1", ["s-overview"]);
    renderToStaticMarkup(<ToolBoard tool={sectionedTool()} state={emptyState} findRequest={findRequest} actions={tracked} />);
    saveActiveTab("ops-1", "s-logs");
    renderToStaticMarkup(<ToolBoard tool={sectionedTool(true)} state={emptyState} findRequest={findRequest} actions={tracked} />);
    expect(calls).toBe(0);
  });
});
