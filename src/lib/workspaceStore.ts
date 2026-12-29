import { loadEnvironments, saveEnvironments, type Environment } from "./environments";
import { FLOWS_KEY, holdSchedulePin, loadFlows, pinFollowingSchedules } from "./flows/flows";
import { libraryStore, maskAnswers } from "./library/libraryStore";
import { isHydrated } from "./secretStore";
import { isString, load, save } from "./storage";
import { landSheets } from "./sheet/sheetStore";
import { fromFileSheet, type FileSheet } from "./sheet/sheetFile";
import type { Workspace } from "./workspace";

export const ONBOARDED_KEY = "rest-runner.onboarded";

export function readWorkspace(): Workspace {
  return { ...libraryStore.get(), environments: loadEnvironments() };
}

/** Writes environments that differ from `now`. A refused metadata write leaves the keychain untouched. */
export function replaceEnvironments(next: Environment[], now: Environment[]): boolean {
  return JSON.stringify(next) === JSON.stringify(now) || saveEnvironments(next);
}

/** While the keychain is unread, nobody knows which secrets it holds, so an import may not write or remove any. */
function requireReadKeychain(now: Environment[], next: Environment[]): void {
  if (isHydrated()) return;
  const secrets = (envs: Environment[]) => new Map(envs.flatMap((e) => e.vars.filter((v) => v.secret).map((v) => [`${e.id}\0${v.id}`, v.value])));
  const before = secrets(now);
  const after = secrets(next);
  const writes = [...after].some(([key, value]) => value !== "" && value !== before.get(key));
  const removes = [...before].some(([key, value]) => !after.has(key) || (value !== "" && after.get(key) === ""));
  if (writes || removes) throw new Error("this import changes secret values, and the system keychain could not be read. Unlock it or allow access to it, then import again");
}

/** Rows from a file by request, for `landSheets`. Those in `emptied` lose theirs. */
export const landFileSheets = (sheets: ReadonlyMap<string, FileSheet>, emptied?: Iterable<string>) => landSheets(new Map([...sheets].map(([id, file]) => [id, fromFileSheet(file)])), emptied);

/**
 * Saves Library items and environments. A refused write triggers the Library store's rollback.
 * Throws when it changes secrets and the keychain has not been read.
 * Rows follow: they are shown as soon as they are there, and say so themselves when storage refuses them.
 */
export function writeWorkspace({ environments, sheets, ...items }: Workspace & { sheets?: ReadonlyMap<string, FileSheet> }): boolean {
  const before = loadEnvironments();
  const collections = maskAnswers(items.collections);
  requireReadKeychain(before, environments);
  const { stored } = libraryStore.update((now) => ({ ...now, ...items, projects: items.projects ?? now.projects, collections }), { also: () => replaceEnvironments(environments, before) });
  if (stored && sheets?.size) void landFileSheets(sheets).catch((e) => console.error("The rows of an import could not be added", e));
  return stored;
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
