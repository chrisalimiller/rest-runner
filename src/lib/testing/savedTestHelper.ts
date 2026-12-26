import type { Collection } from "../collections";
import { migrateCase, requestFinder } from "./caseRequest";
import type { SavedSuite, TestSuite } from "./types";

export function savedSuite(suite: TestSuite, collections: Collection[] = []): SavedSuite {
  const find = requestFinder(collections);
  return { ...suite, cases: suite.cases.map((c) => migrateCase(c, find)) };
}
