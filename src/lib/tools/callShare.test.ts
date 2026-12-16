import { describe, expect, it } from "vitest";
import type { SendFn } from "../batch";
import type { PreparedRequest, SendOutcome } from "../types";
import { CallShare, graphqlIsQueryOnly, isReadOnlyRequest, shareKey, type ShareScope } from "./callShare";

const scope: ShareScope = { environmentId: "env-1", transportRevision: "r1" };
const get = (url = "https://api.test/items", headers: [string, string][] = []): PreparedRequest => ({ method: "GET", url, headers });
const gql = (query: string): PreparedRequest => ({ method: "POST", url: "https://api.test/graphql", headers: [], body: JSON.stringify({ query }), graphql: { errorsFail: true } });

function manualServer() {
  const calls: { req: PreparedRequest; signal?: AbortSignal; answer: (o: Partial<{ status: number; body: string; error: string }>) => void }[] = [];
  const send: SendFn = (req, signal) =>
    new Promise<SendOutcome>((resolve) => {
      const sentAt = new Date(0).toISOString();
      calls.push({
        req,
        signal,
        answer: (o) =>
          resolve(
            o.error !== undefined
              ? { ok: false, request: req, error: o.error, durationMs: 1, sentAt }
              : { ok: true, request: req, sentAt, response: { status: o.status ?? 200, statusText: "", headers: [], body: o.body ?? "{}", sizeBytes: (o.body ?? "{}").length, durationMs: 1 } },
          ),
      });
      signal?.addEventListener("abort", () => resolve({ ok: false, request: req, error: "Request cancelled", durationMs: 1, sentAt }));
    });
  return { send, calls };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("which requests may be shared", () => {
  it("shares GET, HEAD and OPTIONS, never a write method or a request that cannot be sent", () => {
    for (const method of ["GET", "HEAD", "OPTIONS"] as const) expect(isReadOnlyRequest({ ...get(), method })).toBe(true);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"] as const) expect(isReadOnlyRequest({ ...get(), method })).toBe(false);
    expect(isReadOnlyRequest({ ...get(), error: "bad variables" })).toBe(false);
  });

  it("shares a GraphQL document only when every operation in it is a query", () => {
    expect(graphqlIsQueryOnly("{ me { id } }")).toBe(true);
    expect(graphqlIsQueryOnly("query Me($id: ID!) { user(id: $id) { ...F } } fragment F on User { name }")).toBe(true);
    expect(graphqlIsQueryOnly('# mutation in a comment\nquery { search(q: "mutation") { id } }')).toBe(true);
    expect(graphqlIsQueryOnly("mutation { delete(id: 1) }")).toBe(false);
    expect(graphqlIsQueryOnly("subscription { ticks }")).toBe(false);
    expect(graphqlIsQueryOnly("query A { a } mutation B { b }")).toBe(false);
    expect(graphqlIsQueryOnly("fragment F on User { name }")).toBe(false);
    expect(graphqlIsQueryOnly("{ unbalanced ")).toBe(false);
    expect(isReadOnlyRequest(gql("{ me { id } }"))).toBe(true);
    expect(isReadOnlyRequest(gql("mutation { x }"))).toBe(false);
    expect(isReadOnlyRequest({ ...gql("{ me }"), body: "not json" })).toBe(false);
  });

  it("classifies GraphQL operations by their declaration, even when names are keywords", () => {
    expect(isReadOnlyRequest(gql("query subscription { items }"))).toBe(true);
    expect(isReadOnlyRequest(gql("query fragment { items }"))).toBe(true);
    expect(isReadOnlyRequest(gql("query List { ...mutation } fragment mutation on Query { items }"))).toBe(true);
    expect(isReadOnlyRequest(gql("query List { items } mutation query { updateItem }"))).toBe(false);
    expect(isReadOnlyRequest(gql("subscription query { ticks }"))).toBe(false);
  });
});

describe("shareKey", () => {
  it("is a hash, so a credential in the request never appears in the key", async () => {
    const key = await shareKey(scope, get("https://api.test/items", [["Authorization", "Bearer s3cret-token"]]));
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).not.toContain("s3cret");
  });

  it("differs across auth, environment and transport revision, and is null for a write", async () => {
    const base = await shareKey(scope, get("https://api.test/items", [["Authorization", "Bearer a"]]));
    expect(await shareKey(scope, get("https://api.test/items", [["Authorization", "Bearer a"]]))).toBe(base);
    expect(await shareKey(scope, get("https://api.test/items", [["Authorization", "Bearer b"]]))).not.toBe(base);
    expect(await shareKey({ ...scope, environmentId: "env-2" }, get("https://api.test/items", [["Authorization", "Bearer a"]]))).not.toBe(base);
    expect(await shareKey({ ...scope, transportRevision: "r2" }, get("https://api.test/items", [["Authorization", "Bearer a"]]))).not.toBe(base);
    expect(await shareKey(scope, { ...get(), noCertificate: true })).not.toBe(await shareKey(scope, get()));
    expect(await shareKey(scope, { ...get(), method: "POST" })).toBeNull();
  });
});

