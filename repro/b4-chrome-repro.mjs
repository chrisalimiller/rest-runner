#!/usr/bin/env node
/**
 * Self-contained real-Chrome + real-IndexedDB repro runner for B4 (metric history, trends and alerts).
 * Zero external dependencies (Node 22 built-in WebSocket + http + Vite from local node_modules).
 *
 * Usage:
 *   node repro/b4-chrome-repro.mjs <case>
 *
 * Cases:
 *   retention-untouched
 *   concurrent-alerts
 *   delete-toast-eviction
 *   delete-reload-orphan
 *   delete-readd-wipe
 *   failed-refresh-ui
 *   connect-format-ui
 *   all
 *
 * Exits 1 when the bug reproduces (proving the failure against the stated intent), 0 if the intent holds.
 */

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const REPO_ROOT = process.cwd();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function killPidTree(pid) {
  if (!pid) return;
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      // already dead
    }
  } else {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // already dead
    }
  }
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close(() => resolve(typeof addr === "object" && addr ? addr.port : 0));
    });
  });
}

function findChrome() {
  if (process.env.RR_VERIFY_BROWSER && fs.existsSync(process.env.RR_VERIFY_BROWSER)) return process.env.RR_VERIFY_BROWSER;
  const candidates =
    process.platform === "win32"
      ? [
          path.join(process.env.ProgramFiles || "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
          path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Google", "Chrome", "Application", "chrome.exe"),
          path.join(process.env.LOCALAPPDATA || "", "Google", "Chrome", "Application", "chrome.exe"),
          path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Microsoft", "Edge", "Application", "msedge.exe"),
          path.join(process.env.ProgramFiles || "C:\\Program Files", "Microsoft", "Edge", "Application", "msedge.exe"),
        ]
      : process.platform === "darwin"
        ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium"]
        : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
  for (const c of candidates) if (c && fs.existsSync(c)) return c;
  throw new Error("No Chrome/Chromium/Edge executable found. Set RR_VERIFY_BROWSER.");
}

async function waitForHttp(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch {
      // retry
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class Cdp {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 1;
    this.pending = new Map();
    this.ws = null;
  }
  async connect() {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", (e) => reject(new Error(`CDP WS error: ${e.message || e}`)));
      ws.addEventListener("message", (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
          else res(msg.result);
        }
      });
    });
    await this.send("Runtime.enable");
    await this.send("Page.enable");
  }
  send(method, params = {}) {
    const id = this.id++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || "Page eval error");
    }
    return res.result?.value;
  }
  async waitUntil(predicateExpr, timeoutMs = 15000, label = "condition") {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (await this.eval(predicateExpr)) return;
      await sleep(120);
    }
    throw new Error(`Timed out waiting for ${label}`);
  }
  async reload(appUrl) {
    await this.send("Page.reload");
    await sleep(300);
    await this.waitUntil(`document.readyState === "complete" && !!document.body.innerText.trim()`, 15000, `reload ${appUrl}`);
  }
  close() {
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
  }
}

