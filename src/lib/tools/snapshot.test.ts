import { beforeAll, describe, expect, it } from "vitest";
import { listSourceOf } from "./chartSpec";
import { sampleFindRequest, sampleTool } from "./sample";
import { snapshotFileName, toToolSnapshot } from "./snapshot";
import { newBlock } from "./tools";
import type { CallResult, Tool } from "./types";

function done(callId: string, body: unknown, status = 200): CallResult {
  const text = JSON.stringify(body);
  return { callId, name: callId, state: "done", status, durationMs: 50, response: { status, statusText: "", headers: [], body: text, sizeBytes: text.length, durationMs: 50 } };
}

function tool(): Tool {
  const t = sampleTool();
  t.name = "Sub <script>alert(1)</script>";
  t.blocks = [
    newBlock("input", 0, { inputName: "subscriberId", title: "Look up" }),
    newBlock("fields", 1, { callId: "c-subscriber", title: "Who", fields: [{ path: "name", label: "Name", format: "text" }] }),
    newBlock("table", 1, { callId: "c-invoices", title: "Invoices", fields: [{ path: "number", label: "No.", format: "text" }] }),
    newBlock("action", 2, { callId: "c-suspend", title: "Suspend" }),
  ];
  return t;
}

const results = {
  "c-subscriber": done("c-subscriber", { name: "<img src=x onerror=alert(1)>" }),
  "c-invoices": { callId: "c-invoices", name: "Invoices", state: "network-error", error: "connect failed token=hunter2hunter2" } as CallResult,
};

