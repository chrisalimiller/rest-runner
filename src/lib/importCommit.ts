import { loadCertificates, saveCertificates } from "./certificates";
import { describeCertificateImport, importCertificates } from "./certificatesFile";
import { saveEnvironments } from "./environments";
import { canImport, computeImport, type ImportChoice, type ImportOutcome } from "./importFlow";
import { libraryStore, maskAnswers, type LibraryState } from "./library/libraryStore";
import { reinsert } from "./listUndo";
import { requireStoredWrites } from "./pendingWrites";
import { deleteLookups, saveLookup } from "./tools/lookupStore";
import { readWorkspace, writeWorkspace } from "./workspaceStore";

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
 * Writes an import to storage. The import is worked out on a copy first (`computeImport`); nothing is
 * written until it is complete, and nothing at all when storage refuses a part of it. The returned `undo` puts
 * the workspace and certificate list back as they were, without losing what was changed since.
 */
export async function commitImport(choices: readonly ImportChoice[]): Promise<CommittedImport> {
  requireStoredWrites();
  const before = readWorkspace();
  const certificatesBefore = loadCertificates();
  const outcome = computeImport(before, choices);
  if (!canImport(choices, outcome)) throw new Error("Resolve every name clash and check something to import.");
  if (!writeWorkspace(outcome.workspace)) throw new Error("local storage is full");
  const landed = libraryStore.get();
  // As they landed, so an item the import left alone is the same in both.
  const collectionsBefore = maskAnswers(before.collections);
  const sampleIds = outcome.samples.map((r) => r.id);
  const undo = () => {
    const revert = (now: LibraryState): LibraryState => ({
      collections: revertList(collectionsBefore, landed.collections, now.collections),
      suites: revertList(before.suites, landed.suites, now.suites),
      flows: revertList(before.flows, landed.flows, now.flows),
      tools: revertList(before.tools, landed.tools, now.tools),
    });
    if (!libraryStore.update(revert, { onlyIfStored: true }).stored) return false;
    const ok = saveEnvironments(before.environments);
    saveCertificates(certificatesBefore);
    if (sampleIds.length > 0) void deleteLookups(sampleIds).catch(() => {});
    return ok;
  };
  let certificates: string | null = null;
  try {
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
