import { sendRequest } from "../../http";
import { captureRunValues } from "../../runEnvironment";
import { setSectionStatus } from "../../sectionStatus";
import type { EnvironmentDeps } from "../../tools/environment";
import { resolveInputs } from "../../tools/inputs";
import { lookupListings, saveLookup, trimLookup } from "../../tools/lookupStore";
import { toolSessions, type LookupDeps } from "../../tools/session";
import type { LookupRecord, Tool } from "../../tools/types";
import { callView } from "../../tools/view";
import { itemKey, lookupRecord, type RunCounts } from "../record";
import { runSaved, type RunJob } from "../registry";
import { RunWriter } from "../runStore";

/** The page watches the tool's session, so there is nothing more to show. */
export interface LookupView {
  toolId: string;
  saveError?: undefined;
}

export const lookupItem = (toolId: string) => `tool:${toolId}`;

const failed = ({ results }: LookupRecord) =>
  results.filter((result) => ["http-error", "network-error"].includes(callView({ result, sending: false, lookingUp: false }).kind)).length;

/** A lookup of `tool` with `explicitInputs` (or what is typed in its session inputs), on `env`. */
export function lookupJob(
  tool: Tool,
  { environment: env, ...environment }: EnvironmentDeps,
  deps: Pick<LookupDeps, "findRequest" | "record" | "share">,
  explicitInputs?: Record<string, string>,
): RunJob<"lookup"> {
  const session = toolSessions.get(tool.id);
  const inputs = explicitInputs ? { ...explicitInputs } : { ...session.getState().inputs };
  const view: LookupView = { toolId: tool.id };
  return {
    kind: "lookup",
    item: lookupItem(tool.id),
    name: tool.name,
    view,
    brief: true,
    run: async ({ id, startedAt, signal, scripts, end }) => {
      signal.addEventListener("abort", () => session.stop());
      const values = captureRunValues(env);
      const head: LookupRecord = { id, toolId: tool.id, toolName: tool.name, environmentId: environment.environmentId, environmentName: environment.environmentName, startedAt: startedAt.toISOString(), inputs: resolveInputs(tool, inputs), results: [], stopped: false };
      const counts: RunCounts = { unit: "calls", passed: 0, failed: 0, planned: tool.calls.filter((c) => !c.write).length };
      const done = new Set<string>();
      let writer: RunWriter | null = null;
      await session.lookup(
        tool,
        {
          ...deps,
          ...environment,
          id,
          send: sendRequest,
          scripts,
          // Only now is it known that the lookup can start.
          onCallStart: () => {
            if (tool.settings.keepHistory) writer ??= new RunWriter(lookupRecord(head).head, { ...counts }, { listings: lookupListings, environment: values });
          },
          onCall: (result) => {
            const one = trimLookup({ ...head, results: [result] });
            if (!done.has(result.callId)) {
              done.add(result.callId);
              if (failed(one)) counts.failed++;
              else counts.passed++;
            }
            writer?.add({ key: itemKey.call(result.callId), item: one.results[0] }, { ...counts });
          },
          save: async (record, keepHistory) => {
            // The answers are in, so the tool is free again while they are being saved.
            end(view);
            const problems = failed(record);
            setSectionStatus("tools", { failed: problems, unseen: problems > 0 });
            // The whole lookup takes the place of its parts: only now is it known which bodies are too much.
            await writer?.discard();
            if (await saveLookup(record, keepHistory, values)) runSaved("lookup");
          },
        },
        inputs,
      );
      end(view);
    },
  };
}
