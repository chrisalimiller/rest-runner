import { redactReport } from "../secrets";
import { GRAPHQL_REPORT_CSS, graphqlErrorsHtml } from "../graphqlErrors";
import { certificateLabel } from "../certificates";
import { anyGraphql, callCellsFor, callColumnsFor, csvFile, reportBody, type CsvOptions } from "../reportCsv";
import { iterationText } from "./caseStatus";
import { describeAssertion } from "./assertions";
import { describeMode } from "./describe";
import { caseStats, iterationsLabel, requestMs, sourceLabel, testRunTimes, type TestRun } from "./testRun";
import type { Assertion, CaseResult, ScriptOutput, TestCase } from "./types";

/* ---------- failure groups ---------- */

export interface FailureGroup {
  caseId: string;
  caseName: string;
  /** The failing check, or "Not sent" / "No response" / "Failed" when the case failed without one. */
  checkName: string;
  /** Case-scoped filter used by the report explorer. */
  checkFilter: string;
  /** 0-based CSV rows (or iterations when the suite has no CSV) where it failed, ascending. */
  rows: number[];
  /** Failed results in the group. */
  count: number;
  /** The most extreme value seen: the largest number when they are all numbers, otherwise the first one. */
  worstActual: string;
}

function actualOf(message: string | undefined): string {
  return (message ?? "").replace(/^Got /, "").trim();
}

const checkSources = {
  "pre-script": "Pre-request script",
  "post-script": "Post-response script",
  status: "Status",
};

function failureEntries(r: CaseResult, assertions: readonly Assertion[] = []) {
  if (r.passed) return [];
  let assertionIndex = 0;
  // The runner records every enabled assertion in suite order between script checks.
  // The saved suite snapshot preserves that order even for reports without check IDs.
  const failing = r.checks.flatMap((check) => {
    const index = check.source === "assertion" ? assertionIndex++ : null;
    if (check.passed) return [];
    const assertion = index === null ? undefined : assertions[index];
    const filter = check.source === "assertion"
      ? `Assertion ${assertionIndex}`
      : `${checkSources[check.source]} · ${check.name}`;
    return [{ name: assertion ? describeAssertion(assertion) : check.name, filter, actual: actualOf(check.message) }];
  });
  if (failing.length) return failing;
  const name = !r.outcome ? "Not sent" : !r.outcome.ok ? "No response" : "Failed";
  return [{ name, filter: name, actual: r.outcome && !r.outcome.ok ? r.outcome.error : "" }];
}

/** The check filters that include this result in the report explorer. */
export function failureCheckNames(r: CaseResult): string[] {
  return failureEntries(r).map((entry) => entry.filter);
}

/** Resolve a case-scoped filter to the same label shown in the failure summary. */
export function failureCheckLabel(run: TestRun, caseId: string, filter: string) {
  const assertions = run.suite.cases.find((tc) => tc.id === caseId)?.assertions.filter((a) => a.enabled);
  for (const result of run.results) {
    if (result.caseId !== caseId) continue;
    const entry = failureEntries(result, assertions).find((entry) => entry.filter === filter);
    if (entry) return { caseName: result.caseName, checkName: entry.name };
  }
}

/** Failed results grouped by case and failing check, most frequent first, so 40 failures of one check read as one line. */
export function groupFailures(results: CaseResult[], cases: readonly TestCase[] = []): FailureGroup[] {
  const assertionsByCase = new Map(cases.map((tc) => [tc.id, tc.assertions.filter((a) => a.enabled)]));
  const groups = new Map<string, FailureGroup & { actuals: string[]; first: number }>();
  results.forEach((r, order) => {
    for (const e of failureEntries(r, assertionsByCase.get(r.caseId))) {
      const key = JSON.stringify([r.caseId, e.filter]);
      let g = groups.get(key);
      if (!g) {
        g = { caseId: r.caseId, caseName: r.caseName, checkName: e.name, checkFilter: e.filter, rows: [], count: 0, worstActual: "", actuals: [], first: order };
        groups.set(key, g);
      }
      g.count += 1;
      const row = r.rowIndex ?? r.iteration;
      if (!r.phase && !g.rows.includes(row)) g.rows.push(row);
      if (e.actual) g.actuals.push(e.actual);
    }
  });
  return [...groups.values()]
    .map(({ actuals, first, ...g }) => {
      const nums = actuals.map((a) => (/^-?\d+(\.\d+)?$/.test(a) ? Number(a) : NaN));
      const worst = actuals.length && nums.every((n) => !Number.isNaN(n)) ? String(Math.max(...nums)) : (actuals[0] ?? "");
      const unit = /^Response time/i.test(g.checkName) && /^\d+(\.\d+)?$/.test(worst) ? " ms" : "";
      return { order: first, group: { ...g, rows: [...g.rows].sort((a, b) => a - b), worstActual: worst + unit } };
    })
    .sort((a, b) => b.group.count - a.group.count || a.order - b.order)
    .map((x) => x.group);
}

