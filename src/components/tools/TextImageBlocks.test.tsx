import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newCollection } from "../../lib/collections";
import { filterBlockTypes } from "../../lib/tools/builder";
import { PATTERN_TIMEOUT_MS, searchPattern } from "../../lib/tools/patternSearch";
import { emptyMessage, patternValue, responseImage, responseText, type PatternSearch, type ResponseSource } from "../../lib/tools/responseValue";
import type { RegexRun } from "../../lib/testing/regex";
import { ThreadWorker } from "../../lib/testing/regexTestHelper";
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

// A whole picture of one pixel: a saved page keeps only an image that can be rebuilt.
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==" as Base64;

function done(body: string, contentType: string, bytes?: Base64): ResponseSource & CallResult {
  return { callId: "c-subscriber", name: "Subscriber", state: "done", status: 200, durationMs: 5, response: { status: 200, statusText: "OK", headers: [["Content-Type", contentType]], body, ...(bytes ? { bodyBase64: bytes } : {}), sizeBytes: body.length, durationMs: 5 } };
}

const reason = (r: Awaited<ReturnType<typeof responseText>>) => (r.ok ? "" : emptyMessage(r.reason));

// The pattern runs in a worker; these tests run the real worker source in a real thread.
const textOf = (source: ResponseSource | undefined, pattern = "") => responseText(source, pattern, searchPattern);
beforeEach(() => vi.stubGlobal("Worker", ThreadWorker));
afterEach(() => vi.unstubAllGlobals());

describe("Text block value", () => {
  const page = done("<html><body><h1>Status: <b>OK</b></h1><p>Order 4417 shipped</p></body></html>", "text/html");

  it("is the body as text, HTML as its source", async () => {
    expect(await textOf(page)).toEqual({ ok: true, value: page.response!.body });
    expect(await textOf(done('{"a":1}', "application/json"))).toEqual({ ok: true, value: '{"a":1}' });
  });

  it("is the first capture group of the pattern, or the whole match when it has none", async () => {
    expect(await textOf(page, "Order (\\d+) shipped")).toEqual({ ok: true, value: "4417" });
    expect(await textOf(page, "\\d{4}")).toEqual({ ok: true, value: "4417" });
    expect(await textOf(page, "Order (x)?\\d+")).toEqual({ ok: true, value: "" });
  });

  it("matches ^ and $ at each line of the body", async () => {
    const lines = done("Name: Ada\nTotal: 42\nPaid: yes\n", "text/plain");
    expect(await textOf(lines, "^Total: (\\d+)$")).toEqual({ ok: true, value: "42" });
    expect(await textOf(lines, "^Paid: (.+)$")).toEqual({ ok: true, value: "yes" });
    expect(await textOf(lines, "^Ada")).toMatchObject({ ok: false });
  });

  it("says why there is nothing to show", async () => {
    expect(reason(await textOf(page, "Refund (\\d+)"))).toBe("Nothing in the response matches Refund (\\d+)");
    expect(reason(await textOf(page, "Order (\\d+"))).toMatch(/^The pattern cannot be used: /);
    expect(reason(await textOf(done("\u0000\u0001", "application/octet-stream", PNG)))).toBe("Response is binary data, not text");
    expect(reason(await textOf(done("", "text/plain")))).toBe("Response body is empty");
    expect(reason(await textOf(undefined))).toBe("Not looked up yet");
  });
});

describe("Text block pattern that cannot finish", () => {
  const line = done("status: ok\nOrder 12345 shipped to the customer today for sure!\n", "text/plain");
  const catastrophic = "^(\\w+\\s?)+$";

  it("is stopped at the time limit with a reason, and the main thread keeps running", async () => {
    let beats = 0;
    const beat = setInterval(() => { beats += 1; }, 20);
    const started = performance.now();
    const shown = await textOf(line, catastrophic);
    clearInterval(beat);
    expect(shown).toEqual({ ok: false, reason: { kind: "pattern-stopped", why: "timeout" } });
    expect(reason(shown)).toBe("Pattern took too long and was stopped");
    expect(performance.now() - started).toBeLessThan(PATTERN_TIMEOUT_MS + 1500);
    expect(beats).toBeGreaterThanOrEqual(10);
  }, 10_000);

  it("leaves the next search working", async () => {
    await textOf(line, catastrophic);
    expect(await textOf(line, "Order (\\d+)")).toEqual({ ok: true, value: "12345" });
  }, 10_000);

  it("says the response is too large for a pattern, without starting a worker", async () => {
    vi.stubGlobal("Worker", class { constructor() { throw Error("started"); } });
    const big = done("x".repeat(4 * 1024 * 1024 + 1), "text/plain");
    expect(reason(await textOf(big, "x"))).toBe("The response or the pattern is too large to search");
    expect((await textOf(big)).ok).toBe(true);
  });

  it("says so when no worker can start, and maps every stop to a reason", async () => {
    vi.stubGlobal("Worker", class { constructor() { throw Error("no"); } });
    expect(reason(await textOf(line, "ok"))).toBe("The pattern could not be run here");
    const why = (run: RegexRun) => reason(patternValue(run, "p"));
    expect(why({ kind: "stopped", why: "timeout" })).toBe("Pattern took too long and was stopped");
    expect(why({ kind: "stopped", why: "failed" })).toBe("The pattern could not be run here");
    expect(why({ kind: "stopped", why: "cancelled" })).toBe("Stopped before this ran");
    expect(why({ kind: "none" })).toBe("Nothing in the response matches p");
  });

  it("asks the search only when there is text and a pattern", async () => {
    const calls: string[] = [];
    const search: PatternSearch = async (pattern) => (calls.push(pattern), { kind: "matched", text: "m" });
    expect(await responseText(line, "", search)).toMatchObject({ ok: true });
    expect(await responseText(done("", "text/plain"), "x", search)).toMatchObject({ ok: false });
    expect(await responseText(undefined, "x", search)).toMatchObject({ ok: false });
    expect(calls).toEqual([]);
    expect(await responseText(line, "ok", search)).toEqual({ ok: true, value: "m" });
    expect(calls).toEqual(["ok"]);
  });
});

