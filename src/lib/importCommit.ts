import { loadCertificates, saveCertificates } from "./certificates";
import { describeCertificateImport, importCertificates } from "./certificatesFile";
import { loadEnvironments, type Environment } from "./environments";
import { locate } from "./collections";
import { canImport, computeImport, type ImportChoice, type ImportOutcome } from "./importFlow";
import { libraryStore, maskAnswers, openProjectOf, type LibraryState } from "./library/libraryStore";
import { relinkSettled, settleLinks } from "./library/links";
import { isEmptyProject } from "./library/projects";
import { reinsert } from "./listUndo";
import { requireStoredWrites } from "./pendingWrites";
import { getEnvSecrets, holdSecrets, isHydrated, keepSecrets, readIncomingSecrets, readKeychain, setSecrets } from "./secretStore";
import type { LandedSheets } from "./sheet/sheetStore";
import { requestFinder } from "./testing/caseRequest";
import { deleteLookups, saveLookup } from "./tools/lookupStore";
import { changeTools, dirtyTools, saveDraft, savedTool, setDraft, toolViews, type Say } from "./tools/toolView";
import { landFileSheets, readWorkspace, replaceEnvironments, writeWorkspace } from "./workspaceStore";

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
  try {
    for (const { tool } of edited) if (!saveDraft(tool.id, say)) throw new Error(`the changes to "${tool.name}" cannot be saved yet`);
    if (edited.length > 0 && !libraryStore.store("tools")) throw new Error("local storage is full");
    return await writeImport(choices);
  } catch (e) {
    for (const { tool, draft } of edited) {
      changeTools((now) => ({ ...now, tools: now.tools.map((t) => (t.id === tool.id ? tool : t)) }));
      setDraft(tool.id, draft);
    }
    throw e;
  }
}

/**
 * Writes an import to storage. The import is worked out on a copy first (`computeImport`); nothing is
 * written until it is complete, and nothing at all when storage refuses a part of it. The returned `undo` puts
 * the workspace and certificate list back as they were, without losing what was changed since.
 */
async function writeImport(choices: readonly ImportChoice[]): Promise<CommittedImport> {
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
    if (!writeWorkspace(outcome.workspace)) throw new Error("local storage is full");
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
    if (!libraryStore.update(revert, { also }).stored) return false;
    environments?.release();
    heldOrphans.forEach((h) => h.release());
    rows?.undo((id) => locate(collectionsBefore, id) === null && locate(libraryStore.get().collections, id) !== null);
    saveCertificates(certificatesBefore);
    if (sampleIds.length > 0) void deleteLookups(sampleIds).catch(() => {});
    return true;
  };
  let certificates: string | null = null;
  try {
    if (outcome.sheets.size > 0 || outcome.emptied.length > 0) {
      rows = await landFileSheets(outcome.sheets, outcome.emptied);
      if (!(await rows.stored)) throw new Error("there is no room for its rows on this computer");
      if (!rows.emptied) outcome.warnings.push("The saved rows could not be read, so requests that were replaced keep any rows they had.");
      for (const id of rows.emptied ?? []) outcome.lines.push(`Removed the rows of "${requestFinder(landed.collections)(id)?.name ?? ""}". The file has none for it.`);
    }
    // Sample answers of an imported tool become its saved lookup, so its blocks show something before the first real one.
    for (const record of outcome.samples) await saveLookup(record);
    const rules = choices.filter((c) => c.checked && c.item.kind === "certificates").flatMap((c) => c.item.certificates ?? []);
    if (rules.length > 0) {
      const r = await importCertificates(rules, certificatesBefore);
      if (r.added + r.updated > 0) saveCertificates(r.entries);
      certificates = describeCertificateImport(r);
    }
  } catch (e) {
    undo();
    throw e;
  }
  return { outcome, certificates, undo };
}
