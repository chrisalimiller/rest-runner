import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Environment } from "../lib/environments";
import { RunEnvironmentLabel } from "./RunEnvironmentLabel";

const local: Environment = { id: "local", name: "Local", color: "amber", vars: [] };
const staging: Environment = { id: "staging", name: "Staging", color: "green", vars: [] };

describe("RunEnvironmentLabel", () => {
  it("renders nothing when no environment name was recorded", () => {
    expect(renderToStaticMarkup(<RunEnvironmentLabel run={{}} current={staging} />)).toBe("");
    expect(renderToStaticMarkup(<RunEnvironmentLabel run={undefined} current={staging} />)).toBe("");
  });

  it("renders the matching environment without a mismatch notice", () => {
    const html = renderToStaticMarkup(
      <RunEnvironmentLabel run={{ environmentName: "Local", environmentDetails: { id: "local", color: "amber" } }} current={local} />,
    );
    expect(html).toContain("on");
    expect(html).toContain("Local");
    expect(html).not.toContain("differs");
    expect(html).not.toContain("app is on");
  });

  it("gives screen readers text when the app has switched away", () => {
    const html = renderToStaticMarkup(
      <RunEnvironmentLabel run={{ environmentName: "Local", environmentDetails: { id: "local", color: "amber" } }} current={staging} />,
    );
    expect(html).toContain("differs");
    expect(html).toContain('class="visually-hidden"');
    expect(html).toContain("app is on Staging");
  });

  it("gives screen readers text when switched to No environment or from No environment", () => {
    const fromLocal = renderToStaticMarkup(
      <RunEnvironmentLabel run={{ environmentName: "Local", environmentDetails: { id: "local" } }} current={null} />,
    );
    expect(fromLocal).toContain("app is on No environment");

    const fromNone = renderToStaticMarkup(
      <RunEnvironmentLabel run={{ environmentName: "", environmentDetails: { id: null } }} current={staging} />,
    );
    expect(fromNone).toContain("No environment");
    expect(fromNone).toContain("app is on Staging");
  });
});
