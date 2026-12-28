import { sinkFor } from "../sheet/results";
import { hasMatchingSheet } from "../sheet/sheetStore";
import { classifyPlaceholders } from "../batchContext";
import { locate } from "../collections";
import { environmentVars, type Environment } from "../environments";
import { readFlowItems } from "../flows/items";
import { validateFlow } from "../flows/validate";
import { libraryStore, type LibraryState } from "../library/libraryStore";
import { requestPlaceholders, unresolvedPlaceholders } from "../request";
import type { RunEntry } from "../run";
import { captureRunEnvironment } from "../runEnvironment";
import { requestTarget, type RequestTarget } from "../requestSummary";
import { scriptValues } from "../scriptValues";
import { SECRET_MASK, storedSecrets } from "../secrets";
import type { Vars } from "../template";
import { requestFinder, resolveSuite } from "../testing/caseRequest";
import { resolveToolEnvironment } from "../tools/environment";
import { metricsRecorder } from "../tools/metrics";
import { metricsSink, notifyMetrics } from "../tools/metricsStore";
import { flowPlaceholders, suitePlaceholders } from "../usedVariables";
import { csvJob } from "./jobs/csv";
import { flowJob } from "./jobs/flow";
import { lookupJob } from "./jobs/lookup";
import { sendJob } from "./jobs/send";
import { suiteJob } from "./jobs/suite";
import type { RunJob, RunKind } from "./registry";
import type { SavedRun } from "./runStore";

interface CsvRow {
  index: number;
  rowId?: number;
  row: Record<string, string>;
}

export interface RerunAction {
  label: string;
  askWhat: string;
  buildJob: () => RunJob<RunKind>;
}

export interface RerunPlan {
  label: string;
  askWhat: string;
  targetName: string;
  env: Environment | null;
  canRun: boolean;
  disabledReason?: string;
  note?: string;
  /** Where a single send goes, for the question about production. */
  target?: RequestTarget;
  buildJob?: () => RunJob<RunKind>;
  secondary?: RerunAction;
}

function containsMask(value: unknown): boolean {
  if (typeof value === "string") return value.includes(SECRET_MASK);
  if (Array.isArray(value)) return value.some(containsMask);
  if (value && typeof value === "object") return Object.values(value).some(containsMask);
  return false;
}

/** A mask in the live environment is a missing value, including for scripts that read it indirectly. */
function rerunEnvironment(env: Environment | null) {
  const envVars = environmentVars(env);
  const masked = new Set(Object.keys(envVars).filter((key) => containsMask(envVars[key])));
  for (const key of masked) delete envVars[key];
  const jobEnv = env && masked.size
    ? { ...env, vars: env.vars.filter((v) => !masked.has(v.key.trim())) }
    : env;
  return { envVars, masked, jobEnv };
}

/**
 * What a send in the Library would fill in now: the environment, and over it what scripts have set in this session.
 * A mask is no value here either, and it hides the environment's value as it would in the Library.
 */
function sendValues(envVars: Vars, maskedEnv: ReadonlySet<string>) {
  const set = Object.entries(scriptValues.get());
  const scripts = Object.fromEntries(set.filter(([, value]) => !containsMask(value)));
  const maskedScripts = set.filter(([, value]) => containsMask(value)).map(([name]) => name);
  const masked = new Set([...[...maskedEnv].filter((name) => !Object.hasOwn(scripts, name)), ...maskedScripts]);
  const values: Vars = { ...envVars, ...scripts };
  for (const name of maskedScripts) delete values[name];
  return { scripts, masked, values };
}
const withoutMasks = (vars: Vars): Vars => Object.fromEntries(Object.entries(vars).filter(([, value]) => !containsMask(value)));

function resolveRunEnvironment(
  saved: SavedRun,
  environments: readonly Environment[],
  activeEnvId: string | null,
): { ok: true; env: Environment | null } | { ok: false; reason: string } {
  const { environmentId, environmentName } = saved.run.summary.environment;
  if (environmentId === null) return { ok: true, env: null };
  if (environmentId === undefined) {
    return { ok: true, env: environments.find((e) => e.id === activeEnvId) ?? null };
  }
  const found = environments.find((e) => e.id === environmentId);
  if (!found) {
    return { ok: false, reason: `Environment "${environmentName || environmentId}" is missing.` };
  }
  return { ok: true, env: found };
}

