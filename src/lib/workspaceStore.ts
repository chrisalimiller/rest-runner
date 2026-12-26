import { loadEnvironments, saveEnvironments, type Environment } from "./environments";
import { FLOWS_KEY, holdSchedulePin, loadFlows, pinFollowingSchedules } from "./flows/flows";
import { libraryStore, maskAnswers } from "./library/libraryStore";
import { deleteEnv, isHydrated } from "./secretStore";
import { isString, load, save } from "./storage";
import type { Workspace } from "./workspace";

export const ONBOARDED_KEY = "rest-runner.onboarded";

export function readWorkspace(): Workspace {
  return { ...libraryStore.get(), environments: loadEnvironments() };
}

/** Writes environments that differ from `now`. When storage refuses them, the secrets go back too. */
export function replaceEnvironments(next: Environment[], now: Environment[]): boolean {
  if (JSON.stringify(next) === JSON.stringify(now) || saveEnvironments(next)) return true;
  // The keychain takes secrets even when local storage refuses the rest.
  saveEnvironments(now);
  for (const { id } of next) if (!now.some((e) => e.id === id)) deleteEnv(id);
  return false;
}

/** A secret the keychain has not given yet cannot be put back once it is replaced or removed, so an import may not do that. */
function requireReadSecrets(now: Environment[], next: Environment[]): void {
  if (isHydrated()) return;
  for (const env of now) {
    const after = next.find((e) => e.id === env.id);
    const lost = env.vars.find((v) => {
      const kept = after?.vars.find((x) => x.id === v.id);
      return v.secret && v.value === "" && !(kept?.secret && kept.value === "");
    });
    if (lost) throw new Error(`the keychain has not been read, and "${lost.key}" in the environment "${env.name}" would be lost`);
  }
}

/** Saves every part, or none when storage refuses one of them. Throws when a secret that was not read yet would be lost. */
export function writeWorkspace({ environments, ...items }: Workspace): boolean {
  const before = loadEnvironments();
  const collections = maskAnswers(items.collections);
  requireReadSecrets(before, environments);
  return libraryStore.update((now) => ({ ...now, ...items, collections }), { also: () => replaceEnvironments(environments, before) }).stored;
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
