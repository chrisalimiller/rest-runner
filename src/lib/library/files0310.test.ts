import { describe, expect, it } from "vitest";
import flowsFile from "../../../verify/fixtures/0310/flows.json?raw";
import sendsText from "../../../verify/fixtures/0310/sends.json?raw";
import suitesFile from "../../../verify/fixtures/0310/suites.json?raw";
import toolsFile from "../../../verify/fixtures/0310/tools.json?raw";
import workspaceFile from "../../../verify/fixtures/0310/workspace.json?raw";
import { locate, remove, updateExample, updateRequest, type Collection } from "../collections";
import { newRequest } from "../defaults";
import { computeImport, defaultChoice, resolutionsFor, scanText, type Resolution } from "../importFlow";
import { resolveSuites } from "../testing/caseRequest";
import { partsOf, REQUEST_PARTS, samePart } from "../testing/requestSame";
import { runSuite } from "../testing/runner";
import { inlineScriptRunner as scripts } from "../testing/scriptTestHelper";
import { parseCsv } from "../csv";
import { runFlow } from "../flows/engine";
import { runLookup, runWriteCall } from "../tools/engine";
import type { PreparedRequest, RequestDef, SendOutcome } from "../types";
import type { Workspace } from "../workspace";

/**
 * The files were written by 0.3.10's own export code (tag v0.3.10) from made-up data, and sends.json by its own runners: what each
 * suite, flow and tool sent there.
 */
const files = { workspace: workspaceFile, suites: suitesFile, flows: flowsFile, tools: toolsFile };
type Sends = Record<string, PreparedRequest[]>;
const sends = JSON.parse(sendsText) as { suites: Sends; flows: Sends; tools: Sends };

const empty: Workspace = { collections: [], environments: [], suites: [], flows: [], tools: [] };
const load = (here: Workspace, text: string, resolution: Resolution) => {
  const choices = scanText("file.json", text).items.map((item) => ({ ...defaultChoice(item), resolution: resolutionsFor(item.kind).includes(resolution) ? resolution : ("replace" as const) }));
  return computeImport(here, choices).workspace;
};

