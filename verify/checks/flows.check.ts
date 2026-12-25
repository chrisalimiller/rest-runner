import type { Flow } from "../../src/lib/flows/types";
import { expect, test } from "../check";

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
