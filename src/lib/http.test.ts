import { createServer, type Server, type RequestListener } from "node:http";
import { once } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
  Channel: class {
    constructor(readonly onmessage: (value: unknown) => void) {}
  },
}));

import { resetCertificateCache, saveCertificates, type CertificateEntry } from "./certificates";
import { DEFAULT_BATCH_OPTIONS, failedIndices, runBatch, type BatchItemResult } from "./batch";
import { newRequest } from "./defaults";
import { sendRequest } from "./http";
import { sendWithScripts } from "./requestScripts";
import { entryNotes } from "./run";
import type { PreparedRequest } from "./types";

const req: PreparedRequest = { method: "GET", url: "https://api.acme.com/a", headers: [["Accept", "*/*"]] };

function reply(status: number, headers: [string, string][] = [], body = "") {
  return { status, statusText: "", headers, body, sizeBytes: body.length, durationMs: 1 };
}

const details = { subject: "CN=x", issuer: "CN=ca", notBefore: 0, notAfter: 4_000_000_000, sha256: "ab".repeat(32) };
const acme: CertificateEntry = {
  id: "acme",
  name: "Acme staging",
  enabled: true,
  patterns: ["api.acme.com"],
  client: { format: "pem", separateKey: true, hasPassphrase: false, keyUnencrypted: true, details },
};

beforeEach(() => {
  resetCertificateCache();
  saveCertificates([]);
  invoke.mockReset();
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
});
afterEach(() => vi.unstubAllGlobals());

