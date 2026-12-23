import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ensureService, serviceInfo, stopService, takeTurn } from "./client.mjs";

// Its own port and folder, so it never meets the service agents are using.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "rr-service-"));
const saved = { home: process.env.RR_VERIFY_HOME, port: process.env.RR_VERIFY_PORT };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (test) => {
  for (let i = 0; i < 100; i++) {
    if (await test()) return;
    await pause(50);
  }
  throw new Error("timed out");
};

beforeAll(() => {
  process.env.RR_VERIFY_HOME = home;
  process.env.RR_VERIFY_PORT = String(48000 + Math.floor(Math.random() * 1000));
});
afterAll(async () => {
  await stopService();
  for (const [key, value] of [["RR_VERIFY_HOME", saved.home], ["RR_VERIFY_PORT", saved.port]])
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const child = (code) => spawn(process.execPath, ["--input-type=module", "-e", `import * as c from ${JSON.stringify(new URL("client.mjs", import.meta.url).href)}; ${code}`], { stdio: ["ignore", "pipe", "inherit"] });
const output = (proc) => new Promise((r) => { let s = ""; proc.stdout.on("data", (d) => (s += d)); proc.on("exit", () => r(s.trim())); });

it("two agents starting at once share one service, run from the cache folder", async () => {
  const code = "console.log((await c.ensureService()).pid)";
  const pids = await Promise.all([output(child(code)), output(child(code)), output(child(code))]);
  expect(Number(pids[0])).toBeGreaterThan(0);
  expect(new Set(pids).size).toBe(1);
  const info = await serviceInfo();
  expect(fs.realpathSync.native(info.cwd)).toBe(fs.realpathSync.native(home));
  expect(info.script.startsWith(info.cwd)).toBe(true);
}, 30_000);

it("gives at most four page turns, and the fifth waits", async () => {
  await ensureService();
  const four = await Promise.all([1, 2, 3, 4].map(() => takeTurn("page")));
  let granted = false;
  const fifth = takeTurn("page").then((release) => ((granted = true), release));
  await until(async () => (await serviceInfo()).pools.page.waiting === 1);
  await pause(200);
  expect(granted).toBe(false);
  four[0]();
  const release = await fifth;
  expect((await serviceInfo()).pools.page.busy).toBe(4);
  release();
  four.slice(1).forEach((r) => r());
  await until(async () => (await serviceInfo()).pools.page.busy === 0);
}, 30_000);

it("a killed agent's turn goes to the next one", async () => {
  const holder = child(`await c.takeTurn("separate"); console.log("held"); setInterval(() => {}, 1000);`);
  await new Promise((r) => holder.stdout.once("data", r));
  const next = takeTurn("separate");
  await until(async () => (await serviceInfo()).pools.separate.waiting === 1);
  holder.kill("SIGKILL");
  (await next)();
}, 30_000);

it("serves only the chosen build", async () => {
  const { url } = await ensureService();
  const dist = path.join(home, "builds", "abc123", "dist");
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(dist, "index.html"), "this build");
  fs.writeFileSync(path.join(home, "secret.txt"), "no");
  const get = (p, build) => fetch(url + p, { headers: build ? { cookie: `rr-build=${build}` } : {} });
  expect(await (await get("/", "abc123")).text()).toBe("this build");
  expect((await get("/", "other")).status).toBe(404);
  expect((await get("/")).status).toBe(404);
  expect((await get("/missing.js", "abc123")).status).toBe(404);
  expect((await get("/..%2f..%2f..%2fsecret.txt", "abc123")).status).toBe(404);
  expect((await get("/", "..%2f..")).status).toBe(404);
});

it("a web page cannot take turns, start the browser or stop the service", async () => {
  const { url } = await ensureService();
  const status = async (p, init) => (await fetch(url + p, init)).status;
  expect(await status("/__rr/turn?pool=page")).toBe(403);
  expect(await status("/__rr/browser")).toBe(403);
  expect(await status("/__rr/retire", { method: "POST" })).toBe(403);
});

it("answers after a build that kept this process busy for longer than the service keeps a connection", async () => {
  await ensureService();
  const { pid } = await serviceInfo();
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 7000);
  expect((await serviceInfo())?.pid).toBe(pid);
}, 20_000);

it("a turn inside a run fails when the service is gone", async () => {
  await stopService();
  await expect(takeTurn("page")).rejects.toThrow(/service/);
}, 15_000);

it("leaves only after the runs using it, and still serves them", async () => {
  const { pid } = await ensureService();
  const run = await takeTurn("run");
  const stopped = stopService();
  await until(async () => (await serviceInfo()).retiring);
  // What a run needs while it finishes. Waiting for the next service here would freeze every agent.
  for (const pool of ["page", "separate", "build", "heavy"]) (await takeTurn(pool))();
  let started = false;
  const next = takeTurn("run").then((release) => ((started = true), release));
  await pause(300);
  expect(started).toBe(false);
  run();
  await stopped;
  (await next)();
  expect((await serviceInfo()).pid).not.toBe(pid);
}, 30_000);