const at = (cols: Collection[], id: string) => {
  const found = locate(cols, id);
  if (found?.kind !== "request") throw new Error(`${id} is not here`);
  return found.node.request;
};
/** The same workspace some time later: requests edited, one and an example removed. */
function edited(): Workspace {
  const w = load(empty, workspaceFile, "replace");
  let cols = w.collections;
  cols = updateRequest(cols, { ...at(cols, "r-list"), url: "{{baseUrl}}/edited", preScript: "" });
  cols = updateRequest(cols, { ...at(cols, "r-login"), body: "edited", postScript: "" });
  cols = remove(remove(cols, "r-gql"), "ex-page");
  return { ...w, collections: cols };
}
/** Another computer, with other items under the same names and one id that means something else. */
function stranger(): Workspace {
  const w = load(empty, workspaceFile, "replace");
  const other = JSON.parse(JSON.stringify(w).replace(/"(c|r|s|k|w|u|ex|fo)-/g, '"other-$1-').replaceAll("other-r-add", "r-list")) as Workspace;
  return { ...other, collections: other.collections.map((c) => ({ ...c, name: c.name === "Shop API" ? "Shop API" : "Billing" })) };
}
const places: [string, () => Workspace][] = [["an empty app", () => empty], ["the same workspace, edited since", edited], ["a workspace with the same names", stranger]];

const envVars = Object.fromEntries((JSON.parse(workspaceFile) as Workspace).environments[0].vars.map((v) => [v.key, v.value]));
const signal = new AbortController().signal;

async function sentBy(run: (send: (r: PreparedRequest) => Promise<SendOutcome>) => Promise<unknown>): Promise<unknown> {
  const sent: PreparedRequest[] = [];
  const body = '{"token":"t-1","id":3}';
  await run(async (request) => {
    sent.push(structuredClone(request));
    return { ok: true, request, sentAt: "", response: { status: 200, statusText: "", headers: [["content-type", "application/json"]], body, sizeBytes: body.length, durationMs: 0 } };
  });
  return JSON.parse(JSON.stringify(sent));
}

async function sendsOf(before: Workspace, now: Workspace, kinds: ("suites" | "flows" | "tools")[]) {
  const suites = resolveSuites(now.suites, now.collections);
  const findRequest = (id: string) => {
    const x = locate(now.collections, id);
    return x?.kind === "request" ? x.node.request : x?.kind === "example" ? x.example.request : null;
  };
  const landed = <T extends { id: string; name: string }>(list: T[], old: { id: string }[], name: string) =>
    list.find((x) => !old.some((o) => o.id === x.id) && x.name.replace(/ \(\d+\)$/, "") === name) ?? list.find((x) => x.name === name)!;
  const out: Partial<typeof sends> = {};
  for (const kind of kinds) {
    const got: Sends = (out[kind] = {});
    for (const name of Object.keys(sends[kind])) {
      got[name] = (await sentBy(async (send) => {
        if (kind === "suites") {
          const s = landed(suites, before.suites, name);
          return runSuite(s, { rows: s.data ? parseCsv(s.data.text).rows : null, envVars, send, scripts, signal, onResult: () => {} });
        }
        if (kind === "flows") return runFlow(landed(now.flows, before.flows, name), { suites, findRequest, envVars, send, scripts, signal, environmentName: "", maxSteps: 100 });
        const tool = landed(now.tools, before.tools, name);
        const ctx = { findRequest, envVars, send, scripts, signal };
        await runLookup(tool, { id: "7" }, ctx);
        return runWriteCall(tool, tool.calls.find((c) => c.write)!.id, { id: "7" }, ctx);
      })) as PreparedRequest[];
    }
  }
  return out;
}

const parts = {
  workspace: ["suites", "flows", "tools"],
  suites: ["suites"],
  flows: ["flows"],
  tools: ["tools"],
} as const;

describe.each(Object.keys(files) as (keyof typeof files)[])("a %s file from 0.3.10", (kind) => {
  describe.each(places)("in %s", (_, place) => {
    it.each(["replace", "merge", "keep-both"] as const)("sends the same after %s, twice in a row", async (resolution) => {
      const expected = Object.fromEntries(parts[kind].map((k) => [k, sends[k]]));
      let here = place();
      for (let round = 0; round < 2; round++) {
        const now = load(here, files[kind], resolution);
        expect(await sendsOf(here, now, [...parts[kind]])).toEqual(expected);
        here = now;
      }
    });
  });
});

it("an imported copy follows its saved request in every part it did not change itself", () => {
  const loaded = load(empty, workspaceFile, "replace");
  const now: Omit<RequestDef, "id" | "name"> = {
    ...newRequest(),
    method: "DELETE",
    url: "{{baseUrl}}/later",
    params: [{ id: "later-p", key: "later", value: "1", enabled: true }],
    headers: [{ id: "later-h", key: "X-Later", value: "1", enabled: true }],
    bodyMode: "text",
    body: "later",
    auth: { type: "bearer", token: "{{later}}" },
    preScript: "// later",
    postScript: "// later",
    noCertificate: true,
  };
  // An example has no test scripts of its own to change, but is edited the same way.
  let cols = loaded.collections;
  for (const id of ["r-login", "r-list", "r-add", "r-gql"]) cols = updateRequest(cols, { ...now, id, name: at(cols, id).name });
  cols = updateExample(cols, { ...now, id: "ex-page", name: "Second page" });
  const parts = partsOf({ ...now, id: "", name: "" });
  const [suite] = resolveSuites(loaded.suites, cols);
  const kept = Object.fromEntries(suite.cases.map((c) => [c.id, REQUEST_PARTS.filter((p) => !samePart(partsOf(c.request)[p], parts[p]))]));
  const all = [...REQUEST_PARTS];
  expect(kept).toEqual({
    "k-login": [],
    "k-same": [],
    "k-url": ["url", "headers"],
    "k-example": [],
    "k-script": ["auth", "scripts"],
    "k-body": ["body", "noCertificate"],
    "k-method": ["method", "params"],
    "k-gql": ["body"],
    "k-own": all,
    "k-gone": all,
    "k-off": [],
  });
});
