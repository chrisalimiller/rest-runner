import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { newCollection } from "../../lib/collections";
import { filterBlockTypes } from "../../lib/tools/builder";
import { emptyMessage, responseImage, responseText, type ResponseSource } from "../../lib/tools/responseValue";
import { bytesToBase64 } from "../../lib/responseBody";
import { sampleFindRequest, sampleTool } from "../../lib/tools/sample";
import type { SessionState } from "../../lib/tools/session";
import { toToolSnapshot } from "../../lib/tools/snapshot";
import { cleanTools, newBlock } from "../../lib/tools/tools";
import { assertToolsVersionReadable, importToolsFile, toToolsFile, toolsFileVersionNeeded, toolsVersionNeeded } from "../../lib/tools/toolsFile";
import type { CallResult, Tool } from "../../lib/tools/types";
import type { Base64 } from "../../lib/types";
import { toWorkspaceFile } from "../../lib/workspace";
import { stepsFor } from "./ConnectDialog";
import { BlockCard, type BoardActions } from "./ToolBlocks";

const PNG = "iVBORw0KGgoA/w==" as Base64;

function done(body: string, contentType: string, bytes?: Base64): ResponseSource & CallResult {
  return { callId: "c-subscriber", name: "Subscriber", state: "done", status: 200, durationMs: 5, response: { status: 200, statusText: "OK", headers: [["Content-Type", contentType]], body, ...(bytes ? { bodyBase64: bytes } : {}), sizeBytes: body.length, durationMs: 5 } };
}

const reason = (r: ReturnType<typeof responseText>) => (r.ok ? "" : emptyMessage(r.reason));

describe("Text block value", () => {
  const page = done("<html><body><h1>Status: <b>OK</b></h1><p>Order 4417 shipped</p></body></html>", "text/html");

  it("is the body as text, HTML as its source", () => {
    expect(responseText(page)).toEqual({ ok: true, value: page.response!.body });
    expect(responseText(done('{"a":1}', "application/json"))).toEqual({ ok: true, value: '{"a":1}' });
  });

  it("is the first capture group of the pattern, or the whole match when it has none", () => {
    expect(responseText(page, "Order (\\d+) shipped")).toEqual({ ok: true, value: "4417" });
    expect(responseText(page, "\\d{4}")).toEqual({ ok: true, value: "4417" });
    expect(responseText(page, "Order (x)?\\d+")).toEqual({ ok: true, value: "" });
  });

  it("matches ^ and $ at each line of the body", () => {
    const lines = done("Name: Ada\nTotal: 42\nPaid: yes\n", "text/plain");
    expect(responseText(lines, "^Total: (\\d+)$")).toEqual({ ok: true, value: "42" });
    expect(responseText(lines, "^Paid: (.+)$")).toEqual({ ok: true, value: "yes" });
    expect(responseText(lines, "^Ada")).toMatchObject({ ok: false });
  });

  it("says why there is nothing to show", () => {
    expect(reason(responseText(page, "Refund (\\d+)"))).toBe("Nothing in the response matches Refund (\\d+)");
    expect(reason(responseText(page, "Order (\\d+"))).toMatch(/^The pattern cannot be used: /);
    expect(reason(responseText(done("\u0000\u0001", "application/octet-stream", PNG)))).toBe("Response is binary data, not text");
    expect(reason(responseText(done("", "text/plain")))).toBe("Response body is empty");
    expect(reason(responseText(undefined))).toBe("Not looked up yet");
  });
});

describe("Image block value", () => {
  it("is a data: URL of the bytes, or of the text of an SVG", () => {
    expect(responseImage(done("\uFFFDPNG", "image/png", PNG))).toEqual({ ok: true, value: `data:image/png;base64,${PNG}` });
    expect(responseImage(done('<svg xmlns="http://www.w3.org/2000/svg"/>', "image/svg+xml; charset=utf-8"))).toEqual({ ok: true, value: "data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E" });
  });

  it("names an image sent as application/octet-stream from its first bytes", () => {
    expect(responseImage(done("�PNG", "application/octet-stream", PNG))).toEqual({ ok: true, value: `data:image/png;base64,${PNG}` });
    // The 1x1 GIF the desktop app now sends as base64 although its bytes are valid UTF-8.
    const gif = bytesToBase64(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0, 0, 0, 0x3b]));
    expect(responseImage(done("GIF89a", "application/octet-stream", gif))).toEqual({ ok: true, value: `data:image/gif;base64,${gif}` });
    expect(reason(responseImage(done("PK", "application/octet-stream", "UEsDBA==" as Base64)))).toBe("Response is application/octet-stream, not an image");
  });

  it("says why there is no image", () => {
    expect(reason(responseImage(done('{"a":1}', "application/json")))).toBe("Response is application/json, not an image");
    expect(reason(responseImage(done("x", 'image/png" onerror="x')))).toBe('Response is image/png" onerror="x, not an image');
    expect(reason(responseImage(done("(body not kept)", "image/png")))).toBe("The image was not kept with this lookup");
  });
});

