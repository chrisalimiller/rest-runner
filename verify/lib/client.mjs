// How the command line and the checks reach the shared service.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { home, tempDir } from "./store.mjs";

const port = () => Number(process.env.RR_VERIFY_PORT ?? 47631);
export const serviceUrl = () => `http://127.0.0.1:${port()}`;
const HEADERS = { "x-rr-verify": "1" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * One request on a connection of its own. `fetch` keeps connections for reuse, and a build blocks this process long
 * enough for the service to close one unnoticed.
 */
function call(route, { method = "GET", timeout = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(serviceUrl() + route, { method, headers: HEADERS, agent: false, timeout }, (res) => {
      let text = "";
      res.on("data", (part) => (text += part));
      res.on("end", () => resolve({ ok: res.statusCode === 200, text }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(Object.assign(new Error("No answer"), { code: "TIMEOUT" })));
    req.on("error", reject);
    req.end();
  });
}

/** The running service, or null. Throws when another program has the port. */
export async function serviceInfo() {
  let res;
  try {
    res = await call("/__rr/info", { timeout: 5000 });
  } catch (error) {
    if (error.code === "TIMEOUT") throw new Error(`Port ${port()} does not answer. Set RR_VERIFY_PORT to use another.`);
    return null;
  }
  let info = null;
  try {
    info = JSON.parse(res.text);
  } catch {
    // Not ours: reported below.
  }
  if (info?.service !== "rest-runner-verify") throw new Error(`Another program uses port ${port()}. Set RR_VERIFY_PORT to use another.`);
  return info;
}

/** Copies the service and Playwright out of the worktree, once per version. */
function runtime() {
  const source = path.join(import.meta.dirname, "service.mjs");
  const core = path.dirname(createRequire(import.meta.url).resolve("playwright-core/package.json"));
  const version = JSON.parse(fs.readFileSync(path.join(core, "package.json"), "utf8")).version;
  const text = fs.readFileSync(source, "utf8").replaceAll("\r\n", "\n");
  const id = createHash("sha256").update(version + text).digest("hex").slice(0, 16);
  const dir = path.join(home(), "runtime", id);
  if (!fs.existsSync(dir)) {
    const temp = tempDir("runtime");
    fs.cpSync(core, path.join(temp, "node_modules/playwright-core"), { recursive: true });
    fs.writeFileSync(path.join(temp, "service.mjs"), text);
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    try {
      fs.renameSync(temp, dir);
    } catch (error) {
      fs.rmSync(temp, { recursive: true, force: true });
      if (!fs.existsSync(dir)) throw error;
    }
  }
  return { id, script: path.join(dir, "service.mjs") };
}

function start({ id, script }) {
  const log = fs.openSync(path.join(home(), "service.log"), "a");
  const env = { ...process.env, RR_VERIFY_HOME: home(), RR_VERIFY_PORT: String(port()), RR_VERIFY_ID: id };
  spawn(process.execPath, [script], { cwd: home(), env, detached: true, windowsHide: true, stdio: ["ignore", log, log] }).unref();
  fs.closeSync(log);
}

const retire = () => call("/__rr/retire", { method: "POST" }).catch(() => {});

/** Starts the service if needed. One from another version is asked to leave once its runs are done. */
export async function ensureService() {
  const wanted = runtime();
  let startedAt = 0;
  for (let failures = 0; failures < 3; await sleep(100)) {
    const info = await serviceInfo();
    if (info && info.id === wanted.id && !info.retiring) return { url: serviceUrl(), pid: info.pid };
    if (info) {
      if (!info.retiring) await retire();
      startedAt = 0;
    } else if (Date.now() - startedAt > 10_000) {
      if (startedAt) failures++;
      start(wanted);
      startedAt = Date.now();
    }
  }
  throw new Error(`The verify service did not start. See ${path.join(home(), "service.log")}`);
}

/**
 * Waits for a turn and returns the function that gives it back. A command first takes a "run" turn, which starts the
 * service. The other turns belong to that run, so they never wait for a new service: a service on its way out waits
 * for the run, and the two would wait for each other.
 */
export async function takeTurn(pool) {
  for (;;) {
    if (pool === "run") await ensureService();
    const release = await new Promise((resolve) => {
      const req = http.get(`${serviceUrl()}/__rr/turn?pool=${pool}`, { agent: false, headers: HEADERS }, (res) => {
        res.on("error", () => {});
        res.resume();
        resolve(res.statusCode === 200 ? () => req.destroy() : null);
      });
      req.on("error", () => resolve(null));
    });
    if (release) return release;
    if (pool !== "run") throw new Error("The verify service stopped during this run. Run the command again.");
    await sleep(100);
  }
}

export async function browserEndpoint() {
  const { ok, text } = await call("/__rr/browser");
  if (!ok) throw new Error(text);
  return JSON.parse(text).endpoint;
}

/** Ends the service after the runs that are using it. */
export async function stopService() {
  while (await serviceInfo()) {
    await retire();
    await sleep(100);
  }
}