describe("sendRequest in the desktop app", () => {
  it.each([
    ["connection-timeout", "The connection to api.acme.com:443 timed out."],
    ["unreadable-response", "api.acme.com:443 answered, but the response could not be read."],
  ])("explains the native %s failure with its host and port", async (kind, error) => {
    const detail = "Synthetic native diagnostic";
    invoke.mockRejectedValueOnce({ kind, message: detail });
    expect(await sendRequest(req)).toMatchObject({ ok: false, kind: "connection", error, detail });
  });

  it("sends through http_send and returns the response", async () => {
    invoke.mockResolvedValueOnce(reply(200, [], "ok"));
    const out = await sendRequest(req);
    expect(out.ok && out.response.body).toBe("ok");
    const [command, args] = invoke.mock.calls[0];
    expect(command).toBe("http_send");
    expect(args.request).toMatchObject({ method: "GET", url: req.url, headers: req.headers, body: null });
  });

  describe("when a CA file is missing", () => {
    // Same failure returned by the native missing-CA test, before the transport connects.
    const error = "The CA file is missing. Import the certificate again.";
    const rejection = { kind: "preparation", message: error };
    const def = { ...newRequest(), url: req.url, postScript: 'rr.log("response");' };
    const scripts = vi.fn();

    it("marks a single request as not sent", async () => {
      invoke.mockRejectedValueOnce(rejection);
      const result = await sendWithScripts({ def, env: {}, data: {}, vars: {}, iteration: 0, send: sendRequest, scripts });
      expect(result).toMatchObject({ sent: false, outcome: { ok: false, kind: "invalid", sent: false, error } });
      expect(scripts).not.toHaveBeenCalled();
    });

    it("keeps a not-sent CSV row in the failed count and retry set", async () => {
      invoke.mockRejectedValueOnce(rejection);
      const rows: BatchItemResult[] = [];
      await runBatch(def, [{ id: "1" }], DEFAULT_BATCH_OPTIONS, sendRequest, (row) => rows.push(row), new AbortController().signal, {}, { runner: scripts });
      expect(rows[0]).toMatchObject({ sent: false, failed: true });
      expect(failedIndices(rows)).toEqual([0]);
      expect(entryNotes(rows[0], DEFAULT_BATCH_OPTIONS, def)).toEqual([`Not sent: ${error}`]);
      expect(scripts).not.toHaveBeenCalled();
    });

    it("records a request as sent if a redirect already came back", async () => {
      invoke
        .mockResolvedValueOnce(reply(302, [["location", "https://other.test/b"]]))
        .mockRejectedValueOnce(rejection);
      const result = await sendWithScripts({ def, env: {}, data: {}, vars: {}, iteration: 0, send: sendRequest, scripts });
      expect(invoke.mock.calls[1][1].request.url).toBe("https://other.test/b");
      expect(result).toMatchObject({ sent: true, outcome: { ok: false, sent: true, error } });
      expect(scripts).not.toHaveBeenCalled();
    });
  });

  it("follows redirects one hop at a time", async () => {
    invoke
      .mockResolvedValueOnce(reply(302, [["location", "https://other.test/b"]]))
      .mockResolvedValueOnce(reply(200, [], "done"));
    const out = await sendRequest(req);
    expect(out.ok && out.response.body).toBe("done");
    expect(invoke.mock.calls[1][1].request.url).toBe("https://other.test/b");
    expect(out.request.url).toBe(req.url); // the outcome still records what the user sent
  });

  it("records the headers the app added, and the final URL after a redirect", async () => {
    const added: [string, string][] = [["User-Agent", "RestRunner/1"]];
    invoke
      .mockResolvedValueOnce({ ...reply(302, [["location", "https://other.test/b"]]), addedHeaders: added })
      .mockResolvedValueOnce({ ...reply(200, [], "done"), addedHeaders: added });
    const out = await sendRequest(req);
    expect(out.request.headers).toEqual([["User-Agent", "RestRunner/1"], ["Accept", "*/*"]]);
    expect(out.ok && out.finalUrl).toBe("https://other.test/b");
    expect(out.ok && "addedHeaders" in out.response).toBe(false);
    invoke.mockResolvedValueOnce(reply(200, [], "x"));
    const plain = await sendRequest(req);
    expect(plain.request).toBe(req);
    expect(plain.ok && plain.finalUrl).toBeUndefined();
  });

  it("stops after 10 redirects", async () => {
    invoke.mockResolvedValue(reply(302, [["location", "/again"]]));
    const out = await sendRequest(req);
    expect(!out.ok && out.error).toBe("Stopped after 10 redirects");
    expect(invoke).toHaveBeenCalledTimes(11);
  });

  it("reports a typed refusal with the raw chain in detail", async () => {
    const detail = "error sending request: translated system diagnostic";
    invoke.mockRejectedValueOnce({ kind: "refused", message: detail });
    expect(await sendRequest(req)).toMatchObject({
      ok: false, kind: "connection", error: "api.acme.com:443 refused the connection.", detail,
    });
  });

  it("asks Rust to cancel when the signal aborts", async () => {
    const controller = new AbortController();
    let finish!: (value: unknown) => void;
    let register!: () => void;
    invoke.mockImplementation((command: string, args) => {
      if (command === "http_send") {
        register = () => args.started.onmessage(null);
        return new Promise((resolve) => (finish = resolve));
      }
      return Promise.resolve();
    });
    const pending = sendRequest(req, controller.signal);
    await Promise.resolve();
    controller.abort();
    expect(invoke).toHaveBeenCalledTimes(1);
    register();
    expect(invoke).toHaveBeenCalledWith("http_cancel", { id: invoke.mock.calls[0][1].request.id });
    finish(undefined);
    expect(await pending).toMatchObject({ kind: "cancelled" });
  });

  it("does not call Rust when already cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    const out = await sendRequest(req, controller.signal);
    expect(!out.ok && out.error).toBe("Request cancelled");
    expect(invoke).not.toHaveBeenCalled();
  });

  describe("with imported certificates", () => {
    beforeEach(() => saveCertificates([acme]));

    it("sends the matching certificate and records it with the result", async () => {
      invoke.mockResolvedValueOnce(reply(200));
      const out = await sendRequest(req);
      expect(invoke.mock.calls[0][1].request.tls).toEqual({ certId: "acme", caIds: [], caOnly: false });
      expect(out.certificate).toEqual({ id: "acme", name: "Acme staging", sha256: details.sha256 });
    });

    it("sends no certificate to other hosts", async () => {
      invoke.mockResolvedValueOnce(reply(200));
      const out = await sendRequest({ ...req, url: "https://other.test/" });
      expect(invoke.mock.calls[0][1].request.tls).toEqual({ caIds: [], caOnly: false });
      expect(out.certificate).toBeUndefined();
    });

    it("leaves the client certificate out when the request says so", async () => {
      invoke.mockResolvedValueOnce(reply(200));
      const out = await sendRequest({ ...req, noCertificate: true });
      expect(invoke.mock.calls[0][1].request.tls.certId).toBeUndefined();
      expect(out.certificate).toBeUndefined();
    });

    it("matches again on every redirect hop, so the certificate is not shown to the next host", async () => {
      invoke
        .mockResolvedValueOnce(reply(302, [["location", "https://elsewhere.test/x"]]))
        .mockResolvedValueOnce(reply(200));
      await sendRequest(req);
      expect(invoke.mock.calls[0][1].request.tls.certId).toBe("acme");
      expect(invoke.mock.calls[1][1].request.tls.certId).toBeUndefined();
    });

    it("explains TLS failure using the certificate selected for the failing hop", async () => {
      invoke
        .mockResolvedValueOnce(reply(302, [["location", "https://elsewhere.test:8443/"]]))
        .mockRejectedValueOnce({ kind: "tls", message: "received fatal alert: CertificateRequired" });
      expect(await sendRequest(req)).toMatchObject({
        kind: "connection",
        error: expect.stringContaining("none matched elsewhere.test:8443"),
      });
    });

    it("explains a missing client certificate in plain words", async () => {
      saveCertificates([]);
      invoke.mockRejectedValueOnce({ kind: "tls", message: "error sending request: received fatal alert: CertificateRequired" });
      const out = await sendRequest(req);
      expect(!out.ok && out.error).toMatch(/none matched api\.acme\.com/);
    });
  });
});