describe("Text and Image blocks on the page", () => {
  const actions: BoardActions = { onInput: () => {}, onRunKey: () => {}, onRetry: () => {}, onOpenRequest: () => {}, onCopy: () => {}, onPick: () => {}, onRunAction: () => {} };
  const state = (r: CallResult): SessionState => ({ inputs: {}, results: { [r.callId]: r }, sending: [], writes: {}, writing: [], running: false, startedAt: null, viewing: null, recordId: null, pending: [], error: null, stopped: false, loaded: true });
  const withBlocks = (...blocks: Tool["blocks"]): Tool => ({ ...sampleTool(), blocks });
  const text = newBlock("text", 0, { id: "t", callId: "c-subscriber", title: "Page" });
  const image = newBlock("image", 1, { id: "i", callId: "c-subscriber", title: "Avatar" });
  const card = (t: Tool, id: string, r: CallResult) => renderToStaticMarkup(<BlockCard block={t.blocks.find((b) => b.id === id)!} tool={t} state={state(r)} findRequest={sampleFindRequest()} actions={actions} />);

  it("shows HTML as escaped text, never as markup", () => {
    const html = card(withBlocks(text), "t", done('<p onclick="x()">Hi <script>alert(1)</script></p>', "text/html"));
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain('<p onclick');
  });

  it("shows an image from its bytes, and why when there is none", () => {
    expect(card(withBlocks(image), "i", done("\uFFFDPNG", "image/png", PNG))).toContain(`<img class="tool-image" src="data:image/png;base64,${PNG}" alt="Avatar"/>`);
    expect(card(withBlocks(image), "i", done("{}", "application/json"))).toContain("Response is application/json, not an image");
  });

  it("Save as HTML keeps the text escaped and the image inline", () => {
    const t = withBlocks(text, image);
    const html = toToolSnapshot({ tool: t, results: { "c-subscriber": done("<b>x</b>", "text/html") }, inputs: {}, findRequest: sampleFindRequest() });
    expect(html).toContain("<pre>&lt;b&gt;x&lt;/b&gt;</pre>");
    expect(html).toContain("Response is text/html, not an image");
    const pic = toToolSnapshot({ tool: t, results: { "c-subscriber": done("\uFFFDPNG", "image/png", PNG) }, inputs: {}, findRequest: sampleFindRequest() });
    expect(pic).toContain(`<img src="data:image/png;base64,${PNG}" alt="Avatar">`);
  });

  it("are offered in the block list and connect like an Action: request, values, then title (and pattern)", () => {
    expect(filterBlockTypes("ima").map((b) => b.type)).toEqual(["image"]);
    expect(filterBlockTypes("text").map((b) => b.type)).toContain("text");
    expect(stepsFor(text)).toEqual(["request", "fill", "format"]);
    expect(stepsFor(image)).toEqual(["request", "fill", "format"]);
  });

  it("survive cleanTools with the pattern", () => {
    const [t] = cleanTools([withBlocks({ ...text, pattern: "Order (\\d+)" }, image)]);
    expect(t.blocks.map((b) => [b.type, b.pattern, b.text])).toEqual([["text", "Order (\\d+)", undefined], ["image", undefined, undefined]]);
  });

  it("keep the pattern as typed, spaces included, and only on a Text block", () => {
    const [t] = cleanTools([withBlocks({ ...text, pattern: " Total: (.+) " }, { ...image, pattern: "x" }, { ...text, id: "t2", pattern: "" })]);
    expect(t.blocks.map((b) => b.pattern)).toEqual([" Total: (.+) ", undefined, undefined]);
    // The block's own `text` is no longer where a pattern lives.
    expect(cleanTools([withBlocks({ ...text, text: "Order (\\d+)" })])[0].blocks[0].pattern).toBeUndefined();
  });
});

describe("tools file version 5", () => {
  const plain = sampleTool();
  const withText: Tool = { ...plain, blocks: [...plain.blocks, newBlock("text", 9, { callId: "c-subscriber" })] };
  const withImage: Tool = { ...plain, blocks: [...plain.blocks, newBlock("image", 9, { callId: "c-subscriber" })] };
  const graphql = [{ collectionName: "API", folderPath: [], node: { kind: "request", id: "g", bodyMode: "graphql" } }] as never;

  it("is needed only by a Text or Image block; other tools keep their old version", () => {
    expect(toolsVersionNeeded([plain])).toBe(toolsVersionNeeded([sampleTool()]));
    expect(toolsVersionNeeded([plain])).toBeLessThan(5);
    expect(toolsVersionNeeded([plain, withText])).toBe(5);
    expect(toolsVersionNeeded([withImage])).toBe(5);
  });

  it("wins over the GraphQL version 4", () => {
    expect(toolsFileVersionNeeded([plain], graphql)).toBe(4);
    expect(toolsFileVersionNeeded([withText], graphql)).toBe(5);
  });

  it("is written to the file, read back by this app, and refused by an older one", () => {
    const file = JSON.parse(toToolsFile([withImage], [newCollection("API")]));
    expect(file.version).toBe(5);
    expect(importToolsFile(JSON.stringify(file), { tools: [], collections: [] }).tools[0].blocks.some((b) => b.type === "image")).toBe(true);
    expect(() => assertToolsVersionReadable(5)).not.toThrow();
    expect(() => assertToolsVersionReadable(6)).toThrow("This file needs a newer REST Runner.");
    expect(JSON.parse(toWorkspaceFile([], [], { tools: [withText] })).toolsVersion).toBe(5);
  });
});
