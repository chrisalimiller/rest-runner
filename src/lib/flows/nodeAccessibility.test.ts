import { expect, it } from "vitest";
import { flowNodeAccessibleName } from "./nodeAccessibility";

it("names a canvas node with its type, title and result", () => {
  expect(flowNodeAccessibleName("run-request", "Fetch account", { status: "failed", statusCode: 404 }))
    .toBe("Run request, Fetch account, Failed, HTTP 404");
});

it("uses the shared result wording and keeps an unnamed start node concise", () => {
  expect(flowNodeAccessibleName("wait", "Wait 5 s", { status: "cancelled" })).toBe("Wait, Wait 5 s, Stopped");
  expect(flowNodeAccessibleName("start", "Start")).toBe("Start, No run result");
});

it("names notes without a run result", () => {
  expect(flowNodeAccessibleName("note", "Login section")).toBe("Sticky note, Login section");
  expect(flowNodeAccessibleName("note", "Sticky note", { status: "done" })).toBe("Sticky note");
});
