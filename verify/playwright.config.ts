import { defineConfig } from "@playwright/test";

/** Set by cli.mjs: which checks to run on which build, the shared browser, and where the results go. */
const run = process.env.RR_VERIFY_RUN;
if (!run) throw new Error("Use `npm run verify`. It shares one browser and one set of results with the other agents.");
const { versions, endpoint, out } = JSON.parse(run) as { versions: { label: string; build: string; checks: string[] }[]; endpoint: string; out: string };

export default defineConfig<{ build: string; out: string }>({
  testDir: "checks",
  outputDir: `${out}/failures`,
  reporter: [["list"], ["json", { outputFile: `${out}/report.json` }]],
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  workers: 4,
  timeout: 30_000,
  use: {
    connectOptions: { wsEndpoint: endpoint },
    screenshot: "only-on-failure",
    viewport: { width: 1280, height: 800 },
    colorScheme: "dark",
    locale: "en-US",
    timezoneId: "UTC",
    actionTimeout: 10_000,
    out,
  },
  projects: versions.map((v) => ({ name: v.label, testMatch: v.checks.map((name) => `${name}.check.ts`), use: { build: v.build } })),
});