describe("CallShare: in flight", () => {
  const opts = { ttlMs: 0, fresh: false };

  it("sends concurrent identical requests once and hands every consumer the answer", async () => {
    const s = manualServer();
    const share = new CallShare();
    const reuse: string[] = [];
    const a = share.send("k", s.send, get(), undefined, opts);
    const b = share.send("k", s.send, get(), undefined, { ...opts, onReuse: (h) => reuse.push(h) });
    await tick();
    expect(s.calls).toHaveLength(1);
    s.calls[0].answer({ body: '{"n":1}' });
    const [ra, rb] = await Promise.all([a, b]);
    expect(ra).toBe(rb);
    expect(ra.ok && ra.response.body).toBe('{"n":1}');
    expect(reuse).toEqual(["in-flight"]);
  });

  it("a consumer that stops gets Cancelled at once; the others still get the answer and the send is not aborted", async () => {
    const s = manualServer();
    const share = new CallShare();
    const stopA = new AbortController();
    const a = share.send("k", s.send, get(), stopA.signal, opts);
    const b = share.send("k", s.send, get(), new AbortController().signal, opts);
    await tick();
    stopA.abort();
    const ra = await a;
    expect(ra.ok).toBe(false);
    expect(!ra.ok && ra.error).toBe("Cancelled");
    expect(s.calls[0].signal?.aborted).toBe(false);
    s.calls[0].answer({ body: "done" });
    const rb = await b;
    expect(rb.ok && rb.response.body).toBe("done");
  });

  it("aborts the send only when every consumer has stopped, and a later identical send starts anew", async () => {
    const s = manualServer();
    const share = new CallShare();
    const stopA = new AbortController();
    const stopB = new AbortController();
    const a = share.send("k", s.send, get(), stopA.signal, opts);
    const b = share.send("k", s.send, get(), stopB.signal, opts);
    await tick();
    stopA.abort();
    expect(s.calls[0].signal?.aborted).toBe(false);
    stopB.abort();
    expect(s.calls[0].signal?.aborted).toBe(true);
    await Promise.all([a, b]);
    const c = share.send("k", s.send, get(), undefined, opts);
    await tick();
    expect(s.calls).toHaveLength(2);
    s.calls[1].answer({});
    expect((await c).ok).toBe(true);
  });

  it("a consumer already stopped never sends or joins", async () => {
    const s = manualServer();
    const stop = new AbortController();
    stop.abort();
    const r = await new CallShare().send("k", s.send, get(), stop.signal, opts);
    expect(r.ok).toBe(false);
    await tick();
    expect(s.calls).toHaveLength(0);
  });
});