/* ---------- shared ---------- */

function statusText(r: CaseResult): string {
  if (!r.outcome) return "Not sent";
  return r.outcome.ok ? String(r.outcome.response.status) : "Error";
}

export function scriptLog(r: CaseResult): string {
  const part = (label: string, s?: ScriptOutput) => {
    if (!s) return [];
    const message = s.stopped ? s.error ?? "Stopped before it finished" : s.error && `ERROR ${s.error}`;
    return [...s.logs.map((l) => `[${label}] ${l}`), ...(message ? [`[${label}] ${message}`] : [])];
  };
  return [...part("pre", r.preScript), ...part("post", r.postScript)].join("\n");
}

function iterationLabel(r: CaseResult): string {
  if (r.phase) return iterationText(r);
  return r.rowIndex === null ? `${r.iteration + 1}` : `${r.iteration + 1} (row ${r.rowIndex + 1}${r.repeatIndex ? `, repeat ${r.repeatIndex + 1}` : ""})`;
}

/* ---------- CSV ---------- */

/** One line per case per iteration, with every check, the full request and response, script output and notes. */
export function toTestCsvReport(run: TestRun, options?: CsvOptions): string {
  run = redactReport(run, options?.secrets ?? []);
  const gql = anyGraphql(run.results.map((r) => r.outcome));
  const head = [
    "iteration",
    "csv_row",
    "repeat",
    "case_number",
    "case",
    "result",
    "checks_passed",
    "checks_total",
    "failed_checks",
    "all_checks",
    "started_at",
    ...callColumnsFor(gql),
    "script_output",
    "notes",
    ...run.columns.map((c) => `var:${c}`),
  ];
  const rows: (string | number)[][] = [head];
  for (const r of run.results) {
    const failed = r.checks.filter((c) => !c.passed);
    rows.push([
      iterationText(r),
      r.rowIndex === null ? "" : r.rowIndex + 1,
      r.repeatIndex + 1,
      r.caseIndex + 1,
      r.caseName,
      r.passed ? "PASS" : "FAIL",
      r.checks.length - failed.length,
      r.checks.length,
      failed.map((c) => `${c.name}${c.message ? `: ${c.message}` : ""}`).join("\n"),
      r.checks.map((c) => `${c.passed ? "PASS" : "FAIL"} ${c.name}`).join("\n"),
      r.startedAt,
      ...callCellsFor(r.outcome, options ?? {}, gql),
      scriptLog(r),
      r.notes.join("\n"),
      ...run.columns.map((c) => r.vars[c] ?? ""),
    ]);
  }
  return csvFile(rows, options);
}

/* ---------- HTML ---------- */

function esc(value: string | number): string {
  return String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function pretty(body: string): string {
  const t = body.trim();
  if (t.startsWith("{") || t.startsWith("[")) {
    try {
      return JSON.stringify(JSON.parse(t), null, 2);
    } catch {
      // not JSON
    }
  }
  return body;
}

function statusClass(r: CaseResult): string {
  if (!r.outcome || !r.outcome.ok) return "bad";
  const s = r.outcome.response.status;
  return s < 300 ? "ok" : s < 400 ? "redir" : "bad";
}

function kvTable(rows: [string, string][]): string {
  if (!rows.length) return `<p class="muted">None</p>`;
  return `<table class="kv">${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join("")}</table>`;
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)} m ${Math.round(s % 60)} s`;
}

function scriptHtml(title: string, s?: ScriptOutput): string {
  if (!s) return "";
  const notice = s.stopped
    ? `<p class="muted">${esc(s.error ?? "Stopped before it finished")}</p>`
    : s.error ? `<p class="status bad">Error: ${esc(s.error)}</p>` : "";
  return `<h4>${esc(title)} <span class="muted">(${s.durationMs} ms)</span></h4>${notice}${
    s.logs.length ? `<pre>${esc(s.logs.join("\n"))}</pre>` : `<p class="muted">No console output.</p>`
  }`;
}

/** The inside of one call's expandable block: checks, notes, variables, request, response and script output. Shared with the flow report. */
export function caseBodyHtml(r: CaseResult): string {
  const o = r.outcome;
  const res = o?.ok ? o.response : null;
  return `<h4>Checks</h4>
