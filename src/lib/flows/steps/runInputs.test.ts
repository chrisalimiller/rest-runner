import { expect, it } from "vitest";
import { newRequest } from "../../defaults";
import type { FlowItems } from "../items";
import type { FlowStep, RunRequestNode } from "../types";
import { describeRunInputs } from "./singleStep";

const node = { id: "n", type: "run-request", requestId: "r", position: { x: 0, y: 0 }, retry: { times: 0, delayMs: 0 }, httpErrorsFail: true } as RunRequestNode;
const items = { findRequest: () => ({ ...newRequest(), url: "https://api.example.test/{{today}}" }) } as unknown as FlowItems;
const step = (extra: object) => ({ index: 1, nodeId: "n", notes: [], varsBefore: { then: "1" }, varsAfter: {}, status: "passed", ...extra }) as unknown as FlowStep;
const child = (vars: object) => ({ suite: { cases: [{ request: { ...newRequest(), url: "https://api.example.test/{{then}}" }, assertions: [] }] }, results: [{ vars }] });

it("reads the request as it was in the run, not as it is today", () => {
  expect(describeRunInputs(step({ child: child({ then: "1", today: "2" }) }), node, items, [], new Map()).map((e) => e.name)).toEqual(["then"]);
});

it("names what an older run did not record, and fills nothing in", () => {
  expect(describeRunInputs(step({}), node, items, [], new Map())).toEqual([{ name: "today", value: null, source: "no value kept by that run", missing: true }]);
});
