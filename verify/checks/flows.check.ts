import type { Flow } from "../../src/lib/flows/types";
import { collections, expect, request, saved, test } from "../check";

const flow: Flow = {
  id: "greet",
  name: "Greet people",
  description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    { id: "loop", type: "loop", position: { x: 340, y: 160 }, data: { name: "people.csv", text: "id\n1\n2\n" } },
    { id: "get", type: "run-request", position: { x: 600, y: 160 }, requestId: "get-person", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
    { id: "list", type: "run-request", position: { x: 600, y: 340 }, requestId: "list-people", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
  ],
  edges: [
    { id: "e1", source: "start", sourceHandle: "next", target: "loop" },
    { id: "e2", source: "loop", sourceHandle: "row", target: "get" },
    { id: "e3", source: "loop", sourceHandle: "done", target: "list" },
  ],
};

test("runs a loop over CSV rows, then the step after it", async ({ app, api }) => {
  api.on("GET /local/people/1", { json: { name: "Ada" } });
  api.on("GET /local/people/2", { json: { name: "Alan" } });
  api.on("GET /local/people", { json: [] });
  await app.open({ section: "flows", flows: [flow], more: { "flow-open": "greet" } });
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect.poll(() => api.calls).toEqual(["GET /local/people/1", "GET /local/people/2", "GET /local/people"]);
  await expect(app.root.getByRole("button", { name: "Run", exact: true })).toBeVisible();
  await expect(app.root.locator(".react-flow__node").filter({ hasText: "List people" })).toContainText(/passed|✓|200/i);
  await app.shot("finished");
});

test("parallel branch variables survive the Join and reach the next request", async ({ app, api }) => {
  const a = saved(request("parallel-a", "{{baseUrl}}/parallel/a/{{id}}", { preScript: 'rr.vars.set("shared", "row-" + rr.data.id); rr.vars.set("fromA" + rr.data.id, "yes");' }));
  const b = saved(request("parallel-b", "{{baseUrl}}/parallel/b/{{id}}", { preScript: 'rr.vars.set("fromB" + rr.data.id, "yes");' }));
  const after = saved(request("parallel-after", "{{baseUrl}}/parallel/after?shared={{shared}}"));
  const parallel: Flow = {
    id: "parallel-vars",
    name: "Parallel variables",
    description: "",
    nodes: [
      { id: "start", type: "start", position: { x: 80, y: 160 } },
      { id: "loop", type: "loop", position: { x: 260, y: 160 }, data: { name: "rows.csv", text: "id\n1\n2" } },
      { id: "parallel", type: "parallel", position: { x: 460, y: 160 } },
      { id: "a", type: "run-request", position: { x: 680, y: 80 }, requestId: a.id, retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
      { id: "b", type: "run-request", position: { x: 680, y: 240 }, requestId: b.id, retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
      { id: "join", type: "join", position: { x: 900, y: 160 } },
      { id: "after", type: "run-request", position: { x: 1120, y: 160 }, requestId: after.id, retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
    ],
    edges: [
      { id: "start-loop", source: "start", sourceHandle: "next", target: "loop" },
      { id: "loop-parallel", source: "loop", sourceHandle: "row", target: "parallel" },
      { id: "loop-after", source: "loop", sourceHandle: "done", target: "after" },
      { id: "parallel-a", source: "parallel", sourceHandle: "branches", target: "a" },
      { id: "parallel-b", source: "parallel", sourceHandle: "branches", target: "b" },
      { id: "a-join", source: "a", sourceHandle: "passed", target: "join" },
      { id: "b-join", source: "b", sourceHandle: "passed", target: "join" },
    ],
  };
  api.on("GET /local/parallel/a/1", { json: { ok: true } });
  api.on("GET /local/parallel/a/2", { json: { ok: true } });
  api.on("GET /local/parallel/b/1", { json: { ok: true }, delayMs: 30 });
  api.on("GET /local/parallel/b/2", { json: { ok: true }, delayMs: 30 });
  api.on("GET /local/parallel/after", { json: { ok: true } });
  await app.open({ section: "flows", collections: [{ ...collections[0], items: [a, b, after] }], flows: [parallel] });
  await app.root.getByRole("button", { name: "Run", exact: true }).click();
  await expect.poll(() => api.calls.length).toBe(5);
  await expect(app.root.getByRole("button", { name: "Run", exact: true })).toBeVisible();
  const result = api.calls.at(-1);
  app.proof("parallel-variable-result", { calls: api.calls, finalRequest: result });
  expect(result).toBe("GET /local/parallel/after?shared=row-2");
});