${
  r.checks.length
    ? `<ul class="checks">${r.checks.map((c) => `<li class="${c.passed ? "ok" : "bad"}"><b>${c.passed ? "✓" : "✕"}</b> ${esc(c.name)} <span class="muted">${esc(c.source)}</span>${c.message ? ` <span class="msg">${esc(c.message)}</span>` : ""}</li>`).join("")}</ul>`
    : `<p class="muted">No checks ran.</p>`
}
${r.notes.length ? `<h4>Notes</h4><ul class="notes">${r.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
<p class="muted">Iteration ${esc(iterationLabel(r))} · started ${esc(formatTime(r.startedAt))} · case took ${r.durationMs} ms with scripts</p>
<h4>Variables</h4>${kvTable(Object.entries(r.vars))}
${
  o
    ? `<h4>Request</h4>
<p class="mono">${esc(o.request.method)} ${esc(o.request.url)}</p>
${o.ok && o.finalUrl ? `<p class="muted">Redirected to <span class="mono">${esc(o.finalUrl)}</span></p>` : ""}
${o.certificate ? `<p class="muted">Certificate: ${esc(certificateLabel(o.certificate))}</p>` : ""}
${kvTable(o.request.headers)}
${o.request.body ? `<pre>${esc(pretty(reportBody(o.request.body, o.request.headers)))}</pre>` : ""}
<h4>Response</h4>
${
  res
    ? `<p><span class="status ${statusClass(r)}">${res.status} ${esc(res.statusText)}</span> · ${res.durationMs} ms · ${res.sizeBytes.toLocaleString()} bytes</p>
${kvTable(res.headers)}
${graphqlErrorsHtml(o.request, res.body, esc)}<pre>${res.body ? esc(pretty(reportBody(res.body, res.headers, res.sizeBytes))) : '<span class="muted">(empty body)</span>'}</pre>`
    : `<p class="status bad">No response: ${esc(o.ok ? "" : o.error)}</p>`
}`
    : `<p class="status bad">The request was not sent.</p>`
}
${scriptHtml("Pre-request script", r.preScript)}
${scriptHtml("Post-response script", r.postScript)}`;
}