describe("browser response limit", () => {
  it.each([4, 5, 6])("enforces the decoded byte limit for %i bytes", async (size) => {
    const cancel = vi.fn();
    let sent = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!sent) { sent = true; controller.enqueue(new Uint8Array(size).fill(97)); }
        else if (size <= 5) controller.close();
      },
      cancel,
    });
    vi.stubGlobal("window", { fetch: vi.fn().mockResolvedValue(new Response(stream, { headers: { "content-length": "1" } })) });
    const out = await sendRequest(req, undefined, 5);
    if (size <= 5) {
      expect(out.ok && out.response.sizeBytes).toBe(size);
    } else {
      expect(!out.ok && out.error).toBe("Response exceeded 5 bytes");
      expect(cancel).toHaveBeenCalled();
    }
  });

  it("rejects an invalid limit", async () => {
    vi.stubGlobal("window", { fetch: vi.fn() });
    const out = await sendRequest(req, undefined, 0);
    expect(!out.ok && out.error).toMatch(/Response limit/);
  });
});

it("fails closed on browser redirects", async () => {
  const fetch = vi.fn((_request: Request) => Promise.reject(new TypeError("redirect blocked")));
  vi.stubGlobal("window", { fetch });
  const out = await sendRequest(req);
  expect(fetch.mock.calls[0][0].redirect).toBe("error");
  expect(out.ok).toBe(false);
});

