import { useMemo } from "react";
import { setActiveEnvironmentId, useActiveEnvironmentId } from "../../lib/activeEnvironment";
import { storeEnvironments } from "../../lib/environmentStore";
import { openEnvironments } from "../../lib/environmentsDialog";
import { readFlowItems } from "../../lib/flows/items";
import { flowViews } from "../../lib/flows/flowView";
import { useLibrary } from "../../lib/library/libraryStore";
import { isRequestTab, type OpenTab } from "../../lib/library/tabs";
import { requestPlaceholders } from "../../lib/request";
import { openSidePanel, useSidePanels } from "../../lib/sidePanels";
import { requestFinder, resolveSuite } from "../../lib/testing/caseRequest";
import { requestLookup } from "../../lib/testing/requestSources";
import { resolveToolEnvironment } from "../../lib/tools/environment";
import { forgetAnswers, patchTool } from "../../lib/tools/toolView";
import { environmentNames } from "../../lib/tools/view";
import { flowPlaceholders, suitePlaceholders } from "../../lib/usedVariables";
import type { EnvironmentsChange } from "../useEnvironments";
import { useItemState } from "../useItemState";
import type { Requests } from "../request/useRequests";
import { useVariablesCore } from "../variables/VariablesContext";
import { showOwnVariables, VariablesPanel } from "../variables/VariablesPanel";

const NO_SCRIPT_VARS = {};
/** Only requests set script variables. */
const noChange = () => () => {};
const SCOPES = { request: "This request", suite: "This suite", flow: "This flow", tool: "This tool" } as const;

const showInPanel = () => {
  showOwnVariables();
  openSidePanel("variables");
};

/** The one Variables panel of the Library. What it calls "This request", "This suite" and so on follows the open tab. */
export function TabVariables({ requests, tab }: { requests: Requests; tab: OpenTab }) {
  // Working out what a flow uses reads the whole library, so it waits until someone looks.
  return useSidePanels().variables ? <Panel requests={requests} tab={tab} /> : null;
}

function Panel({ requests, tab }: { requests: Requests; tab: OpenTab }) {
  const { environments, setEnvironments, scriptVars, changeScriptVar } = requests;
  const collections = useLibrary("collections");
  const suites = useLibrary("suites");
  const flows = useLibrary("flows");
  const tools = useLibrary("tools");
  const appEnvironmentId = useActiveEnvironmentId();
  const itemId = isRequestTab(tab) ? "" : tab.itemId;
  const { viewed } = useItemState(flowViews, itemId);
  const tool = !isRequestTab(tab) && tab.kind === "tool" ? tools.find((t) => t.id === itemId) : undefined;
  const on = tool && resolveToolEnvironment(tool, environments, appEnvironmentId);

  const used = useMemo(() => {
    if (isRequestTab(tab)) return requestPlaceholders(tab.def);
    if (tab.kind === "suite") {
      const suite = suites.find((s) => s.id === itemId);
      return suite ? suitePlaceholders(resolveSuite(suite, requestFinder(collections))) : [];
    }
    if (tab.kind === "flow") {
      const flow = viewed?.flow ?? flows.find((f) => f.id === itemId);
      return flow ? flowPlaceholders(flow, readFlowItems({ suites, collections })) : [];
    }
    return tool ? environmentNames(tool, requestLookup(collections)) : [];
  }, [isRequestTab(tab) ? tab.def : itemId, collections, suites, flows, tool, viewed]);

  const scripts = isRequestTab(tab);
  const edit = (change: EnvironmentsChange) => {
    if (scripts) return setEnvironments(change);
    storeEnvironments(change);
    // The resolved values are in each key already; this also lets go of answers fetched with the old ones.
    if (tool) forgetAnswers();
  };
  const activeEnvId = on ? (on.usable ? (on.environment?.id ?? null) : null) : appEnvironmentId;
  const switchTo = (id: string | null) => {
    if (tool && on?.locked) patchTool(tool.id, (t) => ({ ...t, settings: { ...t.settings, environment: { kind: "locked", environmentId: id } } }));
    else setActiveEnvironmentId(id);
  };
  const api = useVariablesCore({
    environments,
    activeEnvId,
    scriptVars: scripts ? scriptVars : NO_SCRIPT_VARS,
    setEnvironments: edit,
    setActiveEnvId: switchTo,
    changeScriptVar: scripts ? changeScriptVar : noChange,
    onShowInSidebar: showInPanel,
  });
  return (
    <VariablesPanel
      api={api}
      used={used}
      inputs={tool?.inputs.map((i) => i.name)}
      scope={SCOPES[isRequestTab(tab) ? "request" : tab.kind]}
      showScript={scripts}
      onEditEnvironments={openEnvironments}
      onSwitchEnvironment={switchTo}
    />
  );
}
