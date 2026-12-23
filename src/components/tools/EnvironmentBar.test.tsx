import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { newEnvironment, type Environment } from "../../lib/environments";
import type { ResolvedToolEnvironment } from "../../lib/tools/environment";
import { EnvironmentBar } from "./EnvironmentBar";

const env = (id: string, name: string): Environment => ({ ...newEnvironment(name), id });
const staging = env("staging", "Staging");
const prod = env("prod", "Production");

const html = (on: ResolvedToolEnvironment, app: Environment | null = prod, answersFrom: string | null = null) =>
  renderToStaticMarkup(<EnvironmentBar on={on} app={app} environments={[staging, prod]} answersFrom={answersFrom} onChange={() => {}} />);

describe("where the tool runs", () => {
  it("is a thin line while the tool follows the app", () => {
    const out = html({ usable: true, locked: false, environment: prod });
    expect(out).toContain("Follows the app: ");
    expect(out).toContain("Production");
    expect(out).toContain("Lock to an environment");
    expect(out).not.toContain("env-strip");
  });

  it("is a strip naming the lock, and what the app is on when that differs", () => {
    const out = html({ usable: true, locked: true, environment: staging });
    expect(out).toContain("Locked to Staging");
    expect(out).toContain("The app is on Production. This tool still uses Staging.");
    expect(out).toContain("Change");
    expect(out).toContain("Unlock");
    expect(html({ usable: true, locked: true, environment: staging }, staging)).toContain("It stays here when you switch the app.");
  });

  it("says why nothing can run when the locked environment was deleted", () => {
    const out = html({ usable: false, locked: true, environmentId: "gone" }, prod, "Staging");
    expect(out).toContain("Locked to an environment that was deleted");
    expect(out).toContain("Look up is off until you pick another environment or unlock.");
    expect(out).toContain("These answers are from <strong>Staging</strong>");
  });

  it("names the environment old answers came from", () => {
    expect(html({ usable: true, locked: false, environment: prod }, prod, "Staging")).toContain("These answers are from <strong>Staging</strong>");
  });
});