it("does not forward credentials through a real two-origin redirect chain", async () => {
  const seen: Array<Record<string, string | string[] | undefined>> = [];
  const servers: Server[] = [];
  const listen = async (handler: RequestListener) => {
    const server = createServer(handler);
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  };
  try {
    const other = await listen((request, response) => { seen.push(request.headers); response.writeHead(302, { Location: "/final" }); response.end(); });
    const first = await listen((request, response) => { seen.push(request.headers); response.writeHead(302, { Location: other + "/next" }); response.end(); });
    invoke.mockImplementation(async (_command, args) => {
      const r = await fetch(args.request.url, { method: args.request.method, headers: args.request.headers, redirect: "manual" });
      const body = await r.text();
      return reply(r.status, Array.from(r.headers.entries()), body);
    });
    // End the chain at the second origin after checking a second hop there.
    servers[0].removeAllListeners("request");
    servers[0].on("request", (request, response) => {
      seen.push(request.headers);
      if (request.url === "/next") response.writeHead(302, { Location: "/final" });
      else response.writeHead(200);
      response.end();
    });
    const out = await sendRequest({ method: "GET", url: first, headers: [["x-PARTNER", "secret"], ["Accept", "application/json"]], credentialHeaders: ["X-Partner"] });
    expect(out.ok, JSON.stringify(out)).toBe(true);
    expect(seen).toHaveLength(3);
    expect(seen[0]["x-partner"]).toBe("secret");
    expect(seen[1]["x-partner"]).toBeUndefined();
    expect(seen[2]["x-partner"]).toBeUndefined();
    expect(seen[2].accept).toBe("application/json");
  } finally {
    await Promise.all(servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  }
});

describe("request deadline", () => {
  const timeoutKey = "rest-runner.request-timeout-seconds";

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    vi.stubGlobal("localStorage", { getItem: (key: string) => key === timeoutKey ? "1" : null });
  });
  afterEach(() => vi.useRealTimers());

  it("shares one deadline across two desktop redirects", async () => {
    const budgets: number[] = [];
    let hops = 0;
    let rejectHop: (error: unknown) => void;
    invoke.mockImplementation((command, args) => {
      if (command === "http_cancel") {
        rejectHop({ kind: "cancelled", message: "Request cancelled" });
        return Promise.resolve();
      }
      args.started?.onmessage(null);
      budgets.push(args.request.timeoutMs);
      const hop = ++hops;
      return new Promise((resolve, reject) => {
        rejectHop = reject;
        setTimeout(() => resolve(hop < 3 ? reply(302, [["location", "/next"]]) : reply(200)), 400);
      });
    });
    const pending = sendRequest(req);
    await vi.advanceTimersByTimeAsync(1200);
    expect(budgets).toEqual([1000, 600, 200]);
    const result = await pending;
    expect(result).toMatchObject({ ok: false, kind: "timeout", error: "The request timed out after 1 second." });
    expect(result).not.toHaveProperty("detail");
  });

  function stalledFetch() {
    const fetch = vi.fn((_req: Request, options?: RequestInit): Promise<Response> => {
      const signal = options?.signal ?? _req.signal;
      return new Promise((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason), { once: true }));
    });
    vi.stubGlobal("window", { fetch });
    return fetch;
  }

  it("gives a queued request its entire budget once a slot frees up", async () => {
    const fetch = stalledFetch();
    const controllers = Array.from({ length: 4 }, () => new AbortController());
    const first = controllers.map((controller) => sendRequest(req, controller.signal));
    const queuedController = new AbortController();
    const queued = sendRequest(req, queuedController.signal);
    await vi.advanceTimersByTimeAsync(750);
    expect(fetch).toHaveBeenCalledTimes(4);
    controllers[0].abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(999);
    const finished = vi.fn();
    void queued.then(finished);
    await vi.advanceTimersByTimeAsync(0);
    expect(finished).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    queuedController.abort();
    controllers.forEach((controller) => controller.abort());
    await Promise.all(first);
    expect(await queued).toMatchObject({ kind: "timeout" });
  });

  it.each([true, false])("keeps the first stopping cause (user first: %s)", async (userFirst) => {
    stalledFetch();
    const caller = new AbortController();
    const pending = sendRequest(req, caller.signal);
    await vi.advanceTimersByTimeAsync(userFirst ? 999 : 1000);
    if (!userFirst) expect(caller.signal.aborted).toBe(false);
    caller.abort();
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toMatchObject({ kind: userFirst ? "cancelled" : "timeout" });
  });

  it("remembers Stop before the dispatch continuation runs", async () => {
    stalledFetch();
    const caller = new AbortController();
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    try {
      const pending = sendRequest(req, caller.signal);
      clock.mockReturnValue(999);
      caller.abort();
      clock.mockReturnValue(1001);
      expect(await pending).toMatchObject({ kind: "cancelled" });
    } finally {
      clock.mockRestore();
    }
  });

  it("allows the limit to be turned off", async () => {
    vi.stubGlobal("localStorage", { getItem: (key: string) => key === timeoutKey ? "0" : null });
    stalledFetch();
    const caller = new AbortController();
    const pending = sendRequest(req, caller.signal);
    const finished = vi.fn();
    void pending.then(finished);
    await vi.advanceTimersByTimeAsync(300_001);
    expect(finished).not.toHaveBeenCalled();
    caller.abort();
    expect(await pending).toMatchObject({ kind: "cancelled" });
  });
});