describe("toToolSnapshot", () => {
  let html = "";
  beforeAll(async () => {
    html = await toToolSnapshot({ tool: tool(), results, inputs: { subscriberId: "100234" }, findRequest: sampleFindRequest(), environmentName: "Prod", at: "2026-01-02T03:04:05Z", secrets: ["hunter2hunter2"] });
  });

  it("is a whole page with the answers in it", () => {
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("100234");
    expect(html).toContain("Prod");
    expect(html).toContain("Who");
  });
  it("escapes everything that came from a tool or a server", () => {
    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
  it("masks secrets like history does", () => {
    expect(html).not.toContain("hunter2hunter2");
  });
  it("leaves action buttons out (they do nothing on a page) and shows a failed call as a problem", () => {
    expect(html).not.toContain("Suspend");
    expect(html).toContain("No response");
    expect(html).toContain('class="bad"');
  });
});

describe("snapshotFileName", () => {
  it("is safe and names the lookup", () => {
    expect(snapshotFileName({ name: "Sub/360" }, { id: "100234" })).toBe("Sub 360 100234.html");
    expect(snapshotFileName({ name: "" }, {})).toBe("tool.html");
  });
});

describe("toToolSnapshot: tables on lists", () => {
  it("marks the picked row in each list's table", async () => {
    const t = sampleTool();
    const call = {
      ...t.calls.find((c) => c.id === "c-devices")!,
      lists: [
        { id: "devices", name: "Devices", path: "$.devices", labelPath: "$.model", choose: { kind: "ask" as const } },
        { id: "services", name: "Services", path: "$.services", labelPath: "$.name", choose: { kind: "ask" as const } },
      ],
    };
    t.calls = t.calls.map((c) => (c.id === "c-devices" ? call : c));
    t.blocks = [
      newBlock("table", 0, { callId: "c-devices", listId: "devices", title: "Devices", fields: [{ path: "$.model", label: "Model", format: "text" }] }),
      newBlock("table", 0, { callId: "c-devices", listId: "services", title: "Services", fields: [{ path: "$.name", label: "Name", format: "text" }] }),
    ];
    const r = { ...done("c-devices", { devices: [{ model: "A" }, { model: "B" }], services: [{ name: "X" }, { name: "Y" }, { name: "Z" }] }), picks: { devices: { index: 1, key: "B" }, services: { index: 2, key: "Z" } } };
    const html = await toToolSnapshot({ tool: t, results: { "c-devices": r }, inputs: {}, findRequest: sampleFindRequest() });
    expect(html).toContain('<tr class="picked"><td>B</td></tr>');
    expect(html).toContain('<tr class="picked"><td>Z</td></tr>');
    expect(html.match(/class="picked"/g)).toHaveLength(2);
  });
});

describe("toToolSnapshot: expandable rows", () => {
  it("writes a closed details element for a row with more to show, and leaves other tables alone", async () => {
    const t = sampleTool();
    t.calls = t.calls.map((c) => (c.id === "c-devices" ? { ...c, lists: [{ id: "devices", name: "Devices", path: "$.devices", labelPath: "$.model", choose: { kind: "none" as const } }] } : c));
    t.blocks = [newBlock("table", 0, { callId: "c-devices", listId: "devices", title: "Devices", expandable: true, fields: [{ path: "$.model", label: "Model", format: "text" }] })];
    const r = done("c-devices", { devices: [{ model: "<A>", colour: "red", features: [{ name: "5G" }] }, { model: "B" }] });
    const html = await toToolSnapshot({ tool: t, results: { "c-devices": r }, inputs: {}, findRequest: sampleFindRequest() });
    expect(html).toContain("<details><summary>&lt;A&gt;</summary>");
    expect(html).toContain("<dt>colour</dt><dd>red</dd>");
    expect(html).toContain("<th>name</th>");
    expect(html).not.toContain("<details open");
    expect(html.match(/<details>/g)).toHaveLength(1);
    t.blocks[0].expandable = false;
    expect(await toToolSnapshot({ tool: t, results: { "c-devices": r }, inputs: {}, findRequest: sampleFindRequest() })).not.toContain("<details");
  });
});

describe("toToolSnapshot with a list shown as rows", () => {
  it("keeps every row, not only the first few shown on screen", async () => {
    const t = tool();
    t.blocks = [newBlock("fields", 0, { callId: "c-subscriber", title: "Who", fields: [{ path: "$.items", label: "Items", format: "text" }] })];
    const items = Array.from({ length: 8 }, (_, i) => ({ n: `item-${i}`, v: i }));
    const html = await toToolSnapshot({ tool: t, results: { "c-subscriber": done("c-subscriber", { items }) }, inputs: {}, findRequest: sampleFindRequest(), at: "2026-01-02T03:04:05Z", secrets: [] });
    expect(html).toContain("<th>n</th>");
    expect(html).toContain("item-7");
  });
});

describe("a Chart block in a saved page", () => {
  const rows = Array.from({ length: 8 }, (_, i) => ({ day: `2026-12-0${i + 1}`, ok: 10 + i * 2, bad: 8 - i }));
  const chartTool = (over: Partial<Tool["blocks"][number]> = {}): Tool => {
    const t = sampleTool();
    t.blocks = [
      newBlock("chart", 0, {
        callId: "c-invoices",
        title: "Daily <trend>",
        chart: { kind: "line", source: { kind: "list", x: { path: "$.day", label: "Day", format: "date" }, y: [{ path: "$.ok", label: "OK <b>", format: "number" }, { path: "$.bad", label: "Bad", format: "number" }] } },
        ...over,
      }),
    ];
    return t;
  };
  const page = (t: Tool, body: unknown) => toToolSnapshot({ tool: t, results: { "c-invoices": done("c-invoices", body) }, inputs: {}, findRequest: sampleFindRequest() });

  it("is a static SVG with a path for each series, a legend, and the text summary, and nothing that runs", async () => {
    const html = await page(chartTool(), { data: rows });
    expect(html).toContain('<svg viewBox="0 0 640 260" role="img" aria-label="Line chart');
    expect(html.match(/<path class="chart-line chart-s\d"/g)).toHaveLength(2);
    expect(html).toContain('<ul class="chart-legend">');
    expect(html).toContain("8 points from");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("onpointermove");
  });
  it("carries the colours for both themes, from the same palette as the app", async () => {
    const html = await page(chartTool(), { data: rows });
    expect(html).toContain("--chart-1:#1f5fd0");
    expect(html).toContain("prefers-color-scheme: dark");
    expect(html).toContain("--chart-1:#58a6ff");
  });
  it("escapes the title and the series labels", async () => {
    const html = await page(chartTool(), { data: rows });
    expect(html).not.toContain("<trend>");
    expect(html).not.toContain("OK <b>");
    expect(html).toContain("OK &lt;b&gt;");
  });
  it("says why when there is nothing to draw, and draws bars as rects", async () => {
    expect(await page(chartTool(), { nothing: 1 })).toContain("No list in the response to draw a chart from");
    const bar = chartTool();
    bar.blocks[0] = { ...bar.blocks[0], chart: { ...bar.blocks[0].chart!, kind: "bar" } };
    expect(await page(bar, { data: rows })).toContain('<rect class="chart-bar chart-s1"');
  });
  it("keeps a 10 000 point chart small: the drawing is thinned, and the page says so", async () => {
    const big = Array.from({ length: 10_000 }, (_, i) => ({ day: i, ok: Math.sin(i / 30), bad: Math.cos(i / 30) }));
    const t = chartTool();
    t.blocks[0] = { ...t.blocks[0], chart: { ...t.blocks[0].chart!, source: { ...listSourceOf(t.blocks[0].chart), x: { path: "$.day", label: "Day", format: "text" } } } };
    const html = await page(t, { data: big });
    expect(html.length).toBeLessThan(120_000);
    expect(html).toContain("Drawn from 10,000 points.");
  });
  it("lists the points in a closed table, the first 500 of a longer set with how many there are", async () => {
    const small = await page(chartTool(), { data: rows });
    expect(small).toContain("<details class=\"chart-data\"><summary>Data table (8 points)</summary>");
    expect(small.match(/<tr><td>/g)).toHaveLength(8);
    expect(small).not.toContain("The first");
    const big = Array.from({ length: 1200 }, (_, i) => ({ day: i, ok: i, bad: -i }));
    const t = chartTool();
    t.blocks[0] = { ...t.blocks[0], chart: { ...t.blocks[0].chart!, source: { ...listSourceOf(t.blocks[0].chart), x: { path: "$.day", label: "Day", format: "number" } } } };
    const html = await page(t, { data: big });
    expect(html.match(/<tr><td>/g)).toHaveLength(500);
    expect(html).toContain("The first 500 of 1,200 points.");
  });
  it("draws a sparkline small, with no axes or legend", async () => {
    const t = chartTool();
    t.blocks[0] = { ...t.blocks[0], chart: { ...t.blocks[0].chart!, kind: "sparkline" } };
    const html = await page(t, { data: rows });
    expect(html).toContain('<figure class="chart-figure chart-figure-sparkline"');
    expect(html).toContain('<svg viewBox="0 0 220 40"');
    expect(html).not.toContain('<ul class="chart-legend">');
    expect(html).not.toContain(`class="chart-tick"`);
  });
});

describe("toToolSnapshot: flexible widths and sections", () => {
  it("preserves 12-column spans, renders non-empty sections with escaped headings, and omits empty sections", async () => {
    const t = sampleTool();
    t.layout = {
      sections: [
        { id: "s1", title: "Billing & <Tax>" },
        { id: "s2", title: "Empty" },
      ],
      tabs: true,
    };
    t.blocks = [
      newBlock("note", 0, { id: "n1", title: "Wide", text: "Hello", span: 9, sectionId: "s1" }),
      newBlock("note", 0, { id: "n2", title: "Narrow", text: "World", span: 3, sectionId: "s1" }),
    ];
    const html = await toToolSnapshot({ tool: t, results: {}, inputs: {}, findRequest: sampleFindRequest() });
    expect(html).toContain("<h2>Billing &amp; &lt;Tax&gt;</h2>");
    expect(html).not.toContain("<h2>Empty</h2>");
    expect(html).toContain('style="--span:9"');
    expect(html).toContain('style="--span:3"');
    expect(html).toContain("@media (max-width: 719px)");
  });
});