const noValueReason = (names: string[]) =>
  `${names.map((name) => `{{${name}}}`).join(", ")} ${names.length === 1 ? "has" : "have"} no value in this environment.`;

function lostInputNames(inputs: Vars, withheld: readonly string[] = []): string[] {
  const masked = Object.entries(inputs).filter(([, value]) => containsMask(value)).map(([name]) => name);
  return [...new Set([...withheld, ...masked])];
}

const lostRowInputs = (names: string[]) =>
  names.length === 1
    ? `The value of ${names[0]} in your own row was not kept (it was a secret, or its column is not saved). Type it again in the sheet and send it there.`
    : `The values of ${names.join(", ")} in your own row were not kept (they were secrets, or their columns are not saved). Type them again in the sheet and send them there.`;

interface BlockedRow {
  rowNumber: number;
  columns: string[];
}

/** Says which rows are left out and for which columns. Without `inSheet` there is no sheet to send them from. */
function rowsNotSent(blocked: readonly BlockedRow[], inSheet: boolean): string {
  const [first] = blocked;
  if (blocked.length === 1) {
    const one = first.columns.length === 1;
    return `Row ${first.rowNumber} is not sent: the ${one ? "value" : "values"} of ${first.columns.join(", ")} ${one ? "was" : "were"} not kept (a secret, or a column that is not saved).${inSheet ? ` Send it from the sheet, where the ${one ? "value still is or can be typed" : "values still are or can be typed"}.` : ""}`;
  }
  const named = blocked.slice(0, 3).map((b) => `row ${b.rowNumber} (${b.columns.join(", ")})`).join(", ");
  const more = blocked.length > 3 ? ` and ${blocked.length - 3} more` : "";
  return `${blocked.length} rows are not sent, because values were not kept (secrets, or columns that are not saved): ${named}${more}.${inSheet ? " Send them from the sheet, where the values still are or can be typed." : ""}`;
}

function disabledPlan(label: string, askWhat: string, targetName: string, env: Environment | null, disabledReason: string): RerunPlan {
  return { label, askWhat, targetName, env, canRun: false, disabledReason };
}

/**
 * Plans how to re-run any saved run through `startRun(..., { ask: true })`.
 * Uses the live item when it still exists, or the saved copy only if everything it reaches still exists
 * and no secret was masked out. Never sends a masked or withheld value.
 */