describe("CallShare: stored answers", () => {
  function clocked() {
    let t = 1_000_000;
    return { share: new CallShare({ now: () => t }), advance: (ms: number) => (t += ms) };
  }

  async function sendAndAnswer(share: CallShare, s: ReturnType<typeof manualServer>, o: { ttlMs: number; fresh?: boolean }, answer: Parameters<ReturnType<typeof manualServer>["calls"][number]["answer"]>[0] = {}) {
    const before = s.calls.length;
    const p = share.send("k", s.send, get(), undefined, { fresh: false, ...o });
    await tick();
    if (s.calls.length > before) s.calls[s.calls.length - 1].answer(answer);
    return p;
  }

  it("reuses a success within the call's TTL and sends again once it has passed", async () => {
    const { share, advance } = clocked();
    const s = manualServer();
    await sendAndAnswer(share, s, { ttlMs: 30_000 });
    advance(29_000);
    await sendAndAnswer(share, s, { ttlMs: 30_000 });
    expect(s.calls).toHaveLength(1);
    advance(2_000);
    await sendAndAnswer(share, s, { ttlMs: 30_000 });
    expect(s.calls).toHaveLength(2);
  });

  it("does not extend an expired answer when another call requests a longer TTL", async () => {
    const { share, advance } = clocked();
    const server = manualServer();
    await sendAndAnswer(share, server, { ttlMs: 1_000 });
    advance(2_000);
    await sendAndAnswer(share, server, { ttlMs: 30_000 });
    expect(server.calls).toHaveLength(2);
  });

  it("stores nothing without a TTL, and a call without one never reads a stored answer", async () => {
    const { share } = clocked();
    const s = manualServer();
    await sendAndAnswer(share, s, { ttlMs: 0 });
    expect(share.size).toBe(0);
    await sendAndAnswer(share, s, { ttlMs: 30_000 });
    expect(share.size).toBe(1);
    await sendAndAnswer(share, s, { ttlMs: 0 });
    expect(s.calls).toHaveLength(3);
  });

  it("never stores an error status, a network error, or a GraphQL errors answer", async () => {
    const { share } = clocked();
    const s = manualServer();
    await sendAndAnswer(share, s, { ttlMs: 30_000 }, { status: 500 });
    await sendAndAnswer(share, s, { ttlMs: 30_000 }, { error: "connection refused" });
    expect(share.size).toBe(0);
    const q = gql("{ me }");
    const p = share.send("g", s.send, q, undefined, { ttlMs: 30_000, fresh: false });
    await tick();
    s.calls[s.calls.length - 1].answer({ body: '{"errors":[{"message":"nope"}]}' });
    await p;
    expect(share.size).toBe(0);
  });

  it("fresh skips the stored answer and stores the new one", async () => {
    const { share } = clocked();
    const s = manualServer();
    await sendAndAnswer(share, s, { ttlMs: 30_000 }, { body: "old" });
    const r = await sendAndAnswer(share, s, { ttlMs: 30_000, fresh: true }, { body: "new" });
    expect(s.calls).toHaveLength(2);
    expect(r.ok && r.response.body).toBe("new");
    const again = await sendAndAnswer(share, s, { ttlMs: 30_000 });
    expect(again.ok && again.response.body).toBe("new");
  });

  it("does not store an answer whose send was aborted, or one in flight when clear() ran", async () => {
    const { share } = clocked();
    const s = manualServer();
    const stop = new AbortController();
    const p = share.send("k", s.send, get(), stop.signal, { ttlMs: 30_000, fresh: false });
    await tick();
    stop.abort();
    await p;
    const q = share.send("k", s.send, get(), undefined, { ttlMs: 30_000, fresh: false });
    await tick();
    share.clear();
    s.calls[1].answer({});
    await q;
    expect(share.size).toBe(0);
  });

  it("keeps at most maxEntries and maxBytes, dropping the least recently used", async () => {
    let t = 0;
    const share = new CallShare({ now: () => t, maxEntries: 2, maxBytes: 10 });
    const s = manualServer();
    const put = async (key: string, body: string) => {
      const p = share.send(key, s.send, get(`https://api.test/${key}`), undefined, { ttlMs: 60_000, fresh: false });
      await tick();
      s.calls[s.calls.length - 1].answer({ body });
      await p;
    };
    await put("a", "1");
    await put("b", "2");
    t += 1;
    await share.send("a", s.send, get("https://api.test/a"), undefined, { ttlMs: 60_000, fresh: false });
    await put("c", "3");
    expect(share.size).toBe(2);
    const sends = s.calls.length;
    await share.send("a", s.send, get("https://api.test/a"), undefined, { ttlMs: 60_000, fresh: false });
    expect(s.calls.length).toBe(sends);
    await put("big", "x".repeat(11));
    expect(share.size).toBe(2);
    await put("d", "123456789"); // 1 + 1 + 9 bytes is over 10: c, used least recently, goes
    expect(share.size).toBe(2);
    await share.send("a", s.send, get("https://api.test/a"), undefined, { ttlMs: 60_000, fresh: false });
    expect(s.calls.length).toBe(sends + 2);
  });
});
