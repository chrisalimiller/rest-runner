import { expect, it } from "vitest";
import { captureRunEnvironment } from "./runEnvironment";

it("names an environment whose name is only spaces", () => {
  expect(captureRunEnvironment({ id: "e", name: "  ", vars: [] }).environmentName).toBe("(unnamed)");
  expect(captureRunEnvironment(null).environmentName).toBe("");
});
