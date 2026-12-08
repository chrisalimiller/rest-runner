import { afterEach, describe, expect, it, vi } from "vitest";
import { minifyJson } from "./jsonFormat";
import {
  DARK_PALETTE,
  LIGHT_PALETTE,
  buildCopyOptions,
  detectCopyLanguage,
  formatCopyText,
  formatEscapedJsonString,
  formatMarkdownCodeBlock,
  highlightToHtml,
  markdownFenceLanguage,
  primaryCopyResult,
  writeClipboard,
} from "./copyFormats";

describe("minifyJson", () => {
  it("compacts valid JSON onto one line while preserving placeholders and large integers", () => {
    const src = `{
  // comment
  "id": 9007199254740993123,
  "user": "{{userName}}",
  "count": {{count}},
  "tags": [
    "a",
    "b"
  ]
}`;
    expect(minifyJson(src)).toBe('{"id":9007199254740993123,"user":"{{userName}}","count":{{count}},"tags":["a","b"]}');
  });

  it("returns null on invalid or empty JSON", () => {
    expect(minifyJson("")).toBeNull();
    expect(minifyJson("   ")).toBeNull();
    expect(minifyJson('{"a": }')).toBeNull();
  });
});

describe("detectCopyLanguage & formatCopyText", () => {
  it("detects language from content-type or JSON body shape", () => {
    expect(detectCopyLanguage("application/json; charset=utf-8", "")).toBe("json");
    expect(detectCopyLanguage("application/graphql", "")).toBe("graphql");
    expect(detectCopyLanguage("text/html", "<html></html>")).toBe("html");
    expect(detectCopyLanguage("application/xml", "<root/>")).toBe("xml");
    expect(detectCopyLanguage("text/plain", '{"ok":true}')).toBe("json");
    expect(detectCopyLanguage("text/plain", "hello world")).toBe("text");
  });

  it("formats JSON with placeholders, GraphQL, or JSON inside plain text", () => {
    expect(formatCopyText('{"a":{{n}}}', "json")).toBe('{\n  "a": {{n}}\n}');
    expect(formatCopyText('{\n  // c\n  "a": 1\n}', "json")).toBeNull();
    expect(formatCopyText("{\n  \"a\": 1\n", "json")).toBeNull();
    expect(formatCopyText("query Q { user { id name } }", "graphql")).toBe("query Q {\n  user {\n    id\n    name\n  }\n}");
    expect(formatCopyText('{"ok":true}', "text")).toBe('{\n  "ok": true\n}');
    expect(formatCopyText("plain text", "text")).toBeNull();
  });
});

describe("formatMarkdownCodeBlock & markdownFenceLanguage", () => {
  it("picks the right fence language and expands backtick fence when content contains backticks", () => {
    expect(markdownFenceLanguage("json")).toBe("json");
    expect(markdownFenceLanguage("graphql")).toBe("graphql");
    expect(markdownFenceLanguage("xml")).toBe("xml");
    expect(markdownFenceLanguage("html")).toBe("html");
    expect(markdownFenceLanguage("text", "application/yaml")).toBe("yaml");
    expect(markdownFenceLanguage("text")).toBe("");

    expect(formatMarkdownCodeBlock('{\n  "a": 1\n}', "json")).toBe('```json\n{\n  "a": 1\n}\n```');
    expect(formatMarkdownCodeBlock('{"code": "```js\\nhi\\n```"}', "json")).toBe('````json\n{"code": "```js\\nhi\\n```"}\n````');
  });
});

describe("formatEscapedJsonString", () => {
  it("minifies valid JSON before escaping as a JSON string literal", () => {
    expect(formatEscapedJsonString('{\n  "id": 1,\n  "name": "Ada"\n}', "json")).toBe('"{\\"id\\":1,\\"name\\":\\"Ada\\"}"');
  });

  it("escapes plain text directly", () => {
    expect(formatEscapedJsonString('line 1\n"line 2"', "text")).toBe('"line 1\\n\\"line 2\\""');
  });
});

describe("highlightToHtml", () => {
  it("highlights JSON tokens, comments, placeholders, and escapes HTML characters", () => {
    const html = highlightToHtml('{\n  // note\n  "a<b": "{{tok}}",\n  "ok": true,\n  "n": 42\n}', "json", DARK_PALETTE);
    expect(html).toContain(`background-color:${DARK_PALETTE.bg}`);
    expect(html).toContain(`color:${DARK_PALETTE.text}`);
    expect(html).toContain(`color:${DARK_PALETTE.comment};font-style:italic;`);
    expect(html).toContain(`color:${DARK_PALETTE.property};`);
    expect(html).toContain(`&lt;b`);
    expect(html).toContain(`color:${DARK_PALETTE.placeholderFg};background-color:${DARK_PALETTE.placeholderBg};`);
    expect(html).toContain(`color:${DARK_PALETTE.number};`);
  });

  it("highlights GraphQL, XML, and light-theme palettes", () => {
    const gql = highlightToHtml('query Get($id: ID!) @live {\n  # pick user\n  user(id: $id) {\n    name\n    bio(note: """hi""")\n  }\n}', "graphql", LIGHT_PALETTE);
    expect(gql).toContain(`background-color:${LIGHT_PALETTE.bg}`);
    expect(gql).toContain(`color:${LIGHT_PALETTE.keyword};`);
    expect(gql).toContain(`color:${LIGHT_PALETTE.className};`);
    expect(gql).toContain(`color:${LIGHT_PALETTE.comment};font-style:italic;`);
    expect(gql).toContain(`color:${LIGHT_PALETTE.string};`);

    const xml = highlightToHtml('<!-- ok --><item id="1">{{val}}</item>', "xml", DARK_PALETTE);
    expect(xml).toContain(`color:${DARK_PALETTE.comment};font-style:italic;`);
    expect(xml).toContain(`color:${DARK_PALETTE.keyword};`);
    expect(xml).toContain(`color:${DARK_PALETTE.property};`);
    expect(xml).toContain(`color:${DARK_PALETTE.placeholderFg};`);
  });
});

