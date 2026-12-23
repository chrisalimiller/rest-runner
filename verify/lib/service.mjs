// One per computer. Owns the browser, serves stored builds and hands out turns. Started by client.mjs from a copy
// outside the repo, so removing a worktree never breaks it. The fixed port is the lock: a second one cannot start.
import childProcess from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const HOME = path.resolve(process.env.RR_VERIFY_HOME);
const PORT = Number(process.env.RR_VERIFY_PORT);
const ID = process.env.RR_VERIFY_ID;
const IDLE_MS = 5 * 60_000;
const KEEP_MS = 14 * 24 * 3600_000;
if (!process.env.RR_VERIFY_HOME || !PORT || !ID) throw new Error("Started by verify/lib/client.mjs, not directly.");

// This process has no console, so Windows would open a terminal window for the browser. Playwright has no setting for it.
const { spawn } = childProcess;
childProcess.spawn = (command, args, options) => spawn(command, args, { ...options, windowsHide: true });

/** `run` is held for a whole command, so the service never goes away under one. */
const pools = Object.fromEntries(Object.entries({ run: Infinity, page: 4, separate: 1, build: 1, heavy: 1 }).map(([name, size]) => [name, { size, busy: 0, queue: [] }]));
let retiring = false;
let lastUsed = Date.now();
let browser = null;

const quiet = () => Object.values(pools).every((p) => p.busy === 0 && p.queue.length === 0);
async function exit() {
  await browser?.then((b) => b.close()).catch(() => {});
  process.exit(0);
}
function settle() {
  lastUsed = Date.now();
  if (retiring && quiet()) void exit();
}

/** The turn lasts as long as the connection, so a killed agent gives it back. */
function turn(pool, res) {
  if (retiring && pool === pools.run) return res.writeHead(503).end();
  let held = false;
  const grant = () => {
    held = true;
    pool.busy++;
    res.writeHead(200);
    res.write("ok\n");
  };
  res.on("close", () => {
    if (held) {
      pool.busy--;
      pool.queue.shift()?.();
    } else {
      pool.queue = pool.queue.filter((g) => g !== grant);
    }
    settle();
  });
  if (pool.busy < pool.size) grant();
  else pool.queue.push(grant);
}

function launch() {
  browser ??= import("playwright-core").then(async ({ chromium }) => {
    // Playwright hides scrollbars by default, which hides real layout bugs.
    const server = await chromium.launchServer({ host: "127.0.0.1", ignoreDefaultArgs: ["--hide-scrollbars"] });
    server.on("close", () => (browser = null));
    return server;
  });
  browser.catch(() => (browser = null));
  return browser;
}

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".woff2": "font/woff2", ".png": "image/png", ".json": "application/json" };
function serve(req, res, pathname) {
  const build = /(?:^|;\s*)rr-build=([a-z0-9]+)(?:;|$)/.exec(req.headers.cookie ?? "")?.[1];
  const dist = path.join(HOME, "builds", build ?? "", "dist");
  const file = path.resolve(dist, "." + decodeURIComponent(pathname === "/" ? "/index.html" : pathname));
  if (!build || !file.startsWith(dist + path.sep) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store" });
  fs.createReadStream(file).pipe(res);
}

async function handle(req, res) {
  // Not under another name that points here, as a web page could arrange.
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? "")) return res.writeHead(403).end();
  const url = new URL(req.url, "http://127.0.0.1");
  const json = (body) => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  // A web page can send requests here, but not with this header. Only the pages the checks open need to go without it.
  if (["/__rr/turn", "/__rr/browser", "/__rr/retire"].includes(url.pathname) && !req.headers["x-rr-verify"]) return res.writeHead(403).end();
  if (url.pathname === "/__rr/info")
    return json({ service: "rest-runner-verify", id: ID, pid: process.pid, cwd: process.cwd(), script: import.meta.filename, browser: !!browser, retiring, pools: Object.fromEntries(Object.entries(pools).map(([n, p]) => [n, { busy: p.busy, waiting: p.queue.length }])) });
  if (url.pathname === "/__rr/turn") {
    const pool = Object.hasOwn(pools, url.searchParams.get("pool")) ? pools[url.searchParams.get("pool")] : null;
    return pool ? turn(pool, res) : res.writeHead(400).end();
  }
  if (url.pathname === "/__rr/browser") return json({ endpoint: (await launch()).wsEndpoint() });
  if (url.pathname === "/__rr/blank") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html><title>blank</title>");
  if (url.pathname === "/__rr/retire" && req.method === "POST") {
    retiring = true;
    res.writeHead(200).end();
    return settle();
  }
  return serve(req, res, url.pathname);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch?.((error) => {
    if (!res.headersSent) res.writeHead(500);
    res.end(String(error?.message ?? error));
  });
});
server.requestTimeout = 0;
server.on("error", (error) => {
  console.error(error.message);
  process.exit(1);
});
server.listen(PORT, "127.0.0.1", () => {
  fs.utimesSync(import.meta.dirname, new Date(), new Date());
  for (const kind of ["builds", "results", "runtime", "tmp"]) {
    const dir = path.join(HOME, kind);
    for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : [])
      try {
        if (Date.now() - fs.statSync(path.join(dir, name)).mtimeMs > KEEP_MS) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
      } catch (error) {
        // In use, or another agent removed it first. Old files must never keep the service from starting.
        console.error(`Not removed: ${error.message}`);
      }
  }
});
setInterval(() => {
  if (quiet() && Date.now() - lastUsed > IDLE_MS) void exit();
}, 10_000);
