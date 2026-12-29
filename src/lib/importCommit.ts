import { CERTIFICATES_KEY, loadCertificates, saveCertificates } from "./certificates";
import { describeCertificateImport, importCertificates } from "./certificatesFile";
import { ENVIRONMENTS_KEY, loadEnvironments, type Environment } from "./environments";
import { COLLECTIONS_KEY, locate } from "./collections";
import { FLOWS_KEY } from "./flows/flows";
import { canImport, computeImport, type ImportChoice, type ImportOutcome } from "./importFlow";
import {
  beginImportJournal,
  clearImportJournal,
  ImportRecoveryError,
  markImportRollbackFailed,
  snapshotKeyText,
  type ImportJournalEntry,
} from "./importJournal";
import { libraryStore, maskAnswers, openProjectOf, type LibraryState } from "./library/libraryStore";
import { relinkSettled, settleLinks } from "./library/links";
import { isEmptyProject, PROJECTS_KEY } from "./library/projects";
import { reinsert } from "./listUndo";
import { requireStoredWrites } from "./pendingWrites";
import { TABS_KEY } from "./redactStorage";
import { getEnvSecrets, holdSecrets, isHydrated, keepSecrets, readIncomingSecrets, readKeychain, setSecrets } from "./secretStore";
import type { LandedSheets } from "./sheet/sheetStore";
import { putBackText, readText } from "./storage";
import { requestFinder } from "./testing/caseRequest";
import { SUITES_KEY } from "./testing/suites";
import { deleteLookups, saveLookup } from "./tools/lookupStore";
import { TOOLS_KEY } from "./tools/tools";
import { changeTools, dirtyTools, saveDraft, savedTool, setDraft, toolViews, type Say } from "./tools/toolView";
import { landFileSheets, readWorkspace, replaceEnvironments, SCHEDULES_PINNED_KEY, writeWorkspaceDetailed } from "./workspaceStore";

/** Every localStorage key that an import or its Undo can mutate or trigger migration on. */
export const IMPORT_JOURNAL_KEYS = [
  PROJECTS_KEY,
  SUITES_KEY,
  FLOWS_KEY,
  TOOLS_KEY,
  COLLECTIONS_KEY,
  TABS_KEY,
  ENVIRONMENTS_KEY,
  CERTIFICATES_KEY,
  SCHEDULES_PINNED_KEY,
] as const;

