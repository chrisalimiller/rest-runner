import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { newRequest } from "../lib/defaults";
import { cleanHistory, historyOutcome } from "../lib/history";
import type { SendOutcome } from "../lib/types";
import { ResponsePane } from "./ResponsePane";

const outcome: Omit<Extract<SendOutcome, { ok: false }>, "error"> = {
  ok: false,
  request: { method: "GET", url: "http://127.0.0.1:5840", headers: [] },
  sentAt: "2026-12-23T00:00:00Z",
  durationMs: 42,
};

describe("failed response", () => {
  it("omits the reachability hint when the request could not be prepared", () => {
    const error = "GraphQL variables are not valid JSON.";
    const html = renderToStaticMarkup(<ResponsePane
      sending={false}
      errorHint="Check that the server is reachable from this computer, or switch environments."
      outcome={{ ...outcome, kind: "invalid", error }}
    />);
    expect(html).toContain(error);
    expect(html).not.toContain("Check that the server is reachable");
  });

  it("omits the reachability hint for a preparation failure restored from storage", () => {
    const [entry] = cleanHistory([{
      id: "h1", sentAt: outcome.sentAt, def: newRequest(), status: null,
      error: "GraphQL variables are not valid JSON.", notSent: true,
    }]);
    const html = renderToStaticMarkup(<ResponsePane
      sending={false}
      isSample
      errorHint="Check that the server is reachable from this computer, or switch environments."
      outcome={historyOutcome(entry)}
    />);
    expect(html).toContain(entry.error);
    expect(html).not.toContain("Check that the server is reachable");
  });

  it("shows a plain sentence and puts the raw chain in closed, copyable details", () => {
    const html = renderToStaticMarkup(<ResponsePane sending={false} outcome={{
      ...outcome,
      kind: "connection",
      error: "127.0.0.1:5840 refused the connection.",
      detail: "error sending request: system error 10061",
    }} />);
    expect(html).toContain("<strong>127.0.0.1:5840 refused the connection.</strong>");
    expect(html).toMatch(/<details[^>]*><summary>Details<\/summary>/);
    expect(html).not.toMatch(/<details[^>]* open\b/);
    expect(html).toContain("Copy error details");
    expect(html).toContain("error sending request: system error 10061");
  });

  it("shows the original text of a saved failure without a kind", () => {
    const html = renderToStaticMarkup(<ResponsePane sending={false} outcome={{ ...outcome, error: "old error" }} />);
    expect(html).toContain("<pre>old error</pre>");
  });
});