describe("Image block value", () => {
  it("is a data: URL of the bytes, or of the text of an SVG", () => {
    expect(responseImage(done("\uFFFDPNG", "image/png", PNG))).toEqual({ ok: true, value: `data:image/png;base64,${PNG}` });
    expect(responseImage(done('<svg xmlns="http://www.w3.org/2000/svg"/>', "image/svg+xml; charset=utf-8"))).toEqual({ ok: true, value: "data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E" });
  });

  it("names an image sent as application/octet-stream from its first bytes", () => {
    expect(responseImage(done("�PNG", "application/octet-stream", PNG))).toEqual({ ok: true, value: `data:image/png;base64,${PNG}` });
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
  const state = (r: CallResult): SessionState => ({ inputs: {}, results: { [r.callId]: r }, sending: [], writes: {}, writing: [], running: false, startedAt: null, viewing: null, recordId: null, answersFrom: null, lateAction: null, pending: [], error: null, stopped: false, loaded: true, refreshing: false, ranAt: null, refreshFailed: [], stamps: {}, recording: false, releasedFrom: null, answersLost: false });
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

  it("says it is searching while a pattern runs in the worker, and shows the whole text with no pattern", () => {
    const body = done("Order 4417 shipped", "text/plain");
    expect(card(withBlocks({ ...text, pattern: "Order (\\d+)" }), "t", body)).toContain("Searching the response…");
    expect(card(withBlocks(text), "t", body)).toContain("Order 4417 shipped");
  });

  it("Save as HTML shows what a pattern finds, and why it found nothing when the pattern cannot finish", async () => {
    const find = (pattern: string, body: string) => toToolSnapshot({ tool: withBlocks({ ...text, pattern }), results: { "c-subscriber": done(body, "text/plain") }, inputs: {}, findRequest: sampleFindRequest() });
    expect(await find("Order (\\d+)", "Order 4417 shipped")).toContain("<pre>4417</pre>");
    expect(await find("Refund", "Order 4417 shipped")).toContain("Nothing in the response matches Refund");
    expect(await find("^(\\w+\\s?)+$", "Order 12345 shipped to the customer today for sure!")).toContain("Pattern took too long and was stopped");
  }, 10_000);

  it("shows an image from its bytes, and why when there is none", () => {
    expect(card(withBlocks(image), "i", done("\uFFFDPNG", "image/png", PNG))).toContain(`<img class="tool-image" src="data:image/png;base64,${PNG}" alt="Avatar"/>`);
    expect(card(withBlocks(image), "i", done("{}", "application/json"))).toContain("Response is application/json, not an image");
  });

  it("Save as HTML keeps the text escaped and the image inline", async () => {
    const t = withBlocks(text, image);
    const html = await toToolSnapshot({ tool: t, results: { "c-subscriber": done("<b>x</b>", "text/html") }, inputs: {}, findRequest: sampleFindRequest() });
    expect(html).toContain("<pre>&lt;b&gt;x&lt;/b&gt;</pre>");
    expect(html).toContain("Response is text/html, not an image");
    const pic = await toToolSnapshot({ tool: t, results: { "c-subscriber": done("\uFFFDPNG", "image/png", PNG) }, inputs: {}, findRequest: sampleFindRequest() });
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
    expect(importToolsFile(JSON.stringify(file), { tools: [], collections: [], environments: [] }).tools[0].blocks.some((b) => b.type === "image")).toBe(true);
    expect(() => assertToolsVersionReadable(6)).not.toThrow();
    expect(() => assertToolsVersionReadable(7)).not.toThrow();
    expect(() => assertToolsVersionReadable(8)).toThrow("This file needs a newer REST Runner.");
    expect(JSON.parse(toWorkspaceFile([], [], { tools: [withText] })).toolsVersion).toBe(5);
  });
});