export function planRerun(
  saved: SavedRun,
  library: LibraryState,
  environments: readonly Environment[],
  activeEnvId: string | null,
): RerunPlan {
  const findRequest = requestFinder(library.collections);
  const { head, items, run } = saved;
  const { summary } = run;

  if (head.kind === "lookup") {
    const record = head.run;
    const liveTool = library.tools.find((t) => t.id === record.toolId);
    const tool = liveTool ?? head.tool;
    const targetName = tool?.name || record.toolName || "Lookup";

    if (!tool) {
      return disabledPlan("Look up again", "Look up", targetName, null, `Tool "${targetName}" was deleted.`);
    }
    if (!liveTool && summary.definitionMasked) {
      return disabledPlan(
        "Look up again",
        "Look up",
        targetName,
        null,
        `Tool "${targetName}" was deleted and its saved copy had a secret masked out.`,
      );
    }
    const missingCall = tool.calls.find((c) => !c.write && !findRequest(c.requestId));
    if (missingCall) {
      return disabledPlan(
        "Look up again",
        "Look up",
        targetName,
        null,
        `Cannot look up: the request for "${missingCall.name}" is missing.`,
      );
    }

    const fallbackEnvId = summary.environment.environmentId === undefined ? activeEnvId : summary.environment.environmentId;
    const resolvedEnv = resolveToolEnvironment(tool, environments, fallbackEnvId);
    if (!resolvedEnv.usable) {
      return disabledPlan(
        "Look up again",
        "Look up",
        targetName,
        null,
        `Locked environment "${resolvedEnv.environmentId}" is missing.`,
      );
    }
    const env = resolvedEnv.environment;
    const { envVars, masked, jobEnv } = rerunEnvironment(env);

    const lost = lostInputNames(record.inputs, record.withheld);
    if (lost.length > 0) {
      return disabledPlan(
        "Look up again",
        "Look up",
        targetName,
        env,
        lost.length === 1
          ? `The value of ${lost[0]} in this lookup was not kept (it was a secret). Type it again in the tool and look up there.`
          : `The values of ${lost.join(", ")} in this lookup were not kept (they were secrets). Type them again in the tool and look up there.`,
      );
    }

    const missingEnv = new Set<string>();
    for (const call of masked.size ? tool.calls : []) {
      if (call.write) continue;
      const def = findRequest(call.requestId);
      for (const name of def ? requestPlaceholders(def) : []) {
        if (masked.has(name) && !call.mappings[name]) missingEnv.add(name);
      }
    }
    if (missingEnv.size) {
      return disabledPlan("Look up again", "Look up", targetName, env, noValueReason([...missingEnv]));
    }
    const note = !liveTool ? "Using saved copy (tool was deleted)." : undefined;
    return {
      label: "Look up again",
      askWhat: "Look up",
      targetName,
      env,
      canRun: true,
      note,
      buildJob: () => {
        const envDeps = {
          environment: jobEnv,
          envVars,
          ...captureRunEnvironment(env),
          environmentId: env?.id ?? null,
        };
        const recordMetrics = metricsRecorder(
          metricsSink,
          () => {},
          (id) => notifyMetrics(id),
          () => new Set(libraryStore.get().tools.map((t) => t.id)),
        );
        return lookupJob(
          tool,
          envDeps,
          {
            findRequest,
            record: recordMetrics,
          },
          record.inputs,
        );
      },
    };
  }

  const envResult = resolveRunEnvironment(saved, environments, activeEnvId);
  const env = envResult.ok ? envResult.env : null;
  const { envVars, masked, jobEnv } = rerunEnvironment(env);

  switch (head.kind) {
    case "send": {
      const reqId = summary.subject.kind === "send" ? summary.subject.requestId : null;
      const liveReq = reqId ? findRequest(reqId) : null;
      const def = liveReq ?? head.entry.def;
      const targetName = def.name || "Untitled request";
      if (!envResult.ok) return disabledPlan("Send again", "Send", targetName, null, envResult.reason);
      if (!liveReq && (summary.definitionMasked || containsMask(def))) {
        return disabledPlan(
          "Send again",
          "Send",
          targetName,
          env,
          "A secret was masked out of this request, so it cannot be sent again.",
        );
      }
      // Without a value the name itself would be sent. A pre-request script may still set it.
      const now = sendValues(envVars, masked);
      // What was typed in your own row won over the environment then, so its value never comes from there now.
      const { inputs = {}, withheld = [] } = head.entry;
      const lost = lostInputNames(inputs, withheld);
      if (lost.length) return disabledPlan("Send again", "Send", targetName, env, lostRowInputs(lost));
      const values: Vars = { ...now.values, ...inputs };
      const unset = unresolvedPlaceholders(def, values).filter((name) => (now.masked.has(name) && !Object.hasOwn(inputs, name)) || !def.preScript?.trim());
      if (unset.length) return disabledPlan("Send again", "Send", targetName, env, noValueReason(unset));
      const note = reqId && !liveReq ? "Using saved copy (request was deleted)." : undefined;
      return {
        label: "Send again",
        askWhat: "Send",
        targetName,
        env,
        canRun: true,
        note,
        target: requestTarget(def, values, storedSecrets()),
        buildJob: () => {
          const scripts = scriptValues.forSend();
          return sendJob(`rerun-${run.id}`, def, jobEnv, {
            vars: () => withoutMasks(scripts.vars()),
            row: inputs,
            onAnswer: ({ changes }) => scripts.keep(changes),
            onSaved: () => {},
          });
        },
      };
    }

    case "csv": {
      const csvRun = head.run;
      const reqId = csvRun.requestId ?? csvRun.request.id;
      const liveReq = findRequest(reqId);
      const def = liveReq ?? csvRun.request;
      const targetName = def.name || csvRun.requestName;
      const entries = [...(items as RunEntry[])].sort((a, b) => a.index - b.index);
      const failedEntries = entries.filter((e) => e.failed);
      const primaryEntries = failedEntries.length > 0 ? failedEntries : entries;

      const columns = csvRun.columns.length ? csvRun.columns : Object.keys(entries[0]?.vars ?? {});
      const inSheet = locate(library.collections, reqId)?.kind === "request";
      const now = sendValues(envVars, masked);
      const prepareRows = (subset: RunEntry[]) => {
        const usable: CsvRow[] = [];
        const blocked: BlockedRow[] = [];
        for (const e of subset) {
          // The row's own value won over the environment when it was sent, so one that was not kept never comes from there.
          const lost = new Set([
            ...columns.filter((name) => !Object.hasOwn(e.vars, name)),
            ...lostInputNames(e.vars, e.withheld),
          ]);
          if (lost.size > 0) blocked.push({ rowNumber: e.index + 1, columns: [...lost] });
          else usable.push({ index: e.index, rowId: e.rowId, row: { ...e.vars } });
        }
        return { usable, blocked };
      };

      const primaryPrepared = prepareRows(primaryEntries);
      const sendCount = primaryPrepared.usable.length;
      // A stopped run saved only the rows it sent, so "all" of them would not be all of the file.
      const total = Math.max(csvRun.totalRows, entries.length);
      const some = total > entries.length;
      const primaryLabel =
        failedEntries.length > 0
          ? `Run ${sendCount} failed ${sendCount === 1 ? "row" : "rows"}`
          : primaryPrepared.blocked.length > 0 || some
            ? `Run ${sendCount} of ${total} rows`
            : "Run again";
      const primaryAsk =
        failedEntries.length > 0
          ? `Run ${sendCount} failed ${sendCount === 1 ? "row" : "rows"}`
          : `Run ${sendCount} ${sendCount === 1 ? "request" : "requests"}`;

      if (!envResult.ok) return disabledPlan(primaryLabel, primaryAsk, targetName, null, envResult.reason);
      if (!liveReq && (summary.definitionMasked || containsMask(def))) {
        return disabledPlan(
          primaryLabel,
          primaryAsk,
          targetName,
          env,
          "This request was deleted and its saved copy had a secret masked out.",
        );
      }
      const unset = (def.preScript?.trim() ? requestPlaceholders(def).filter((name) => now.masked.has(name)) : unresolvedPlaceholders(def, now.values)).filter((name) => !columns.includes(name));
      if (unset.length) return disabledPlan(primaryLabel, primaryAsk, targetName, env, noValueReason(unset));
      if (primaryEntries.length === 0) {
        return disabledPlan(primaryLabel, primaryAsk, targetName, env, "This run has no saved rows to re-run.");
      }

      if (sendCount === 0) {
        const fallbackLabel =
          failedEntries.length > 0
            ? `Run ${failedEntries.length} failed ${failedEntries.length === 1 ? "row" : "rows"}`
            : "Run again";
        return disabledPlan(fallbackLabel, primaryAsk, targetName, env, rowsNotSent(primaryPrepared.blocked, inSheet));
      }

      const buildCsvJob = (subset: CsvRow[], isFailedRerun: boolean) => {
        const rows = subset.map((s) => s.row);
        const indices = subset.map((s) => s.index);
        const rowIds = subset.flatMap((s) => s.rowId ?? []);
        const headers = csvRun.columns.length ? csvRun.columns : Object.keys(rows[0] ?? {});
        const scripts = withoutMasks(scriptValues.get());
        const { missing } = classifyPlaceholders(def, headers, envVars, scripts);
        return csvJob(
          {
            def,
            options: csvRun.options,
            rules: (csvRun.capture?.columns ?? []).map(({ ruleId, sourceLabel: _shown, ...rule }) => ({ id: ruleId, ...rule })),
            file: {
              name: csvRun.csvName,
              id: csvRun.csvId ?? "",
              data: { headers, rows, delimiter: ",", warnings: [] },
            },
            rows,
            indices,
            // The rows of a sheet show what this run says as well, only while the same sheet instance is live.
            ...(rowIds.length === rows.length
              ? {
                  rowIds,
                  ...(csvRun.sheetId ? { sheetId: csvRun.sheetId } : {}),
                  ...(hasMatchingSheet(def.id, csvRun.sheetId) ? { sink: sinkFor(def.id, () => hasMatchingSheet(def.id, csvRun.sheetId)) } : {}),
                }
              : {}),
            ...(isFailedRerun ? { rerunOf: run.id } : {}),
            missing,
          },
          jobEnv,
          scripts,
        );
      };

      const notes: string[] = [];
      if (!liveReq) notes.push("Using saved copy (request was deleted).");
      let leftOut = primaryPrepared.blocked;

      let secondary: RerunAction | undefined;
      if (failedEntries.length > 0 && entries.length > failedEntries.length) {
        const allPrepared = prepareRows(entries);
        if (allPrepared.usable.length > 0) {
          leftOut = allPrepared.blocked;
          secondary = {
            label:
              allPrepared.blocked.length > 0 || some
                ? `Run ${allPrepared.usable.length} of ${total} rows`
                : `Run all ${allPrepared.usable.length} rows`,
            askWhat: `Run ${allPrepared.usable.length} ${allPrepared.usable.length === 1 ? "request" : "requests"}`,
            buildJob: () => buildCsvJob(allPrepared.usable, false),
          };
        }
      }
      if (leftOut.length > 0) notes.push(rowsNotSent(leftOut, inSheet));

      return {
        label: primaryLabel,
        askWhat: primaryAsk,
        targetName,
        env,
        canRun: true,
        note: notes.length ? notes.join(" ") : undefined,
        buildJob: () => buildCsvJob(primaryPrepared.usable, failedEntries.length > 0),
        secondary,
      };
    }

    case "suite": {
      const liveSaved = library.suites.find((s) => s.id === head.run.suiteId);
      const targetName = liveSaved?.name || head.run.suiteName;
      if (!envResult.ok) return disabledPlan("Run suite again", "Run suite", targetName, null, envResult.reason);
      if (!liveSaved && (summary.definitionMasked || containsMask(head.run.suite))) {
        return disabledPlan(
          "Run suite again",
          "Run suite",
          targetName,
          env,
          `Suite "${targetName}" was deleted and its saved copy had a secret masked out.`,
        );
      }
      for (const c of head.run.suite.cases) {
        if (!liveSaved && c.sourceRequestId && !findRequest(c.sourceRequestId)) {
          return disabledPlan(
            "Run suite again",
            "Run suite",
            targetName,
            env,
            `Suite "${targetName}" was deleted and the request for "${c.name}" is missing.`,
          );
        }
      }
      const suite = liveSaved ? resolveSuite(liveSaved, findRequest) : head.run.suite;
      const unset = masked.size ? suitePlaceholders(suite).filter((name) => masked.has(name)) : [];
      if (unset.length) return disabledPlan("Run suite again", "Run suite", targetName, env, noValueReason(unset));
      return {
        label: "Run suite again",
        askWhat: "Run suite",
        targetName,
        env,
        canRun: true,
        note: liveSaved ? undefined : "Using saved copy (suite was deleted).",
        buildJob: () => suiteJob(suite, jobEnv),
      };
    }

    case "flow": {
      const liveFlow = library.flows.find((f) => f.id === head.run.flowId);
      const flow = liveFlow ?? head.run.flow;
      const targetName = flow.name || head.run.flowName;
      if (!envResult.ok) return disabledPlan("Run flow again", "Run flow", targetName, null, envResult.reason);
      if (!liveFlow && (summary.definitionMasked || containsMask(flow))) {
        return disabledPlan(
          "Run flow again",
          "Run flow",
          targetName,
          env,
          `Flow "${targetName}" was deleted and its saved copy had a secret masked out.`,
        );
      }
      const flowItems = readFlowItems(library);
      const problems = validateFlow(flow, flowItems.suites, flowItems.findRequest, {
        environmentIds: environments.map((e) => e.id),
      });
      const firstError = problems.find((p) => p.level === "error");
      if (firstError) {
        return disabledPlan(
          "Run flow again",
          "Run flow",
          targetName,
          env,
          !liveFlow ? `Flow "${targetName}" was deleted and cannot run: ${firstError.message}` : firstError.message,
        );
      }
      const unset = masked.size ? flowPlaceholders(flow, flowItems).filter((name) => masked.has(name)) : [];
      if (unset.length) return disabledPlan("Run flow again", "Run flow", targetName, env, noValueReason(unset));
      return {
        label: "Run flow again",
        askWhat: "Run flow",
        targetName,
        env,
        canRun: true,
        note: !liveFlow ? "Using saved copy (flow was deleted)." : undefined,
        buildJob: () => flowJob(flow, jobEnv),
      };
    }
  }
}
