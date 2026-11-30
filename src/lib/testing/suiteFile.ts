import { cleanSuites } from "./suites";
import { validateImportedMethods } from "../importMethods";
import type { TestSuite } from "./types";
import { assertFileVersionReadable, containsGraphql } from "../graphql";

/** The newest suites file this app reads. Version 2 holds a GraphQL request. */
const SUITES_FILE_VERSION = 2;

/** File format for exporting and importing test suites. */
export interface SuitesFile {
  app: "rest-runner";
  kind: "test-suites";
  version: 1 | 2;
  exportedAt: string;
  suites: TestSuite[];
}

export function toSuitesFile(suites: TestSuite[]): string {
  const file: SuitesFile = { app: "rest-runner", kind: "test-suites", version: containsGraphql(suites) ? 2 : 1, exportedAt: new Date().toISOString(), suites };
  return JSON.stringify(file, null, 2);
}

/** Merges suites from an exported file. A suite with the same id is replaced; others are added. */
export function importSuitesFile(text: string, current: TestSuite[]): { suites: TestSuite[]; added: number; replaced: number } {
  let data: Partial<SuitesFile>;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("The file is not valid JSON.");
  }
  if (data.app !== "rest-runner" || data.kind !== "test-suites") throw new Error("This is not a REST Runner test suites file.");
  assertFileVersionReadable(data.version, SUITES_FILE_VERSION);
  validateImportedMethods(data.suites);
  const incoming = cleanSuites(data.suites);
  const suites = [...current];
  let added = 0;
  let replaced = 0;
  for (const s of incoming) {
    const i = suites.findIndex((x) => x.id === s.id);
    if (i === -1) {
      suites.push(s);
      added += 1;
    } else {
      suites[i] = s;
      replaced += 1;
    }
  }
  return { suites, added, replaced };
}
