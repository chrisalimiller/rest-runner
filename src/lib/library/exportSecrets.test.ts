import { beforeEach, describe, expect, it, vi } from "vitest";
import { newCollection, requestNode, type Collection } from "../collections";
import { newRequest } from "../defaults";
import { ENVIRONMENTS_KEY } from "../environments";
import { toFlowsFile } from "../flows/flowFile";
import { newFlow, newNode } from "../flows/flows";
import type { FlowNode } from "../flows/types";
import { SECRET_MASK } from "../secrets";
import { requestFinder } from "../testing/caseRequest";
import { toSuitesFile } from "../testing/suiteFile";
import { cleanSuites, newSuite, newTestCase } from "../testing/suites";
import { newCall, newTool } from "../tools/tools";
import { toToolsFile } from "../tools/toolsFile";

const SECRET = "made-up-secret-7f3a";

beforeEach(() => {
  const environments = [{ id: "e", name: "Local", color: "none", vars: [{ id: "v", key: "token", value: SECRET, enabled: true, secret: true }] }];
  const data = new Map([[ENVIRONMENTS_KEY, JSON.stringify(environments)]]);
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) });
});

function collections(): Collection[] {
  const request = { ...newRequest(), id: "r", name: "Who am I", url: "https://api.example.test/me" };
  const response = { status: 200, statusText: "OK", headers: [["x-token", SECRET]] as [string, string][], body: `{"token":"${SECRET}"}`, truncated: false };
  return [{ ...newCollection("API"), items: [{ ...requestNode(request), examples: [{ id: "x", name: "Example", request: { ...request, id: "x" }, response }] }] }];
}

describe("a secret in a saved example response", () => {
  it("is masked in a flows file", () => {
    const flow = { ...newFlow("Smoke"), nodes: [{ ...newNode("run-request"), requestId: "r" } as FlowNode] };
    const text = toFlowsFile([flow], [], collections());
    expect(text).toContain("Who am I");
    expect(text).toContain(SECRET_MASK);
    expect(text).not.toContain(SECRET);
  });

  it("is masked in a suites file", () => {
    const find = requestFinder(collections());
    const text = toSuitesFile(cleanSuites([{ ...newSuite("Smoke"), cases: [newTestCase(find("r")!)] }], find), collections());
    expect(text).toContain("Who am I");
    expect(text).toContain(SECRET_MASK);
    expect(text).not.toContain(SECRET);
  });

  it("is masked in a tools file", () => {
    const text = toToolsFile([{ ...newTool("Lookup"), calls: [newCall("r", "Who")] }], collections());
    expect(text).toContain("Who am I");
    expect(text).toContain(SECRET_MASK);
    expect(text).not.toContain(SECRET);
  });
});