async function withApp(fn) {
  const appPort = await findFreePort();
  const cdpPort = await findFreePort();
  const apiPort = await findFreePort();
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "rr-b4-repro-"));
  const appUrl = `http://127.0.0.1:${appPort}`;
  const apiUrl = `http://127.0.0.1:${apiPort}`;

  let apiHandler = (_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
    res.end(JSON.stringify({ ok: true }));
  };
  const apiServer = http.createServer((req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "*", "Access-Control-Allow-Headers": "*" });
      res.end();
      return;
    }
    apiHandler(req, res);
  });
  await new Promise((resolve) => apiServer.listen(apiPort, "127.0.0.1", resolve));

  const viteBin = path.join(REPO_ROOT, "node_modules", "vite", "bin", "vite.js");
  const vite = spawn(process.execPath, [viteBin, "--host", "127.0.0.1", "--port", String(appPort), "--strictPort"], {
    cwd: REPO_ROOT,
    stdio: "ignore",
  });

  let chrome = null;
  let cdp = null;
  try {
    await waitForHttp(appUrl, 25000);
    chrome = spawn(
      findChrome(),
      [
        "--headless=new",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-gpu",
        `--remote-debugging-port=${cdpPort}`,
        `--user-data-dir=${profileDir}`,
        "--window-size=1280,900",
        appUrl,
      ],
      { stdio: "ignore" },
    );

    const targetsRes = await waitForHttp(`http://127.0.0.1:${cdpPort}/json/list`, 20000);
    let page = (await targetsRes.json()).find((t) => t.type === "page" && t.webSocketDebuggerUrl);
    for (let i = 0; !page && i < 40; i++) {
      await sleep(150);
      const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
      page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
    }
    if (!page) throw new Error("No Chrome page target found");

    cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.waitUntil(`!!document.querySelector('#first-run-title') || !!document.querySelector('[aria-label="Sections and tools"]')`, 20000, "app hydration");

    // Dismiss welcome dialog if shown
    await cdp.eval(`(() => {
      const btn = [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes('Start empty'));
      if (btn) btn.click();
    })()`);
    await cdp.waitUntil(`!!document.querySelector('[aria-label="Sections and tools"]')`, 10000, "main shell");

    return await fn({ cdp, appUrl, apiUrl, setApiHandler: (h) => (apiHandler = h) });
  } finally {
    cdp?.close();
    killPidTree(chrome?.pid);
    killPidTree(vite?.pid);
    await new Promise((r) => apiServer.close(() => r()));
    await sleep(250);
    try {
      fs.rmSync(profileDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup error on Windows file handle release
    }
  }
}

