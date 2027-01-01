import { describe, expect, it, vi } from "vitest";
import { newCollection, newFolder, requestNode, type Collection } from "./collections";
import { newRequest } from "./defaults";
import { newFlow, newNode } from "./flows/flows";
import type { StoredRun } from "./runs/record";
import { collectionItems, flowItems, fuzzyScore, historyItems, KIND_ORDER, readableUrl, runItems, searchQuickOpen, suiteItems, toolItems, type QuickItem } from "./quickOpen";
import { buildCommands, commandItems, type CommandCtx } from "./commands";
import { newSuite, newTestCase } from "./testing/suites";
import { SECRET_MASK } from "./secrets";
import { resetSecretStoreForTests, setSecrets } from "./secretStore";
import { newCall, newTool } from "./tools/tools";

function sampleCollections(): Collection[] {
  const c = newCollection("NaaP E-Bonding");
  const folder = newFolder("Trouble Ticket");
  const create = { ...newRequest(), id: "create", name: "Create ticket", method: "POST" as const };
  const get = { ...newRequest(), id: "get", name: "Get ticket" };
  folder.items = [requestNode(create, [{ id: "ex1", name: "Major severity", request: create }]), requestNode(get)];
  c.items = [folder, requestNode({ ...newRequest(), id: "health", name: "Health check" })];
  return [c];
}

describe("fuzzyScore", () => {
  it("needs every character in order", () => {
    expect(fuzzyScore("crt", "Create ticket")).not.toBeNull();
    expect(fuzzyScore("tc", "Create")).toBeNull();
    expect(fuzzyScore("", "anything")).toBe(0);
  });

  it("ranks direct and word-start matches higher", () => {
    expect(fuzzyScore("ticket", "Create ticket")!).toBeGreaterThan(fuzzyScore("ticket", "the incident keyset")!);
    expect(fuzzyScore("tick", "Get ticket")!).toBeGreaterThan(fuzzyScore("tick", "the incident keyset")!);
  });
});

describe("collectionItems", () => {
  it("lists requests and examples with their folder path", () => {
    const items = collectionItems(sampleCollections());
    expect(items.map((i) => `${i.kind}:${i.title}:${i.detail}`)).toEqual([
      "request:Create ticket:NaaP E-Bonding › Trouble Ticket",
      "example:Major severity:NaaP E-Bonding › Trouble Ticket › Create ticket",
      "request:Get ticket:NaaP E-Bonding › Trouble Ticket",
      "request:Health check:NaaP E-Bonding",
    ]);
  });
});

describe("searchQuickOpen", () => {
  const suite = { ...newSuite(), name: "Ticket lifecycle", cases: [{ ...newTestCase(), name: "Create ticket case" }] };
  const items: QuickItem[] = [
    ...collectionItems(sampleCollections()),
    ...historyItems([
      { id: "h1", method: "GET", url: "https://api.x/health", status: 200, sentAt: "2026-10-22T10:00:00Z", def: newRequest() },
      { id: "h2", method: "GET", url: "https://api.x/tickets", status: 500, sentAt: "2026-10-22T12:00:00Z", def: newRequest() },
    ]),
    ...suiteItems([suite]),
  ];

  it("groups by type in the given order, best match first", () => {
    const groups = searchQuickOpen(items, "ticket", KIND_ORDER);
    expect(groups.map((g) => g.kind)).toEqual(["request", "example", "suite", "case", "history"]);
    expect(groups[0].items.map((i) => i.title).sort()).toEqual(["Create ticket", "Get ticket"]);
    expect(searchQuickOpen(items, "create", KIND_ORDER)[0].items[0].title).toBe("Create ticket");
  });

  it("drops groups with no match", () => {
    expect(searchQuickOpen(items, "health", KIND_ORDER).map((g) => g.kind)).toEqual(["request", "history"]);
    expect(searchQuickOpen(items, "zzzz", KIND_ORDER)).toEqual([]);
  });

  it("shows recent items first with no query", () => {
    const history = searchQuickOpen(items, "", KIND_ORDER).find((g) => g.kind === "history");
    expect(history?.items.map((i) => i.id)).toEqual(["h2", "h1"]);
  });

  it("caps each group", () => {
    expect(searchQuickOpen(items, "", KIND_ORDER, 1).every((g) => g.items.length === 1)).toBe(true);
  });
});

describe("tool items", () => {
  it("lists tools, finds them and the New tool command runs", () => {
    const t = { ...newTool("Subscriber 360"), calls: [newCall("r", "A"), newCall("r", "B")] };
    expect(toolItems([t])).toEqual([{ kind: "tool", id: t.id, title: "Subscriber 360", detail: "2 calls" }]);
    expect(searchQuickOpen(toolItems([t]), "subscr", KIND_ORDER).map((g) => g.label)).toEqual(["Tools"]);
    const newToolSpy = vi.fn();
    const ctx: CommandCtx = { page: "runs", showsRequest: false, environments: [], activeEnvId: null, theme: "dark", density: "default", actions: { library: newToolSpy } as never };
    const cmd = buildCommands(ctx).find((c) => c.id === "new-tool");
    expect(cmd?.title).toBe("New tool");
    cmd?.run(ctx);
    expect(newToolSpy).toHaveBeenCalledWith({ type: "new", what: "tool" });
    expect(searchQuickOpen(commandItems(buildCommands(ctx), ctx), ">new t", KIND_ORDER)[0].items[0].id).toBe("new-tool");
  });
});

