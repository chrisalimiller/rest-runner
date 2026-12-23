import { cleanCollections } from "./collections";
import { loadEnvironments, saveEnvironments } from "./environments";
import { FLOWS_KEY, holdSchedulePin, loadFlows, pinFollowingSchedules, saveFlows } from "./flows/flows";
import { isString, load, save } from "./storage";
import { loadTools, saveTools } from "./tools/tools";
import { cleanSuites } from "./testing/suites";
import type { Workspace } from "./workspace";

const COLLECTIONS_KEY = "rest-runner.collections";
const SUITES_KEY = "rest-runner.test-suites";
export const ONBOARDED_KEY = "rest-runner.onboarded";

/** Everything the workspace file holds, as saved on this computer. */
export function readWorkspace(): Workspace {
  return {
    collections: cleanCollections(load(COLLECTIONS_KEY, [])),
    environments: loadEnvironments(),
    suites: cleanSuites(load(SUITES_KEY, [])),
    flows: loadFlows(),
    tools: loadTools(),
  };
}

/** Saves every part. Returns false when storage refused one of them. */
export function writeWorkspace(ws: Workspace): boolean {
  const results = [save(COLLECTIONS_KEY, ws.collections), saveEnvironments(ws.environments), save(SUITES_KEY, ws.suites), saveFlows(ws.flows), saveTools(ws.tools)];
  return results.every(Boolean);
}

/** True for a fresh install: nothing saved yet and the first-run screen has not been dealt with. */
export function isFirstRun(ws: Workspace = readWorkspace(), onboarded: boolean = load<boolean>(ONBOARDED_KEY, false)): boolean {
  return !onboarded && ws.collections.length === 0 && ws.suites.length === 0 && ws.flows.length === 0 && ws.tools.length === 0;
}

export function markOnboarded(): void {
  save(ONBOARDED_KEY, true);
}

/** The old Flows key can be absent when the selection was "None", so use a separate upgrade marker. */
const SCHEDULES_PINNED_KEY = "rest-runner.schedule-environments-saved";
/** Testing and Flows each had a selection of their own before the app had one. */
const OLD_TEST_ENV_KEY = "rest-runner.test-environment";
const OLD_FLOW_ENV_KEY = "rest-runner.flow-environment";

/** Preserve the old Flows selection on unattended schedules. */
export function upgradeEnvironmentStorage(): void {
  holdSchedulePin(undefined);
  if (!load<boolean>(SCHEDULES_PINNED_KEY, false)) {
    const old = load<string | null>(OLD_FLOW_ENV_KEY, null, isString);
    const environmentId = loadEnvironments().some((e) => e.id === old) ? old : null;
    const finish = () => {
      if (!load<boolean>(SCHEDULES_PINNED_KEY, false)) {
        const flows = loadFlows(false);
        const pinned = pinFollowingSchedules(flows, environmentId);
        // Commit the legacy pins before saving edits, which may explicitly opt out.
        if ((pinned !== flows && !save(FLOWS_KEY, pinned)) || !save(SCHEDULES_PINNED_KEY, true)) return false;
      }
      clearLegacyEnvironmentKeys();
      return true;
    };
    if (!finish()) holdSchedulePin({ environmentId, finish });
    return;
  }
  clearLegacyEnvironmentKeys();
}

function clearLegacyEnvironmentKeys(): void {
  try {
    localStorage.removeItem(OLD_FLOW_ENV_KEY);
    localStorage.removeItem(OLD_TEST_ENV_KEY);
  } catch {
    // Storage unavailable: nothing reads these keys again.
  }
}
