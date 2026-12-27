import type { Collection } from "../collections";
import { assertFileVersionReadable, containsGraphql } from "../graphql";
import { validateImportedMethods } from "../importMethods";
import { carriedFinder, cleanCarried, describeKept, landCarried, linkedRequestIds, linkImportedSuite, mergeById, newFileIds, requestsForFile, usesOf, type ExportedRequest } from "../library/importLinks";
import { redactCollectionsForStorage } from "../redactStorage";
import { requestFinder } from "./caseRequest";
import { cleanImportedSuites, suitesForFile, type ImportedSuite } from "./suites";
import type { SavedSuite, TestSuite } from "./types";

/** The newest suites file this app reads. Version 2 holds a GraphQL request; version 3 cases that link to a saved request, with those requests. */
const SUITES_FILE_VERSION = 3;

/** File format for exporting and importing test suites. */
export interface SuitesFile {
  app: "rest-runner";
  kind: "test-suites";
  version: 1 | 2 | 3;
  exportedAt: string;
  suites: (SavedSuite | TestSuite)[];
  requests?: ExportedRequest[];
}

/** Known secrets in saved example responses are masked, as in the workspace file. */
export function toSuitesFile(suites: SavedSuite[], collections: Collection[]): string {
  const { suites: written, linked } = suitesForFile(suites);
  const file: SuitesFile = {
    app: "rest-runner",
    kind: "test-suites",
    version: linked ? 3 : containsGraphql(written) ? 2 : 1,
    exportedAt: new Date().toISOString(),
    suites: written,
    ...(linked ? { requests: requestsForFile(linkedRequestIds(suites), redactCollectionsForStorage(collections) as Collection[]) } : {}),
  };
  return JSON.stringify(file, null, 2);
}

export function readSuitesFile(data: Record<string, unknown>): { suites: ImportedSuite[]; requests: ExportedRequest[] } {
  assertFileVersionReadable(data.version, SUITES_FILE_VERSION);
  validateImportedMethods([data.suites, data.requests]);
  const requests = cleanCarried(data.requests);
  return { suites: cleanImportedSuites(data.suites, carriedFinder(requests)), requests };
}

export function importSuitesFile(text: string, current: { suites: SavedSuite[]; collections: Collection[] }): { suites: SavedSuite[]; collections: Collection[]; added: number; replaced: number; requests: [added: number, updated: number]; kept: number } {
  let data: Partial<SuitesFile>;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("The file is not valid JSON.");
  }
  if (data.app !== "rest-runner" || data.kind !== "test-suites") throw new Error("This is not a REST Runner test suites file.");
  const file = readSuitesFile(data as Record<string, unknown>);
  const ids = newFileIds();
  const landed = landCarried(current.collections, file.requests, usesOf(file), ids);
  const find = requestFinder(landed.collections);
  const suites = mergeById(current.suites, file.suites.map((s) => linkImportedSuite(s, ids, find)));
  return { suites: suites.list, collections: landed.collections, added: suites.added, replaced: suites.replaced, requests: [landed.added, landed.updated], kept: landed.kept };
}

export function describeSuitesImport(name: string, r: Pick<ReturnType<typeof importSuitesFile>, "added" | "replaced" | "requests" | "kept">): string {
  const [added] = r.requests;
  return [
    `Imported ${name}: ${r.added} added, ${r.replaced} updated.`,
    ...(added > 0 ? [`Added ${added} request${added === 1 ? "" : "s"} that came with it.`] : []),
    ...(r.kept > 0 ? [describeKept(r.kept, "The test cases")] : []),
  ].join(" ");
}