describe("flow items", () => {
  it("lists flows with their step count", () => {
    const f = newFlow("Nightly smoke");
    f.nodes.push(newNode("schedule"), newNode("run-suite"), newNode("note"));
    expect(flowItems([f])).toEqual([{ kind: "flow", id: f.id, title: "Nightly smoke", detail: "1 step" }]);
  });
});

describe("run items", () => {
  const run = (id: string, startedAt: string, subject: StoredRun["summary"]["subject"], failed: number): StoredRun =>
    ({ id, startedAt, summary: { subject, state: { at: "ended", how: "completed", finishedAt: startedAt }, counts: { unit: "steps", planned: 3, passed: 3 - failed, failed } } }) as unknown as StoredRun;

  it("lists the runs of every kind in one group, the latest first, and leaves single sends to History", () => {
    const flow = newFlow("Nightly smoke");
    const items = runItems([
      run("r1", "2026-10-25T09:00:00.000Z", { kind: "flow", flowId: flow.id, name: "Nightly smoke" } as never, 1),
      run("r2", "2026-10-26T09:00:00.000Z", { kind: "suite", suiteId: "s", name: "Nightly checks" } as never, 0),
      run("r3", "2026-10-27T09:00:00.000Z", { kind: "send", name: "Nightly ping" } as never, 0),
    ]);
    expect(items.map((i) => [i.kind, i.id, i.title])).toEqual([["run", "r1", "Nightly smoke"], ["run", "r2", "Nightly checks"]]);
    expect(items[0].detail).toMatch(/^Flow run · Completed 3 steps \(handled 1 failure\) · /);
    expect(items[1].detail).toMatch(/^Suite run · All 3 steps passed · /);
    const groups = searchQuickOpen([...flowItems([flow]), ...items], "", KIND_ORDER);
    expect(groups.map((g) => [g.label, g.items.length])).toEqual([["Flows", 1], ["Runs", 2]]);
    expect(groups[1].items[0].id).toBe("r2");
  });
});

describe("history items", () => {
  it("lead with the request name, then status, time and decoded path", () => {
    const [item] = historyItems([
      { id: "h1", method: "POST", url: "https://api.x/troubleTicket?fields=id%2Cstatus", status: 201, sentAt: "2026-10-22T10:00:00Z", def: { ...newRequest(), name: "Create ticket" } },
    ]);
    expect(item.title).toBe("Create ticket");
    expect(item.detail.startsWith("201 · ")).toBe(true);
    expect(item.detail.endsWith(" · api.x/troubleTicket?fields=id,status")).toBe(true);
  });

  it("show the end of URLs that share a long start, and are still found by the whole URL", () => {
    const base = "https://api.x/organisations/northern-region/customers/orders";
    const sent = historyItems([1001, 1002].map((n) => ({ id: String(n), method: "GET" as const, url: `${base}/${n}`, status: 200, sentAt: "", def: { ...newRequest(), name: "Get order" } })));
    const [group] = searchQuickOpen(sent, "northern-region", KIND_ORDER);
    expect(group.items.map((i) => i.detail)).toEqual(["200 · …/1001", "200 · …/1002"].map((d) => expect.stringMatching(new RegExp(`^200 · ….*${d.slice(-5)}$`))));
  });

  it("fall back to the URL when the request has no name", () => {
    const [item] = historyItems([{ id: "h2", method: "GET", url: "https://api.x/health", status: null, sentAt: "", def: { ...newRequest(), name: "" } }]);
    expect(item.title).toBe("api.x/health");
    expect(item.detail).toBe("ERR · api.x/health");
  });

  it("still find history by URL", () => {
    const items = historyItems([{ id: "h3", method: "GET", url: "https://api.x/tickets/42", status: 200, sentAt: "2026-10-22T10:00:00Z", def: { ...newRequest(), name: "Get ticket" } }]);
    expect(searchQuickOpen(items, "tickets/42", KIND_ORDER)[0].items[0].id).toBe("h3");
  });

  it("masks secrets in history item URLs", () => {
    const envSecret = "quickopen-env-secret-8842";
    const typedToken = "typedliteral12345";
    setSecrets("env-q", { apiKey: envSecret });
    try {
      const [item] = historyItems([
        {
          id: "h-sec",
          method: "GET",
          url: `https://api.x/items/${envSecret}?token=${typedToken}`,
          status: 200,
          sentAt: "2026-10-22T10:00:00Z",
          def: { ...newRequest(), name: "", auth: { type: "apikey", key: "token", value: typedToken, addTo: "query" } },
        },
      ]);
      for (const field of [item.title, item.url, item.detail]) {
        expect(field).not.toContain(envSecret);
        expect(field).not.toContain(typedToken);
        expect(field).toContain(SECRET_MASK);
      }
    } finally {
      resetSecretStoreForTests();
    }
  });
});

