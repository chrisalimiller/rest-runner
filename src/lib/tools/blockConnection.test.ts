import { expect, it } from "vitest";
import { newRequest } from "../defaults";
import { blockNeedsConnection } from "./blockConnection";
import { chartFieldKey } from "./chartMetric";
import { newBlock, newCall, newTool } from "./tools";
import type { BlockField } from "./types";

it("needs a connection if its source is missing", () => {
  const request = newRequest();
  const call = newCall(request.id, "Person");
  const tool = { ...newTool(), calls: [call], inputs: [{ name: "id", label: "ID", kind: "text" as const, default: "" }] };
  const lookup = (id: string) => id === request.id ? request : null;
  const fields = newBlock("fields", 0, { callId: call.id });
  expect(blockNeedsConnection(fields, tool, lookup)).toBe(false);
  expect(blockNeedsConnection(fields, tool, () => null)).toBe(true);
  expect(blockNeedsConnection({ ...fields, callId: undefined }, tool, lookup)).toBe(true);
  expect(blockNeedsConnection(newBlock("input", 0, { inputName: "id" }), tool, lookup)).toBe(false);
  expect(blockNeedsConnection(newBlock("input", 0, { inputName: "removed" }), tool, lookup)).toBe(true);
  expect(blockNeedsConnection(newBlock("note", 0), tool, lookup)).toBe(false);
});

it("a history chart connects to a tracked field instead of a request", () => {
  const field: BlockField = { path: "$.count", label: "Count", format: "number", track: true };
  const call = newCall("request", "People");
  const number = newBlock("number", 0, { callId: call.id, fields: [field] });
  const chart = newBlock("chart", 1, {
    chart: { kind: "line", source: { kind: "metric", blockId: number.id, fieldKey: chartFieldKey(number.id, field) } },
  });
  const tool = { ...newTool(), calls: [call] };
  expect(blockNeedsConnection(chart, { ...tool, blocks: [number, chart] }, () => null)).toBe(false);
  expect(blockNeedsConnection(chart, { ...tool, blocks: [chart] }, () => null)).toBe(true);
});