export interface CommittedImport {
  outcome: ImportOutcome;
  /** Notice text for imported certificate rules, or null. */
  certificates: string | null;
  /** Puts everything back as it was before the import. Returns false when storage refused. */
  undo: () => boolean;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Takes an import out of a list again. An item the import replaced or merged into always goes back to what it was. Any other item that
 * was changed or added after the import stays as it is now, and one deleted after it stays deleted. Items nobody touched are the same
 * objects as in `landed`.
 */
export function revertList<T extends { id: string }>(before: T[], landed: T[], now: T[]): T[] {
  if (now === landed) return before;
  const old = new Map(before.map((x) => [x.id, x]));
  const came = new Map(landed.map((x) => [x.id, x]));
  const kept = now.flatMap((x) => {
    const was = old.get(x.id);
    if (came.get(x.id) === x) return was ?? [];
    return was && !same(was, came.get(x.id)) ? was : x;
  });
  return before.reduce((list, x, i) => (same(x, came.get(x.id)) ? list : reinsert(list, x, i)), kept);
}

/**
 * Takes an import out of the environments again, by the rule of `revertList`, or null when it changed none. They are compared by value,
 * because they are read from storage each time. Call right after the import was written.
 */
function environmentsUndo(before: Environment[]): { revert(now: Environment[]): Environment[]; release(): void } | null {
  const landed = loadEnvironments();
  if (same(before, landed)) return null;
  const untouched = new Set(before.filter((e) => same(e, landed.find((x) => x.id === e.id))).map((e) => e.id));
  // Secrets the keychain had not given yet are blank in `before`. The import left them alone, so they are filled in once read.
  const held = new Map(before.filter((e) => !untouched.has(e.id)).map((e) => [e.id, holdSecrets(e.id)]));
  const withHeld = (e: Environment): Environment => ({ ...e, vars: e.vars.map((v) => (v.secret && v.value === "" ? { ...v, value: held.get(e.id)?.get(v.id) ?? "" } : v)) });
  return {
    revert(now) {
      // What the import left alone is taken as it is now, so nothing in it goes back.
      const current = new Map(now.map((e) => [e.id, e]));
      const asNow = (e: Environment) => {
        const x = current.get(e.id);
        return x && (untouched.has(e.id) || same(x, e)) ? x : e;
      };
      return revertList(before.map((e) => (untouched.has(e.id) ? asNow(e) : withHeld(e))), landed.map(asNow), now);
    },
    release: () => held.forEach((h) => h.release()),
  };
}

/** What becomes of the unsaved edits of a tool that an import replaces. */
export type DraftAnswer = "save" | "discard";

/** The tools with unsaved edits that this import would replace. Each needs an answer first. */
export function draftsReplacedBy(choices: readonly ImportChoice[]): string[] {
  const dirty = dirtyTools();
  if (dirty.length === 0) return [];
  const { tools } = computeImport(readWorkspace(), choices, openProjectOf(libraryStore.get())).workspace;
  return dirty.filter((id) => !same(savedTool(id), tools.find((t) => t.id === id)));
}

/**
 * Imports. `answers` says what becomes of the edits of the tools in `draftsReplacedBy`: saved ones are what Undo brings back. Nothing
 * is written while one has no answer, and when the import fails every edit is unsaved again, as it was.
 */
export async function commitImport(choices: readonly ImportChoice[], answers: ReadonlyMap<string, DraftAnswer> = new Map(), say: Say = () => {}): Promise<CommittedImport> {
  // Until the keychain is read, secrets are blank here and could not be put back.
  await readKeychain();
  requireStoredWrites();
  const replaced = draftsReplacedBy(choices);
  const open = replaced.find((id) => !answers.has(id));
  if (open) throw new Error(`the tool "${savedTool(open)?.name ?? ""}" has unsaved changes`);
  const edited = replaced.filter((id) => answers.get(id) === "save").map((id) => ({ tool: savedTool(id)!, draft: toolViews.get(id).draft }));
  const toolsBeforeText = readText(TOOLS_KEY);
  const journal = await beginImportJournal("import", IMPORT_JOURNAL_KEYS);
  try {
    for (const { tool } of edited) if (!saveDraft(tool.id, say)) throw new Error(`the changes to "${tool.name}" cannot be saved yet`);
    if (edited.length > 0 && !libraryStore.store("tools")) throw new Error("local storage is full");
    return await writeImport(choices, journal);
  } catch (e) {
    let draftRollbackFailed = false;
    if (edited.length > 0) {
      for (const { tool, draft } of edited) {
        changeTools((now) => ({ ...now, tools: now.tools.map((t) => (t.id === tool.id ? tool : t)) }));
        setDraft(tool.id, draft);
      }
      if (!putBackText(TOOLS_KEY, toolsBeforeText)) {
        draftRollbackFailed = true;
      }
    }
    if (e instanceof ImportRecoveryError) throw e;
    if (draftRollbackFailed) {
      const msg = e instanceof Error ? e.message : String(e);
      const entry = await markImportRollbackFailed(journal, [TOOLS_KEY], msg);
      throw new ImportRecoveryError(
        `${msg}. Could not restore saved tool drafts in local storage. Free storage space and restart or retry recovery.`,
        { rollbackFailed: true, failedKeys: [TOOLS_KEY], entry },
      );
    }
    if (journal) await clearImportJournal(journal.txnId);
    throw e;
  }
}

/**
 * Writes an import to storage. The import is worked out on a copy first (`computeImport`); nothing is
 * written until it is complete. A durable secret-free before-snapshot journal is written before any
 * mutation so failed rollback can be recovered on retry or restart.
 * Auxiliary stores (sheets, sample lookups, certificates) are NOT atomic with localStorage; if one fails
 * after the core write, rollback is attempted and its result is checked and reported explicitly.
 */
async function writeImport(choices: readonly ImportChoice[], journal: ImportJournalEntry | null): Promise<CommittedImport> {
  const read = new Set<string>();
  let before: ReturnType<typeof readWorkspace>;
  let outcome: ImportOutcome;
  let added: Environment[];
  for (;;) {
    before = readWorkspace();
    const project = openProjectOf(libraryStore.get());
    outcome = computeImport(before, choices, project);
    if (!canImport(choices, outcome)) throw new Error("Resolve every name clash and check something to import.");
    added = outcome.workspace.environments.filter((e) => !before.environments.some((x) => x.id === e.id));
    for (const e of added) {
      if (read.has(e.id)) continue;
      await readIncomingSecrets(e.id);
      read.add(e.id);
    }
    // Recompute only after a change: generated IDs must stay stable across the reads.
    if (same(before, readWorkspace()) && project === openProjectOf(libraryStore.get())) break;
  }
  const certificatesBefore = loadCertificates();
  const orphaned = new Map(added.map((e) => [e.id, getEnvSecrets(e.id)]));
  const heldOrphans = new Map(added.map((e) => [e.id, holdSecrets(e.id)]));
  try {
    const written = writeWorkspaceDetailed(outcome.workspace);
    if (!written.stored) {
      if (written.blockedByRecovery) {
        throw new ImportRecoveryError(
          "A previous import or undo did not finish recovering. Free storage space and retry recovery first.",
          { rollbackFailed: true, entry: journal },
        );
      }
      if (written.rollbackFailedKeys.length > 0) {
        const entry = await markImportRollbackFailed(
          journal,
          written.rollbackFailedKeys,
          `local storage is full; rollback failed for ${written.rollbackFailedKeys.join(", ")}`,
        );
        throw new ImportRecoveryError(
          `local storage is full, and rolling back ${written.rollbackFailedKeys.join(", ")} also failed. Free storage space and restart or retry recovery.`,
          { rollbackFailed: true, failedKeys: written.rollbackFailedKeys, entry },
        );
      }
      throw new Error("local storage is full");
    }
  } catch (e) {
    heldOrphans.forEach((h) => h.release());
    throw e;
  }
  const landed = libraryStore.get();
  const environments = environmentsUndo(before.environments);
  // As they landed, so an item the import left alone is the same in both.
  const collectionsBefore = maskAnswers(before.collections);
  const sampleIds = outcome.samples.map((r) => r.id);
  // Cases that only lost their request to the import are linked again, which keeps an edit made since. Their suites were not imported.
  const lostRequest = new Set(outcome.settled.map((x) => x.suiteId));
  const suitesBefore = before.suites.map((s) => (lostRequest.has(s.id) ? landed.suites.find((x) => x.id === s.id)! : s));
  let rows: LandedSheets | undefined;
  const undo = () => {
    const undoSnapshots: Record<string, string | null> = {};
    for (const key of IMPORT_JOURNAL_KEYS) undoSnapshots[key] = snapshotKeyText(key);
    const revert = (now: LibraryState): LibraryState => {
      const collections = revertList(collectionsBefore, landed.collections, now.collections);
      const suites = relinkSettled(collections, revertList(suitesBefore, landed.suites, now.suites), outcome.settled);
      const lists = {
        collections,
        // A suite that goes back can link to a request that was deleted since.
        suites: settleLinks(collectionsBefore, collections, suites).suites,
        flows: revertList(before.flows, landed.flows, now.flows),
        tools: revertList(before.tools, landed.tools, now.tools),
      };
      // A project that came with the import goes, unless something is in it now that stays.
      const came = (id: string) => !before.projects?.some((p) => p.id === id) && landed.projects.some((p) => p.id === id);
      return { ...lists, projects: now.projects.filter((p) => !came(p.id) || !isEmptyProject({ ...now, ...lists }, p.id)) };
    };
    const also = () => {
      if (!environments) return true;
      const now = loadEnvironments();
      const reverted = environments.revert(now);
      if (!replaceEnvironments(reverted, now)) return false;
      for (const [id, secrets] of orphaned) {
        if (now.some((e) => e.id === id) && !reverted.some((e) => e.id === id)) {
          if (!isHydrated()) keepSecrets(id, []);
          else setSecrets(id, { ...heldOrphans.get(id)?.entries(), ...secrets });
        }
      }
      return true;
    };
    const res = libraryStore.update(revert, { also });
    if (!res.stored) {
      if (res.rollbackFailedKeys && res.rollbackFailedKeys.length > 0) {
        void markImportRollbackFailed(
          {
            id: "active",
            txnId: `undo-${Date.now()}`,
            phase: "failed-rollback",
            op: "undo",
            createdAt: new Date().toISOString(),
            snapshots: undoSnapshots,
            failedKeys: res.rollbackFailedKeys,
            auxiliaryNotes: [],
          },
          res.rollbackFailedKeys,
          `Undo failed and rolling back ${res.rollbackFailedKeys.join(", ")} also failed.`,
        );
      }
      return false;
    }
    environments?.release();
    heldOrphans.forEach((h) => h.release());
    rows?.undo((id) => locate(collectionsBefore, id) === null && locate(libraryStore.get().collections, id) !== null);
    saveCertificates(certificatesBefore);
    if (sampleIds.length > 0) void deleteLookups(sampleIds).catch(() => {});
    return true;
  };
  let certificates: string | null = null;
  const auxiliaryNotes: string[] = [];
  try {
    if (outcome.sheets.size > 0 || outcome.emptied.length > 0) {
      auxiliaryNotes.push("sheets");
      rows = await landFileSheets(outcome.sheets, outcome.emptied);
      if (!(await rows.stored)) throw new Error("there is no room for its rows on this computer");
      if (!rows.emptied) outcome.warnings.push("The saved rows could not be read, so requests that were replaced keep any rows they had.");
      for (const id of rows.emptied ?? []) outcome.lines.push(`Removed the rows of "${requestFinder(landed.collections)(id)?.name ?? ""}". The file has none for it.`);
    }
    // Sample answers of an imported tool become its saved lookup, so its blocks show something before the first real one.
    if (outcome.samples.length > 0) auxiliaryNotes.push("lookups");
    for (const record of outcome.samples) await saveLookup(record);
    const rules = choices.filter((c) => c.checked && c.item.kind === "certificates").flatMap((c) => c.item.certificates ?? []);
    if (rules.length > 0) {
      auxiliaryNotes.push("certificates");
      const r = await importCertificates(rules, certificatesBefore);
      if (r.added + r.updated > 0) saveCertificates(r.entries);
      certificates = describeCertificateImport(r);
    }
  } catch (e) {
    const reverted = undo();
    if (!reverted) {
      const msg = e instanceof Error ? e.message : String(e);
      const entry = await markImportRollbackFailed(
        journal,
        [],
        `${msg}; reverting the workspace also failed`,
        auxiliaryNotes,
      );
      throw new ImportRecoveryError(
        `${msg}, and rolling back the workspace also failed. Free storage space and restart or retry recovery.`,
        { rollbackFailed: true, partialState: true, auxiliaryNotes, entry },
      );
    }
    throw e;
  }
  if (journal) await clearImportJournal(journal.txnId);
  return { outcome, certificates, undo };
}
