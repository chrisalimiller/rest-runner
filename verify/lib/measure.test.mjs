import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ensureService, serviceInfo, stopService, takeTurn } from "./client.mjs";
import { overLimits, summarize, takeMeasureTurn } from "./measure.mjs";

// Its own port and folder, apart from the service agents use and from service.test.mjs.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "rr-measure-"));
const saved = { home: process.env.RR_VERIFY_HOME, port: process.env.RR_VERIFY_PORT };
const until = async (test) => {
  for (let i = 0; i < 100; i++) {
    if (await test()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("timed out");
};
const pools = async () => (await serviceInfo()).pools;
const idle = async () => Object.entries(await pools()).every(([name, p]) => name === "run" || (p.busy === 0 && p.waiting === 0));

beforeAll(async () => {
  process.env.RR_VERIFY_HOME = home;
  process.env.RR_VERIFY_PORT = String(49000 + Math.floor(Math.random() * 1000));
  await ensureService();
});
afterAll(async () => {
  await stopService();
  for (const [key, value] of [["RR_VERIFY_HOME", saved.home], ["RR_VERIFY_PORT", saved.port]])
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const run = (ms, frames = [], longTasks = [], elements = null) => ({ ms, frames, longTasks, elements });

it("reports the median, the spread, the 95th percentile frame, the longest task and the element count", () => {
  const frames = Array.from({ length: 100 }, (_, i) => i + 1);
  expect(summarize("sort", [run(100, frames, [60, 80], 5), run(90, [], [], 7), run(120, [], [70], 6)])).toEqual({
    name: "sort",
    times: 3,
    ms: 100,
    spread: 30,
    all: [100, 90, 120],
    frameMs: 95,
    longTaskMs: 80,
    elements: 7,
  });
  expect(() => summarize("sort", [])).toThrow(/not repeated/);
});

it("fails a number over its limit, and a limit on a number that was not measured", () => {
  const numbers = summarize("sort", [run(100, [16])]);
  expect(overLimits(numbers, { ms: 100, frameMs: 16, longTaskMs: 0 })).toEqual([]);
  expect(overLimits(numbers, { ms: 99, frameMs: 10 })).toEqual(["sort: ms is 100, over the limit of 99.", "sort: frameMs is 16, over the limit of 10."]);
  expect(overLimits(numbers, { elements: 5 })).toEqual(["sort: elements has a limit but was not measured."]);
});

it("a measure runs alone: it waits for running work, and new work waits for it", async () => {
  const check = await takeTurn("page");
  let measuring = false;
  const measure = takeMeasureTurn().then((release) => ((measuring = true), release));
  await until(async () => (await pools()).page.waiting === 1);
  expect(measuring).toBe(false);
  check();
  const release = await measure;

  const got = [];
  const others = ["page", "separate", "build", "heavy"].map((pool) => takeTurn(pool).then((r) => (got.push(pool), r)));
  await until(async () => Object.values(await pools()).reduce((sum, p) => sum + p.waiting, 0) === 4);
  expect(got).toEqual([]);
  release();
  (await Promise.all(others)).forEach((r) => r());
  await until(idle);
}, 30_000);

it("a killed measure gives the turns back", async () => {
  const client = JSON.stringify(new URL("measure.mjs", import.meta.url).href);
  const holder = spawn(process.execPath, ["--input-type=module", "-e", `import { takeMeasureTurn } from ${client}; await takeMeasureTurn(); console.log("held"); setInterval(() => {}, 1000);`], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((r) => holder.stdout.once("data", r));
  const check = takeTurn("page");
  const other = takeMeasureTurn();
  await until(async () => (await pools()).page.waiting === 1 && (await pools()).heavy.waiting === 1);
  holder.kill("SIGKILL");
  (await check)();
  (await other)();
  await until(idle);
}, 30_000);

it("a measure waits for each running check once, however many others are waiting", async () => {
  // Eight checks at work or waiting. After each one, its worker asks for the next, as a run of many checks does.
  let stop = false;
  let finished = 0;
  const workers = Array.from({ length: 8 }, async () => {
    while (!stop) {
      const release = await takeTurn("page");
      await new Promise((r) => setTimeout(r, 40));
      release();
      finished++;
    }
  });
  await until(() => finished >= 8);
  const before = finished;
  const release = await takeMeasureTurn();
  const passed = finished - before;
  release();
  stop = true;
  await Promise.all(workers);
  // The eight ahead of it, and those that still got in while it asked. Asking for one page after another let 20 or more by.
  expect(passed).toBeLessThanOrEqual(14);
  await until(idle);
}, 30_000);

it("a check that takes a page turn and then the separate one never blocks a measure", async () => {
  const running = await takeTurn("page");
  const measure = takeMeasureTurn().then((release) => release());
  await until(async () => (await pools()).page.waiting > 0);
  const check = (async () => {
    const page = await takeTurn("page");
    const separate = await takeTurn("separate");
    separate();
    page();
  })();
  running();
  await Promise.all([measure, check]);
  await until(idle);
}, 10_000);
