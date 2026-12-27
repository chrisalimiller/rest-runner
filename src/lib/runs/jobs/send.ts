import { withoutColumns } from "../../batch";
import { environmentVars, type Environment } from "../../environments";
import { historyEntry } from "../../history";
import { sendRequest } from "../../http";
import { knownSecrets, sentCredentials, withhold } from "../../redactStorage";
import { prepareRequest } from "../../request";
import { sendWithScripts } from "../../requestScripts";
import { captureRunEnvironment, captureRunValues, type RunEnvironment } from "../../runEnvironment";
import { saveSend, type SendContext } from "../../sendStore";
import type { Vars } from "../../template";
import type { VarChange } from "../../testing/types";
import type { HistoryEntry, RequestDef, SendOutcome } from "../../types";
import { unsavedHider } from "../../unsavedValues";
import { runSaved, type RunJob } from "../registry";

export interface SendView {
  environment: RunEnvironment;
  saveError?: undefined;
}

export interface SendAnswer {
  outcome: SendOutcome;
  entry: HistoryEntry;
  context: SendContext;
  /** Script variables after the scripts ran, and what they changed. Missing for a send that was stopped before its answer. */
  vars?: Vars;
  changes?: VarChange[];
  /** What the placeholders were filled from: the environment and the variables after the pre-request script. */
  used: Vars;
}

export const sendItem = (tabId: string) => `send:${tabId}`;

interface SendHooks {
  /** Values of the row that is sent. They win over the environment, as the columns of a CSV do. */
  row?: Vars;
  /** Names in `row` whose values are never stored. */
  unsaved?: readonly string[];
  /** The script variables. Read when the send starts. */
  vars: () => Vars;
  /** The answer is in, whether or not the tab is still open. */
  onAnswer: (answer: SendAnswer) => void;
  /** It is in the history, or could not be saved there. */
  onSaved: (entry: HistoryEntry, ok: boolean) => void;
}

export function sendJob(tabId: string, source: RequestDef, env: Environment | null, { vars, row = {}, unsaved = [], onAnswer, onSaved }: SendHooks): RunJob<"send"> {
  const def = structuredClone(source);
  const environment = captureRunEnvironment(env);
  const view: SendView = { environment };
  return {
    kind: "send",
    item: sendItem(tabId),
    name: def.name || "Untitled request",
    view,
    brief: true,
    run: async ({ id, signal, scripts, end }) => {
      const start = withoutColumns(vars(), row);
      const envVars = environmentVars(env);
      const values = captureRunValues(env);
      const scripted = await sendWithScripts({ def, env: envVars, data: row, vars: start, iteration: 0, send: sendRequest, scripts, signal });
      const sent: SendOutcome = scripted?.outcome ?? {
        ok: false,
        request: prepareRequest(def, { ...envVars, ...start, ...row }),
        error: "Request cancelled",
        kind: "cancelled",
        durationMs: 0,
        sentAt: new Date().toISOString(),
      };
      const hide = unsavedHider(unsaved.map((name) => row[name])) ?? (<T,>(data: T) => data);
      const outcome = hide(sent);
      const entry = historyEntry(id, def, outcome, environment, hide({ pre: scripted?.preScript, post: scripted?.postScript }));
      if (Object.keys(row).length) {
        const { values: inputs, withheld } = withhold(row, knownSecrets(), [], (name) => unsaved.includes(name) && row[name] !== "");
        Object.assign(entry, { inputs, ...(withheld.length ? { withheld } : {}) } satisfies Partial<HistoryEntry>);
      }
      const context = { environment: values, credentials: sentCredentials([def, sent.request]) };
      const changes = scripted?.changes?.filter((c) => c.op !== "set" || hide(c.value) === c.value);
      onAnswer({ outcome, entry, context, vars: scripted?.vars && hide(scripted.vars), changes, used: { ...envVars, ...row, ...(scripted?.preScript?.vars ?? start) } });
      end(view);
      const ok = await saveSend(entry, context).then(() => true, () => false);
      onSaved(entry, ok);
      if (ok) runSaved("send");
    },
  };
}
