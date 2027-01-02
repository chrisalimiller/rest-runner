import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { currentMasker } from "../lib/secrets";
import { summarizeScripts, testsBadge, type ScriptRunLike } from "../lib/scriptSummary";
import type { Vars } from "../lib/template";

export type ScriptRun = ScriptRunLike;

/** Passed and total rr.test checks across both scripts. */
export function scriptTestCounts(run: ScriptRun | null | undefined): { passed: number; total: number; failed: boolean } {
  const { passed, total, failed } = summarizeScripts(run);
  return { passed, total, failed };
}

/** The Scripts tab's label. The test count is a separate badge: see ScriptsBadge. */
export function scriptsTabLabel(_run?: ScriptRun | null): string {
  return "Scripts";
}

/** "Tests 2/2" next to the tab label, red when something failed. Nothing when no script ran rr.test. */
export function ScriptsBadge({ run }: { run: ScriptRun | null | undefined }) {
  const label = testsBadge(run);
  if (!label) return null;
  const failed = summarizeScripts(run).failed;
  return (
    <Badge variant={failed ? "destructive" : "success"} className={`tab-badge ${failed ? "bad" : "ok"} px-1.5 py-0 text-[10px]`}>
      {label}
    </Badge>
  );
}

/**
 * What a request's pre/post scripts did: errors first, then the rr.test results, the variables set,
 * and the console output. Secret values are masked.
 */
export function ScriptResults({ run, vars }: { run: ScriptRun; vars?: Vars }) {
  const s = summarizeScripts(run);
  const mask = currentMasker();
  const shown = vars ?? s.vars;
  const names = Object.keys(shown);
  const ms = (phase: string) => (phase === "Pre-request" ? run.pre : run.post)?.durationMs;
  return (
    <div className="script-results space-y-4">
      {s.errors.map((e) => (
        <div key={e.phase} className={e.stopped ? "notice" : "error-box"}>
          <strong>{e.phase} script {e.stopped ? "stopped." : "error."}</strong>
          <pre>{e.error}</pre>
        </div>
      ))}

      <section className="script-section">
        <h4>
          Tests{" "}
          <span className="muted small font-normal">
            {s.total ? `${s.passed} of ${s.total} passed` : "none: use rr.test(name, fn) in a script"}
          </span>
        </h4>
        {s.tests.length > 0 && (
          <ul className="script-tests">
            {s.tests.map((t, i) => (
              <li key={`${t.phase}-${t.name}-${i}`} className="flex flex-wrap items-center gap-1.5">
                <Badge variant={t.passed ? "success" : "destructive"} className={`pill ${t.passed ? "ok" : "bad"}`}>
                  {t.passed ? "Pass" : "Fail"}
                </Badge>
                <span>{t.name}</span>
                <span className="muted small"> · {t.phase.toLowerCase()}</span>
                {t.error && <span className="muted"> · {t.error}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="script-section border-t border-[var(--border-hairline)] pt-3">
        <h4>{vars ? "Script variables afterwards" : "Variables set"}</h4>
        {names.length ? (
          <Table className="kv readonly">
            <TableBody>
              {names.map((n) => (
                <TableRow key={n}>
                  <TableCell className="w-[34%] font-mono text-xs text-muted-foreground">{n}</TableCell>
                  <TableCell className="font-mono text-xs text-foreground">{mask(shown[n])}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="muted small">None</p>
        )}
      </section>

      <section className="script-section border-t border-[var(--border-hairline)] pt-3">
        <h4>Console</h4>
        {s.logs.length ? (
          s.logs.map((l) => (
            <div key={l.phase} className="script-result">
              <span className="muted small">
                {l.phase} script{ms(l.phase) !== undefined ? ` (${ms(l.phase)} ms)` : ""}
              </span>
              <pre className="code-view script-log rounded-md border border-border bg-card">{mask(l.lines.join("\n"))}</pre>
            </div>
          ))
        ) : (
          <p className="muted small">No console output.</p>
        )}
      </section>
    </div>
  );
}