describe("readableUrl", () => {
  it("drops the scheme and decodes escapes, keeping bad escapes as written", () => {
    expect(readableUrl("https://a.b/x?q=a%20b%2Cc")).toBe("a.b/x?q=a b,c");
    expect(readableUrl("http://a.b/%E0%A4%A")).toBe("a.b/%E0%A4%A");
  });
});

const ctx: CommandCtx = {
  page: "library",
  showsRequest: true,
  environments: [{ id: "e1", name: "Staging" }],
  activeEnvId: null,
  theme: "system",
  density: "default",
  actions: {} as CommandCtx["actions"],
};

describe("command items", () => {
  const items = [...commandItems(buildCommands(ctx), ctx), ...collectionItems(sampleCollections())];
  const kinds = (q: string) => searchQuickOpen(items, q, KIND_ORDER).map((g) => g.kind);

  it("are found by curl, paste or import, and come first when no request is named that", () => {
    for (const q of ["curl", "cu", "paste", "Import from"]) {
      const groups = searchQuickOpen(items, q, KIND_ORDER);
      expect(groups[0]).toMatchObject({ kind: "command", label: "Commands" });
      expect(groups[0].items[0].title).toBe("Import from cURL…");
    }
  });

  it("finds the unified Import command by import or postman", () => {
    for (const q of ["import", "postman", "insomnia", "env"]) {
      const groups = searchQuickOpen(items, q, KIND_ORDER);
      expect(groups[0].kind).toBe("command");
      expect(groups[0].items.map((i) => i.title)).toContain("Import…");
    }
    expect(searchQuickOpen(items, "import", KIND_ORDER)[0].items[0].title).toBe("Import…");
  });

  it("come after the other groups with no query, and after a request whose title contains the query", () => {
    expect(kinds("").at(-1)).toBe("command");
    expect(kinds("ticket")).not.toContain("command");
    const withName = [...items, { kind: "request" as const, id: "x", title: "Send invoice", detail: "" }];
    const groups = searchQuickOpen(withName, "send", KIND_ORDER);
    expect(groups[0].kind).toBe("request");
    expect(groups.at(-1)?.kind).toBe("command");
  });

  it("do not match one-letter queries", () => {
    expect(kinds("r")).not.toContain("command");
  });

  it("with a leading > show only commands, all of them when nothing follows", () => {
    const all = searchQuickOpen(items, ">", KIND_ORDER);
    expect(all).toHaveLength(1);
    expect(all[0].items.length).toBe(items.filter((i) => i.kind === "command").length);
    const dark = searchQuickOpen(items, "> dark", KIND_ORDER);
    expect(dark).toHaveLength(1);
    expect(dark[0].items[0].title).toBe("Appearance: Dark");
    expect(searchQuickOpen(items, ">zzzz", KIND_ORDER)).toEqual([]);
  });

  it("find environments by name after the Environment: prefix", () => {
    const titles = searchQuickOpen(items, ">Environment: ", KIND_ORDER)[0].items.map((i) => i.title);
    expect(titles).toEqual(["Environment: None", "Environment: Staging"]);
  });
});

describe("command palette matching", () => {
  const items: QuickItem[] = (
    [
      ["Settings and about…", "settings preferences about update upgrade"],
      ["Import from cURL…", "curl paste import command"],
      ["Send request", "run request send"],
      ["Go to Runs", "switch go page runs"],
      ["Export workspace…", "export save backup download file"],
      ["Clear history", "clear history delete remove sent"],
      ["Environment: Staging", "env environment switch"],
      ["Environment: None", "env environment switch"],
      ["Display density: Comfortable", "display density compact comfortable spacing size text rows"],
    ] as const
  ).map(([title, keywords], i) => ({ kind: "command", id: `c${i}`, title, detail: "", keywords }));
  const titles = (q: string) => searchQuickOpen(items, q, KIND_ORDER).flatMap((g) => g.items.map((i) => i.title));

  it(">send lists Send request and nothing unrelated", () => {
    expect(titles(">send")).toEqual(["Send request"]);
  });
  it("puts title matches before keyword matches", () => {
    expect(titles(">import")[0]).toBe("Import from cURL…");
  });
  it("still allows a short abbreviation of a title", () => {
    expect(titles(">gtr")).toEqual(["Go to Runs"]);
  });
  it("matches several words one by one", () => {
    expect(titles(">env staging")).toEqual(["Environment: Staging"]);
    expect(titles(">environment staging")).toEqual(["Environment: Staging"]);
    expect(titles(">density comfortable")).toEqual(["Display density: Comfortable"]);
    expect(titles(">env: staging")).toEqual(["Environment: Staging"]);
  });
});