describe("primaryCopyResult & buildCopyOptions", () => {
  it("uses formatted text on primary click when valid and falls back to raw otherwise", () => {
    expect(primaryCopyResult({ raw: '{"a":1}', language: "json" })).toEqual({
      text: '{\n  "a": 1\n}',
      toastMessage: "Copied formatted JSON",
    });
    expect(primaryCopyResult({ raw: "query { a }", language: "graphql" })).toEqual({
      text: "query {\n  a\n}",
      toastMessage: "Copied formatted GraphQL",
    });
    expect(primaryCopyResult({ raw: '{"a":', language: "json" })).toEqual({
      text: '{"a":',
      toastMessage: "Copied body",
    });
    expect(primaryCopyResult({ raw: "hello", language: "text" })).toEqual({
      text: "hello",
      toastMessage: "Copied body",
    });
  });

  it("builds Request JSON options with resolved variables enabled when placeholders exist", () => {
    const opts = buildCopyOptions({
      raw: '{"token":"{{tok}}"}',
      language: "json",
      resolveVariables: () => ({ text: '{\n  "token": "••••••"\n}', hasPlaceholders: true, hasSecrets: true }),
    });
    expect(opts.map((o) => o.id)).toEqual(["formatted", "raw", "minified", "rich_html", "markdown", "escaped", "resolved"]);
    const resolved = opts.find((o) => o.id === "resolved")!;
    expect(resolved.disabled).toBe(false);
    expect(resolved.run()).toEqual({
      text: '{\n  "token": "••••••"\n}',
      toastMessage: "Copied with variables resolved (secrets masked)",
    });
  });

  it("disables resolved variables when none are present in Request JSON", () => {
    const opts = buildCopyOptions({
      raw: '{"a":1}',
      language: "json",
      resolveVariables: () => ({ text: '{"a":1}', hasPlaceholders: false, hasSecrets: false }),
    });
    expect(opts.find((o) => o.id === "resolved")?.disabled).toBe(true);
  });

  it("builds GraphQL options including HTTP payload and omitting minified", () => {
    const opts = buildCopyOptions({
      raw: "query { me { id } }",
      language: "graphql",
      resolveVariables: () => ({ text: "query { me { id } }", hasPlaceholders: false, hasSecrets: false }),
      buildGraphqlPayload: () => ({ json: '{\n  "query": "query { me { id } }"\n}' }),
    });
    expect(opts.map((o) => o.id)).toEqual(["formatted", "raw", "rich_html", "markdown", "escaped", "resolved", "graphql_payload"]);
    expect(opts.find((o) => o.id === "graphql_payload")?.run()).toEqual({
      text: '{\n  "query": "query { me { id } }"\n}',
      toastMessage: "Copied GraphQL HTTP payload",
    });
  });

  it("builds Response JSON options without request-only items, and omits minified for XML/text", () => {
    const jsonResp = buildCopyOptions({ raw: '{"ok":true}', language: "json", contentType: "application/json" });
    expect(jsonResp.map((o) => o.id)).toEqual(["formatted", "raw", "minified", "rich_html", "markdown", "escaped"]);

    const xmlResp = buildCopyOptions({ raw: "<ok>true</ok>", language: "xml", contentType: "application/xml" });
    expect(xmlResp.map((o) => o.id)).toEqual(["raw", "rich_html", "markdown", "escaped"]);
  });
});

describe("writeClipboard", () => {
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const originalClipboardItem = globalThis.ClipboardItem;

  afterEach(() => {
    if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
    else delete (navigator as unknown as Record<string, unknown>).clipboard;
    globalThis.ClipboardItem = originalClipboardItem;
    vi.restoreAllMocks();
  });

  it("writes both text/html and text/plain via ClipboardItem when html is present", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write, writeText } });
    globalThis.ClipboardItem = class MockClipboardItem {
      constructor(public items: Record<string, Blob>) {}
    } as unknown as typeof ClipboardItem;

    const ok = await writeClipboard({ text: '{"a":1}', html: "<pre>{}</pre>" });
    expect(ok).toBe(true);
    expect(write).toHaveBeenCalledTimes(1);
    const itemsArg = write.mock.calls[0][0][0].items;
    expect(Object.keys(itemsArg)).toEqual(["text/html", "text/plain"]);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("falls back to writeText when clipboard.write throws", async () => {
    const write = vi.fn().mockRejectedValue(new Error("blocked"));
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write, writeText } });
    globalThis.ClipboardItem = class MockClipboardItem {
      constructor(public items: Record<string, Blob>) {}
    } as unknown as typeof ClipboardItem;

    const ok = await writeClipboard({ text: '{"a":1}', html: "<pre>{}</pre>" });
    expect(ok).toBe(true);
    expect(writeText).toHaveBeenCalledWith('{"a":1}');
  });
});
