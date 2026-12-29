import { ENVIRONMENTS_KEY, loadEnvironments, saveEnvironments, type Environment } from "./environments";
import { FLOWS_KEY, holdSchedulePin, loadFlows, pinFollowingSchedules } from "./flows/flows";
import { libraryStore, maskAnswers } from "./library/libraryStore";
import { deleteEnv, getEnvSecrets, isHydrated, setSecrets } from "./secretStore";
import { isString, load, putBackText, readText, save } from "./storage";
import { landSheets } from "./sheet/sheetStore";
import { fromFileSheet, type FileSheet } from "./sheet/sheetFile";
import type { Workspace } from "./workspace";

export const ONBOARDED_KEY = "rest-runner.onboarded";

export function readWorkspace(): Workspace {
  return { ...libraryStore.get(), environments: loadEnvironments() };
}

/** Writes environments that differ from `now`. When storage refuses them, storage and keychain go back to what they held. */
export function replaceEnvironments(next: Environment[], now: Environment[]): boolean {
  if (JSON.stringify(next) === JSON.stringify(now)) return true;
  const text = readText(ENVIRONMENTS_KEY);
  // The keychain can hold secrets for an environment that is not in the list, for example one that comes back from an export.
  const added = next.filter((e) => !now.some((x) => x.id === e.id)).map(({ id }) => ({ id, had: getEnvSecrets(id) }));
  if (saveEnvironments(next)) return true;
  // The keychain takes secrets even when local storage refuses the rest. While it is unread it was given none.
  saveEnvironments(now);
  putBackText(ENVIRONMENTS_KEY, text);
  if (!isHydrated()) return false;
  for (const { id, had } of added) {
    deleteEnv(id);
    if (Object.keys(had).length > 0) setSecrets(id, had);
  }
  return false;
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
 * Saves every part, or none when storage refuses one of them. Throws when it changes secrets and the keychain has not been read.
 * Rows follow: they are shown as soon as they are there, and say so themselves when storage refuses them.
 */
export function writeWorkspaceDetailed({ environments, sheets, ...items }: Workspace & { sheets?: ReadonlyMap<string, FileSheet> }): { stored: boolean; rollbackFailedKeys: string[]; blockedByRecovery?: boolean } {
  const before = loadEnvironments();
  const envBeforeText = readText(ENVIRONMENTS_KEY);
  const collections = maskAnswers(items.collections);
  requireReadKeychain(before, environments);
  const result = libraryStore.update((now) => ({ ...now, ...items, projects: items.projects ?? now.projects, collections }), { also: () => replaceEnvironments(environments, before) });
  const rollbackFailedKeys = [...(result.rollbackFailedKeys ?? [])];
  if (!result.stored && readText(ENVIRONMENTS_KEY) !== envBeforeText && !rollbackFailedKeys.includes(ENVIRONMENTS_KEY)) {
    rollbackFailedKeys.push(ENVIRONMENTS_KEY);
  }
  if (result.stored && sheets?.size) void landFileSheets(sheets).catch((e) => console.error("The rows of an import could not be added", e));
  return result.blockedByRecovery
    ? { stored: result.stored, rollbackFailedKeys, blockedByRecovery: true }
    : { stored: result.stored, rollbackFailedKeys };
}

export function writeWorkspace(workspace: Workspace & { sheets?: ReadonlyMap<string, FileSheet> }): boolean {
  return writeWorkspaceDetailed(workspace).stored;
}

/** True for a fresh install: nothing saved yet and the first-run screen has not been dealt with. */
export function isFirstRun(ws: Workspace = readWorkspace(), onboarded: boolean = load<boolean>(ONBOARDED_KEY, false)): boolean {
  return !onboarded && ws.collections.length === 0 && ws.suites.length === 0 && ws.flows.length === 0 && ws.tools.length === 0;
}

export function markOnboarded(): void {
  save(ONBOARDED_KEY, true);
}

/** The old Flows key can be absent when the selection was "None", so use a separate upgrade marker. */
export const SCHEDULES_PINNED_KEY = "rest-runner.schedule-environments-saved";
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