/** A single self-contained HTML file: summary, per-case table, run log, and every case result with its checks, request and response. */
export function toTestHtmlReport(run: TestRun, options?: { secrets?: readonly string[] }): string {
  run = redactReport(run, options?.secrets ?? []);
  const t = testRunTimes(run);
  const perCase = caseStats(run);
  const title = `${run.suiteName} · ${formatTime(run.startedAt)}`;
  const total = run.checksPassed + run.checksFailed;

  const results = run.results
    .map((r) => {
      const o = r.outcome;
      const passedChecks = r.checks.filter((c) => c.passed).length;
      const search = `${r.caseName} ${statusText(r)} ${o?.request.url ?? ""} ${Object.values(r.vars).join(" ")} ${r.checks.map((c) => c.name).join(" ")}`.toLowerCase();
      return `<details class="call ${r.passed ? "passed" : "failed"}" data-search="${esc(search)}" data-case="${esc(r.caseId)}">
<summary><span class="row">${r.phase ? esc(iterationText(r)) : `#${r.iteration + 1}`}</span><span class="mark ${r.passed ? "ok" : "bad"}">${r.passed ? "✓" : "✕"}</span><span class="case">${esc(r.caseName)}</span><span class="status ${statusClass(r)}">${esc(statusText(r))}</span><span class="checks ${passedChecks === r.checks.length ? "" : "bad"}">${passedChecks}/${r.checks.length} checks</span><span class="ms">${requestMs(r)} ms</span>${r.notes.length ? `<span class="note-flag" title="Has notes">●</span>` : ""}</summary>
<div class="call-body">
${caseBodyHtml(r)}
</div>
</details>`;
    })
    .join("\n");

  const caseRows = perCase
    .map(
      (c) =>
        `<tr data-case="${esc(c.caseId)}"><td>${c.caseIndex + 1}</td><td>${esc(c.caseName)}</td><td class="status ok">${c.passed}</td><td class="status ${c.failed ? "bad" : ""}">${c.failed}</td><td>${c.avgMs} ms</td><td>${c.maxMs} ms</td></tr>`,
    )
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
:root { --bg:#fff; --soft:#f6f7f9; --border:#e1e4e8; --text:#1f2328; --muted:#6b7280; --ok:#16a34a; --bad:#dc2626; --redir:#2563eb; --accent:#ff6c37; color-scheme: light dark; }
@media (prefers-color-scheme: dark) { :root { --bg:#0d1117; --soft:#161b22; --border:#30363d; --text:#e6edf3; --muted:#7d8590; --ok:#3fb950; --bad:#f85149; --redir:#58a6ff; --accent:#d29922; } }
* { box-sizing: border-box; }
body { margin: 0; padding: 24px; background: var(--bg); color: var(--text); font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { max-width: 1100px; margin: 0 auto; }
h1 { font-size: 22px; margin: 0 0 4px; } h2 { font-size: 16px; margin: 28px 0 8px; } h4 { margin: 14px 0 6px; font-size: 13px; color: var(--muted); text-transform: uppercase; letter-spacing: .03em; }
.muted { color: var(--muted); } .mono, pre, .kv td { font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; }
.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; margin-top: 16px; }
.card { background: var(--soft); border-radius: 6px; padding: 10px 12px; } .card b { display: block; font-size: 20px; } .card span { color: var(--muted); font-size: 12px; }
table { border-collapse: collapse; } .info td, .info th { text-align: left; padding: 3px 14px 3px 0; vertical-align: top; } .info th { color: var(--muted); font-weight: 500; }
.cases { width: 100%; } .cases th, .cases td { text-align: left; padding: 5px 10px; border-bottom: 1px solid var(--border); } .cases th { color: var(--muted); font-weight: 500; } .cases tbody tr { cursor: pointer; } .cases tbody tr:hover, .cases tr.active { background: var(--soft); }
.kv { width: 100%; } .kv th, .kv td { text-align: left; padding: 3px 8px; border-bottom: 1px solid var(--border); vertical-align: top; word-break: break-all; } .kv th { width: 28%; font-weight: 600; }
.log { list-style: none; padding: 0; margin: 0; } .log li { padding: 2px 0; } .log time { color: var(--muted); margin-right: 8px; font-size: 12px; }
${GRAPHQL_REPORT_CSS}
.status { font-weight: 600; } .status.ok, .ok { color: var(--ok); } .status.bad, .bad { color: var(--bad); } .status.redir { color: var(--redir); }
.toolbar { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; margin-bottom: 8px; position: sticky; top: 0; background: var(--bg); padding: 8px 0; }
.toolbar input[type=search] { flex: 1; min-width: 200px; padding: 6px 8px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg); color: var(--text); }
details.call { border: 1px solid var(--border); border-radius: 6px; margin-bottom: 6px; } details.call.failed { border-left: 3px solid var(--bad); }
summary { display: flex; gap: 12px; align-items: center; padding: 7px 10px; cursor: pointer; list-style: none; } summary::-webkit-details-marker { display: none; }
summary .row { width: 44px; color: var(--muted); } summary .mark { width: 14px; font-weight: 700; } summary .case { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } summary .status { width: 60px; } summary .checks { width: 90px; color: var(--muted); } summary .checks.bad { color: var(--bad); } summary .ms { width: 70px; color: var(--muted); }
.note-flag { color: var(--accent); }
.call-body { padding: 0 12px 12px; border-top: 1px solid var(--border); }
.checks { list-style: none; padding: 0; margin: 0; } .checks li { padding: 2px 0; } .checks li.ok b { color: var(--ok); } .checks li.bad b { color: var(--bad); } .checks li { color: var(--text); } .checks .msg { color: var(--muted); font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 12px; }
pre { background: var(--soft); padding: 10px; border-radius: 4px; white-space: pre-wrap; word-break: break-word; max-height: 480px; overflow: auto; }
.notes { margin: 0; padding-left: 18px; }
.bar { display: flex; height: 8px; border-radius: 4px; overflow: hidden; background: var(--soft); margin-top: 14px; } .bar .p { background: var(--ok); } .bar .f { background: var(--bad); }
@media print { .toolbar { display: none; } details.call { break-inside: avoid; } }
</style>
</head>
<body>
<main>
<h1>${esc(run.suiteName)}</h1>
<p class="muted">REST Runner test report · ${esc(formatTime(run.startedAt))}</p>
${run.suite.description ? `<p>${esc(run.suite.description)}</p>` : ""}

<div class="cards">
  <div class="card"><b>${run.completed} / ${run.plannedCases}</b><span>case runs done</span></div>
  <div class="card"><b class="status ok">${run.passed}</b><span>case runs passed</span></div>
  <div class="card"><b class="status ${run.failed ? "bad" : ""}">${run.failed}</b><span>case runs failed</span></div>
  <div class="card"><b>${run.checksPassed} / ${total}</b><span>checks passed</span></div>
  <div class="card"><b>${formatDuration(t.wallMs)}</b><span>total time</span></div>
  <div class="card"><b>${t.avgMs} ms</b><span>average response</span></div>
  <div class="card"><b>${t.p95Ms} ms</b><span>95th percentile</span></div>
</div>
<div class="bar"><div class="p" style="width:${run.plannedCases ? (run.passed / run.plannedCases) * 100 : 0}%"></div><div class="f" style="width:${run.plannedCases ? (run.failed / run.plannedCases) * 100 : 0}%"></div></div>

<h2>Run details</h2>
<table class="info">
<tr><th>Suite</th><td>${esc(run.suiteName)} (${run.suite.cases.filter((c) => c.enabled).length} enabled cases)</td></tr>
<tr><th>Iterations</th><td>${iterationsLabel(run)}</td></tr>
<tr><th>Data file</th><td>${run.csvName ? `${esc(run.csvName)} (columns: ${esc(run.columns.join(", "))})` : '<span class="muted">None</span>'}</td></tr>
<tr><th>Environment</th><td>${run.environmentName ? esc(run.environmentName) : '<span class="muted">None</span>'}</td></tr>
${run.source ? `<tr><th>Started by</th><td>${esc(sourceLabel(run.source) ?? "")}${run.source.triggerLabel ? esc(` (${run.source.triggerLabel})`) : ""}</td></tr>` : ""}
<tr><th>Run order</th><td>${esc(describeMode(run.options))}</td></tr>
<tr><th>Started</th><td>${esc(formatTime(run.startedAt))}</td></tr>
<tr><th>Finished</th><td>${esc(formatTime(run.finishedAt))}</td></tr>
</table>

<h2>By test case</h2>
<p class="muted">Click a case to show only its results below.</p>
<table class="cases">
<thead><tr><th>#</th><th>Case</th><th>Passed</th><th>Failed</th><th>Avg</th><th>Max</th></tr></thead>
<tbody>${caseRows}</tbody>
</table>

<h2>Run log</h2>
<ul class="log">${run.log.map((l) => `<li><time>${esc(formatTime(l.at))}</time>${esc(l.message)}</li>`).join("")}</ul>

<h2>Results</h2>
<div class="toolbar">
  <label><input type="radio" name="f" value="all" checked> All (${run.completed})</label>
  <label><input type="radio" name="f" value="failed"> Failed (${run.failed})</label>
  <label><input type="radio" name="f" value="passed"> Passed (${run.passed})</label>
  <input type="search" placeholder="Search case, status, URL, value or check">
  <button type="button" id="expand">Expand all</button>
</div>
<div id="calls">
${results}
</div>
</main>
<script>
(function () {
  var calls = Array.prototype.slice.call(document.querySelectorAll("details.call"));
  var rows = Array.prototype.slice.call(document.querySelectorAll(".cases tbody tr"));
  var search = document.querySelector("input[type=search]");
  var onlyCase = null;
  function apply() {
    var f = document.querySelector("input[name=f]:checked").value;
    var q = search.value.trim().toLowerCase();
    calls.forEach(function (c) {
      var okFilter = f === "all" || c.classList.contains(f);
      var okSearch = !q || c.getAttribute("data-search").indexOf(q) !== -1;
      var okCase = !onlyCase || c.getAttribute("data-case") === onlyCase;
      c.style.display = okFilter && okSearch && okCase ? "" : "none";
    });
  }
  rows.forEach(function (r) {
    r.addEventListener("click", function () {
      var id = r.getAttribute("data-case");
      onlyCase = onlyCase === id ? null : id;
      rows.forEach(function (x) { x.classList.toggle("active", x.getAttribute("data-case") === onlyCase); });
      apply();
    });
  });
  document.querySelectorAll("input[name=f]").forEach(function (r) { r.addEventListener("change", apply); });
  search.addEventListener("input", apply);
  var open = false;
  document.getElementById("expand").addEventListener("click", function () {
    open = !open;
    calls.forEach(function (c) { if (c.style.display !== "none") c.open = open; });
    this.textContent = open ? "Collapse all" : "Expand all";
  });
})();
</script>
</body>
</html>
`;
}

/** A safe file name like "Smoke tests 2026-10-22 14-05.html". */
export function testReportFileName(run: TestRun, ext: "html" | "csv"): string {
  const d = new Date(run.startedAt);
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}-${pad(d.getMinutes())}`;
  const name = run.suiteName.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim() || "test run";
  return `${name} ${stamp}.${ext}`;
}