const CASES = {
  async "retention-untouched"({ cdp }) {
    const out = await cdp.eval(`(async () => {
      const store = await import("/src/lib/tools/metricsStore.ts");
      const m = await import("/src/lib/tools/metrics.ts");
      const DAY = 24 * 60 * 60 * 1000;
      const t0 = Date.UTC(2026, 0, 1);
      const t91 = t0 + 91 * DAY;
      const k1 = m.metricKey("b1", { path: "$.amount" }, "order-1");
      const k2 = m.metricKey("b1", { path: "$.amount" }, "order-2");
      await store.metricsSink.append([{ toolId: "t-ret", metricKey: k1, at: t0, value: 100 }], t0);
      await store.metricsSink.append([{ toolId: "t-ret", metricKey: k2, at: t91, value: 200 }], t91);
      const oldPts = await store.seriesFor("t-ret", k1);
      return {
        expiredMetricKey: k1,
        pointsOlderThan90DaysStillStored: oldPts.length,
        ageDays: oldPts[0] ? (t91 - oldPts[0].at) / DAY : null,
      };
    })()`);
    const passed = out.pointsOlderThan90DaysStillStored === 0;
    return { case: "retention-untouched", passed, actual: out, required: { pointsOlderThan90DaysStillStored: 0 } };
  },

  async "concurrent-alerts"({ cdp }) {
    const out = await cdp.eval(`(async () => {
      const store = await import("/src/lib/tools/metricsStore.ts");
      const m = await import("/src/lib/tools/metrics.ts");
      const { newBlock, newCall, newTool } = await import("/src/lib/tools/tools.ts");
      const tool = {
        ...newTool("Dash"),
        id: "t-race",
        calls: [{ ...newCall("r", "Stats"), id: "c1" }],
        blocks: [newBlock("number", 0, { id: "b1", callId: "c1", title: "CPU", fields: [{ path: "$.cpu", label: "CPU", format: "number", track: true, alert: true, rules: [{ when: { op: "gt", value: "90" }, tone: "critical" }] }] })],
      };
      const res = (cpu) => ({ c1: { callId: "c1", name: "Stats", state: "done", status: 200, durationMs: 10, response: { status: 200, statusText: "OK", headers: [], body: JSON.stringify({ cpu }), sizeBytes: 12, durationMs: 10 } } });
      await m.recordRun(store.metricsSink, tool, res(40), 1000, 1000);
      const [a, b] = await Promise.all([
        m.recordRun(store.metricsSink, tool, res(95), 2000, 2000),
        m.recordRun(store.metricsSink, tool, res(96), 2001, 2001),
      ]);
      return { runAAlerts: a.map(x => x.tone + ":" + x.text), runBAlerts: b.map(x => x.tone + ":" + x.text), totalAlerts: a.length + b.length };
    })()`);
    const passed = out.totalAlerts === 1;
    return { case: "concurrent-alerts", passed, actual: out, required: { totalAlerts: 1 } };
  },

  async "delete-toast-eviction"({ cdp, appUrl }) {
    await cdp.eval(`(async () => {
      const { newBlock, newCall, newTool, saveTools } = await import("/src/lib/tools/tools.ts");
      const store = await import("/src/lib/tools/metricsStore.ts");
      const m = await import("/src/lib/tools/metrics.ts");
      const tools = [1, 2, 3, 4, 5].map(n => ({
        ...newTool("Evict " + n),
        id: "evict-" + n,
        calls: [{ ...newCall("r1", "Stats"), id: "c1" }],
        blocks: [newBlock("number", 0, { id: "b1", callId: "c1", title: "CPU", fields: [{ path: "$.cpu", label: "CPU", format: "number", track: true }] })],
      }));
      saveTools(tools);
      localStorage.setItem("rest-runner.section", JSON.stringify("tools"));
      localStorage.setItem("rest-runner.tool-open", JSON.stringify("evict-1"));
      const key = m.metricKey("b1", { path: "$.cpu" });
      const now = Date.now();
      for (const t of tools) await store.metricsSink.append([{ toolId: t.id, metricKey: key, at: now - 1000, value: 42 }], now);
    })()`);
    await cdp.reload(appUrl);
    await cdp.waitUntil(`document.body.innerText.includes("Evict 1")`, 10000, "Evict 1");

    // Delete all 5 tools in succession through the real UI
    for (let n = 1; n <= 5; n++) {
      await cdp.eval(`(() => {
        const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').trim() === "Evict ${n}");
        if (!b) throw new Error("tool button Evict ${n} not found");
        b.click();
      })()`);
      await sleep(80);
      await cdp.eval(`(() => {
        const b = document.querySelector('button[aria-label="Tool actions"]');
        if (!b) throw new Error("Tool actions not found");
        b.click();
      })()`);
      await sleep(80);
      await cdp.eval(`(() => {
        const item = [...document.querySelectorAll('[role="menuitem"]')].find(x => (x.textContent || '').includes("Delete tool"));
        if (!item) throw new Error("Delete tool menuitem not found");
        item.click();
      })()`);
      await sleep(80);
    }

    // Wait past the 8-second Undo toast window until 0 toasts remain
    await sleep(9000);
    const out = await cdp.eval(`(async () => {
      const store = await import("/src/lib/tools/metricsStore.ts");
      const m = await import("/src/lib/tools/metrics.ts");
      const key = m.metricKey("b1", { path: "$.cpu" });
      const counts = {};
      for (let n = 1; n <= 5; n++) counts["evict-" + n] = (await store.seriesFor("evict-" + n, key)).length;
      return { visibleToasts: document.querySelectorAll(".toast").length, pointsRemainingByDeletedTool: counts };
    })()`);
    const passed = Object.values(out.pointsRemainingByDeletedTool).every((c) => c === 0);
    return {
      case: "delete-toast-eviction",
      passed,
      actual: out,
      required: { visibleToasts: 0, pointsRemainingByDeletedTool: { "evict-1": 0, "evict-2": 0, "evict-3": 0, "evict-4": 0, "evict-5": 0 } },
    };
  },

  async "delete-reload-orphan"({ cdp, appUrl }) {
    await cdp.eval(`(async () => {
      const { newBlock, newCall, newTool, saveTools } = await import("/src/lib/tools/tools.ts");
      const store = await import("/src/lib/tools/metricsStore.ts");
      const m = await import("/src/lib/tools/metrics.ts");
      const tool = {
        ...newTool("Reload Victim"),
        id: "reload-victim",
        calls: [{ ...newCall("r1", "Stats"), id: "c1" }],
        blocks: [newBlock("number", 0, { id: "b1", callId: "c1", title: "CPU", fields: [{ path: "$.cpu", label: "CPU", format: "number", track: true }] })],
      };
      saveTools([tool]);
      localStorage.setItem("rest-runner.section", JSON.stringify("tools"));
      localStorage.setItem("rest-runner.tool-open", JSON.stringify("reload-victim"));
      const key = m.metricKey("b1", { path: "$.cpu" });
      const now = Date.now();
      await store.metricsSink.append([{ toolId: "reload-victim", metricKey: key, at: now - 1000, value: 42 }], now);
    })()`);
    await cdp.reload(appUrl);
    await cdp.waitUntil(`document.body.innerText.includes("Reload Victim")`, 10000, "Reload Victim");

    // Delete tool via real UI, then immediately reload during the 8s Undo window (triggers pagehide)
    await cdp.eval(`document.querySelector('button[aria-label="Tool actions"]').click()`);
    await sleep(80);
    await cdp.eval(`[...document.querySelectorAll('[role="menuitem"]')].find(x => (x.textContent || '').includes("Delete tool")).click()`);
    await cdp.waitUntil(`document.querySelectorAll('.toast').length > 0`, 5000, "delete toast");
    await cdp.reload(appUrl);

    const out = await cdp.eval(`(async () => {
      const store = await import("/src/lib/tools/metricsStore.ts");
      const m = await import("/src/lib/tools/metrics.ts");
      const key = m.metricKey("b1", { path: "$.cpu" });
      return {
        remainingToolIds: JSON.parse(localStorage.getItem("rest-runner.tools") || "[]").map(t => t.id),
        orphanedPointsAfterReload: (await store.seriesFor("reload-victim", key)).length,
      };
    })()`);
    const passed = out.orphanedPointsAfterReload === 0;
    return { case: "delete-reload-orphan", passed, actual: out, required: { remainingToolIds: [], orphanedPointsAfterReload: 0 } };
  },

  async "delete-readd-wipe"({ cdp, appUrl }) {
    await cdp.eval(`(() => {
      localStorage.setItem("rest-runner.tools", "[]");
      localStorage.setItem("rest-runner.section", JSON.stringify("tools"));
      localStorage.setItem("rest-runner.tool-open", "null");
    })()`);
    await cdp.reload(appUrl);
    await cdp.waitUntil(`document.body.innerText.includes("Load the Subscriber 360 example")`, 10000, "Load example");

    // Load Subscriber 360 via real UI, seed a metric point, delete it, immediately re-add it, write a new point, then dismiss the old delete toast
    await cdp.eval(`[...document.querySelectorAll('button')].find(b => (b.textContent || '').includes("Load the Subscriber 360 example")).click()`);
    await cdp.waitUntil(`document.body.innerText.includes("Subscriber 360")`, 10000, "Subscriber 360");

    await cdp.eval(`(async () => {
      const store = await import("/src/lib/tools/metricsStore.ts");
      const m = await import("/src/lib/tools/metrics.ts");
      const key = m.metricKey("b-balance", { path: "$.balance" });
      await store.metricsSink.append([{ toolId: "sample-subscriber-360", metricKey: key, at: Date.now() - 2000, value: 40 }], Date.now());
    })()`);

    await cdp.eval(`document.querySelector('button[aria-label="Tool actions"]').click()`);
    await sleep(80);
    await cdp.eval(`[...document.querySelectorAll('[role="menuitem"]')].find(x => (x.textContent || '').includes("Delete tool")).click()`);
    await cdp.waitUntil(`document.body.innerText.includes("Load the Subscriber 360 example")`, 5000, "empty tools after delete");

    // Re-add the same tool ID during the 8s Undo window (same effect as re-importing a tool file with the same id)
    await cdp.eval(`[...document.querySelectorAll('button')].find(b => (b.textContent || '').includes("Load the Subscriber 360 example")).click()`);
    await cdp.waitUntil(`document.body.innerText.includes("Subscriber 360")`, 5000, "re-added Subscriber 360");

    await cdp.eval(`(async () => {
      const store = await import("/src/lib/tools/metricsStore.ts");
      const m = await import("/src/lib/tools/metrics.ts");
      const key = m.metricKey("b-balance", { path: "$.balance" });
      await store.metricsSink.append([{ toolId: "sample-subscriber-360", metricKey: key, at: Date.now(), value: 99 }], Date.now());
    })()`);

    // Old delete toast expires/dismisses
    await cdp.eval(`document.querySelector('button[aria-label="Dismiss"]').click()`);
    await sleep(300);

    const out = await cdp.eval(`(async () => {
      const store = await import("/src/lib/tools/metricsStore.ts");
      const m = await import("/src/lib/tools/metrics.ts");
      const key = m.metricKey("b-balance", { path: "$.balance" });
      return {
        liveToolIds: JSON.parse(localStorage.getItem("rest-runner.tools") || "[]").map(t => t.id),
        pointsRemainingForLiveTool: (await store.seriesFor("sample-subscriber-360", key)).length,
      };
    })()`);
    const passed = out.pointsRemainingForLiveTool > 0;
    return { case: "delete-readd-wipe", passed, actual: out, required: { liveToolIds: ["sample-subscriber-360"], pointsRemainingForLiveTool: ">= 1" } };
  },

  async "failed-refresh-ui"({ cdp, appUrl, apiUrl, setApiHandler }) {
    let callCount = 0;
    setApiHandler((_req, res) => {
      callCount++;
      const cors = { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json" };
      if (callCount === 1) {
        res.writeHead(200, cors);
        res.end(JSON.stringify({ cpu: 40 }));
      } else if (callCount === 2) {
        res.writeHead(200, cors);
        res.end(JSON.stringify({ cpu: 60 }));
      } else {
        res.writeHead(500, cors);
        res.end(JSON.stringify({ error: "server down" }));
      }
    });

    await cdp.eval(`(async () => {
      const { newBlock, newCall, newTool, saveTools } = await import("/src/lib/tools/tools.ts");
      const { requestNode } = await import("/src/lib/collections.ts");
      const req = { id: "req-cpu", name: "CPU", method: "GET", url: ${JSON.stringify(apiUrl + "/cpu")}, params: [], headers: [], bodyMode: "none", body: "", formBody: [], auth: { type: "none" } };
      localStorage.setItem("rest-runner.collections", JSON.stringify([{ id: "col-1", name: "Probe", items: [requestNode(req)] }]));
      const tool = {
        ...newTool("Refresh Fail"),
        id: "t-fail-ui",
        calls: [{ ...newCall("req-cpu", "CPU"), id: "c1" }],
        blocks: [newBlock("number", 0, { id: "b1", callId: "c1", title: "CPU", fields: [{ path: "$.cpu", label: "CPU", format: "number", track: true }] })],
        refresh: { everySeconds: 30 },
      };
      saveTools([tool]);
      localStorage.setItem("rest-runner.section", JSON.stringify("tools"));
      localStorage.setItem("rest-runner.tool-open", JSON.stringify("t-fail-ui"));
      localStorage.setItem("rest-runner.tools-mode", JSON.stringify("use"));
    })()`);
    await cdp.reload(appUrl);
    await cdp.waitUntil(`document.body.innerText.includes("Refresh Fail")`, 10000, "Refresh Fail");

    // Lookup 1 -> 40
    await cdp.eval(`[...document.querySelectorAll('button')].find(b => (b.textContent || '').trim() === "Look up").click()`);
    await cdp.waitUntil(`document.querySelector('.tool-number-value')?.textContent === "40"`, 10000, "value 40");
    await sleep(300);

    // Lookup 2 -> 60 (+20 (+50%))
    await cdp.eval(`[...document.querySelectorAll('button')].find(b => (b.textContent || '').trim() === "Look up").click()`);
    await cdp.waitUntil(`(document.querySelector('.tool-number-change')?.textContent || '').startsWith("+20 (+50%)")`, 10000, "+20 trend");
    const beforeFail = await cdp.eval(`({
      val: document.querySelector('.tool-number-value')?.textContent ?? null,
      trend: document.querySelector('.tool-number-change')?.textContent ?? null,
      sparkLabel: document.querySelector('.tool-spark')?.getAttribute('aria-label') ?? null,
      sparkPath: document.querySelector('.tool-spark path')?.getAttribute('d') ?? null,
    })`);

    // Wait for real 30s auto-refresh to hit HTTP 500
    await cdp.waitUntil(`(document.querySelector('.tool-refresh-note')?.textContent || '').includes("Showing the earlier values.")`, 40000, "failed auto-refresh note");
    await sleep(300);
    const afterFail = await cdp.eval(`(async () => {
      const store = await import("/src/lib/tools/metricsStore.ts");
      const m = await import("/src/lib/tools/metrics.ts");
      const pts = await store.seriesFor("t-fail-ui", m.metricKey("b1", { path: "$.cpu" }));
      return {
        refreshNote: document.querySelector('.tool-refresh-note')?.textContent ?? null,
        val: document.querySelector('.tool-number-value')?.textContent ?? null,
        trend: document.querySelector('.tool-number-change')?.textContent ?? null,
        sparkLabel: document.querySelector('.tool-spark')?.getAttribute('aria-label') ?? null,
        sparkPath: document.querySelector('.tool-spark path')?.getAttribute('d') ?? null,
        storedPointValues: pts.map(p => p.value),
      };
    })()`);

    const passed = afterFail.trend?.startsWith("+20 (+50%)") && afterFail.sparkLabel === "Last 2 readings";
    return {
      case: "failed-refresh-ui",
      passed,
      actual: { beforeFail, afterFail },
      required: { afterFail: { val: "60", trendStartsWith: "+20 (+50%)", sparkLabel: "Last 2 readings", sparkPath: "M2 18 L70 2", storedPointValues: [40, 60] } },
    };
  },

  async "connect-format-ui"({ cdp, appUrl, apiUrl, setApiHandler }) {
    setApiHandler((_req, res) => {
      res.writeHead(200, { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json" });
      res.end(JSON.stringify({ ts: 1700000000 }));
    });
    await cdp.eval(`(async () => {
      const { newBlock, newCall, newTool, saveTools } = await import("/src/lib/tools/tools.ts");
      const { requestNode } = await import("/src/lib/collections.ts");
      const req = { id: "req-ts", name: "TS", method: "GET", url: ${JSON.stringify(apiUrl + "/ts")}, params: [], headers: [], bodyMode: "none", body: "", formBody: [], auth: { type: "none" } };
      localStorage.setItem("rest-runner.collections", JSON.stringify([{ id: "col-1", name: "Probe", items: [requestNode(req)] }]));
      const tool = {
        ...newTool("Format Probe"),
        id: "t-fmt",
        calls: [{ ...newCall("req-ts", "TS"), id: "c1" }],
        blocks: [newBlock("number", 0, { id: "b1", callId: "c1", title: "Timestamp", fields: [{ path: "$.ts", label: "Timestamp", format: "number" }] })],
      };
      saveTools([tool]);
      localStorage.setItem("rest-runner.section", JSON.stringify("tools"));
      localStorage.setItem("rest-runner.tool-open", JSON.stringify("t-fmt"));
      localStorage.setItem("rest-runner.tools-mode", JSON.stringify("build"));
    })()`);
    await cdp.reload(appUrl);
    await cdp.waitUntil(`document.body.innerText.includes("Run with sample")`, 10000, "Build mode");

    await cdp.eval(`[...document.querySelectorAll('button')].find(b => (b.textContent || '').trim() === "Run with sample").click()`);
    await cdp.waitUntil(`document.body.innerText.includes("1,700,000,000")`, 10000, "sample value");

    // Tick Keep history + Alert in pencil popover, press Enter to apply, then Save
    await cdp.eval(`document.querySelector('.tool-edit-btn').click()`);
    await cdp.waitUntil(`document.body.innerText.includes("Keep history")`, 5000, "popover");
    await cdp.eval(`(() => {
      const checks = [...document.querySelectorAll('.block-edit-history input[type="checkbox"]')];
      checks[0].click();
    })()`);
    await sleep(100);
    await cdp.eval(`(() => {
      const checks = [...document.querySelectorAll('.block-edit-history input[type="checkbox"]')];
      checks[1].click();
      checks[1].focus();
      checks[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    })()`);
    await sleep(100);
    await cdp.eval(`[...document.querySelectorAll('button')].find(b => (b.textContent || '').trim() === "Save").click()`);
    await sleep(200);
    const afterStep1 = await cdp.eval(`JSON.parse(localStorage.getItem("rest-runner.tools") || "[]")[0]?.blocks?.[0]?.fields?.[0]`);
    if (afterStep1?.track !== true || afterStep1?.alert !== true) {
      throw new Error("Setup failed: expected track & alert after popover Save, got " + JSON.stringify(afterStep1));
    }

    // Open Connect -> Labels -> change Format to Date -> Done -> Save
    await cdp.eval(`document.querySelector('button[aria-label="Connect Timestamp"]').click()`);
    await cdp.waitUntil(`document.body.innerText.includes("Connect number block")`, 5000, "Connect dialog");
    await cdp.eval(`[...document.querySelectorAll('button')].find(b => (b.textContent || '').includes("Labels")).click()`);
    await sleep(100);
    await cdp.eval(`(() => {
      const sel = [...document.querySelectorAll('select')].find(s => (s.getAttribute('aria-label') || '').includes('$.ts'));
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, 'date');
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await sleep(100);
    await cdp.eval(`[...document.querySelectorAll('button')].find(b => (b.textContent || '').trim() === "Done").click()`);
    await sleep(100);
    await cdp.eval(`[...document.querySelectorAll('button')].find(b => (b.textContent || '').trim() === "Save").click()`);
    await sleep(250);

    const out = await cdp.eval(`(async () => {
      const { toToolsFile } = await import("/src/lib/tools/toolsFile.ts");
      const tools = JSON.parse(localStorage.getItem("rest-runner.tools") || "[]");
      const exported = JSON.parse(toToolsFile(tools, []));
      return {
        savedField: tools[0]?.blocks?.[0]?.fields?.[0],
        exportedVersion: exported.version,
      };
    })()`);
    const passed = out.savedField?.track === undefined && out.savedField?.alert === undefined && out.exportedVersion === 1;
    return {
      case: "connect-format-ui",
      passed,
      actual: out,
      required: { savedField: { path: "$.ts", label: "Timestamp", format: "date" }, exportedVersion: 1 },
    };
  },
};

const target = process.argv[2];
if (!target || (target !== "all" && !(target in CASES))) {
  console.error(`Usage: node repro/b4-chrome-repro.mjs <${Object.keys(CASES).join("|")}|all>`);
  process.exit(2);
}

const names = target === "all" ? Object.keys(CASES) : [target];
let anyFailed = false;
for (const name of names) {
  const result = await withApp(CASES[name]);
  console.log(JSON.stringify(result, null, 2));
  if (!result.passed) anyFailed = true;
}
process.exit(anyFailed ? 1 : 0);
