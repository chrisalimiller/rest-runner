import { newRequest } from "../defaults";
import { newId } from "../ids";
import { clampRepeat } from "./plan";
import { cleanRetry } from "./retry";
import { isPlainObject, load, putBackText, readText, save } from "../storage";
import type { RequestDef } from "../types";
import { cleanCaseRequest, migrateCase, resolveCase, type FindRequest } from "./caseRequest";
import { ASSERTION_OPS, DEFAULT_SUITE_OPTIONS, type Assertion, type SavedCase, type SavedSuite, type TestCase, type TestSuite } from "./types";

export const SUITES_KEY = "rest-runner.test-suites";
/** The suites as 0.3 stored them, kept after the change to links. */
export const OLD_SUITES_KEY = "rest-runner.test-suites.before-links";
/** CSV text longer than this is kept while the app is open, but not saved with its suite. */
export const MAX_SAVED_CSV = 2 * 1024 * 1024;

export function newAssertion(partial: Partial<Assertion> = {}): Assertion {
  return { id: newId(), enabled: true, source: "status", property: "", op: "eq", expected: "200", ...partial };
}

/** A new case. Given a request, the case gets its own copy and remembers where it came from. */
export function newTestCase(from?: RequestDef): TestCase {
  const request = from ? { ...structuredClone(from), id: newId() } : newRequest();
  return {
    id: newId(),
    name: from?.name ?? "New test case",
    enabled: true,
    request,
    sourceRequestId: from?.id,
    preScript: "",
    postScript: "",
    assertions: [newAssertion()],
  };
}

/** Without cases it is the same whole and stored. */
export function newSuite(name = "New test suite"): Omit<TestSuite, "cases"> & { cases: never[] } {
  return { id: newId(), name, description: "", cases: [], options: { ...DEFAULT_SUITE_OPTIONS } };
}

/** A copy with fresh ids, for "Duplicate". */
export function duplicateCase(tc: TestCase): TestCase {
  return {
    ...structuredClone(tc),
    id: newId(),
    name: `${tc.name} copy`,
    request: { ...structuredClone(tc.request), id: newId() },
    assertions: tc.assertions.map((a) => ({ ...a, id: newId() })),
  };
}

/** Keeps the checks that can be used, fills in anything missing from each, and drops the rest. */
export function cleanAssertions(input: unknown): Assertion[] {
  return (Array.isArray(input) ? input : [])
    .filter((a): a is Assertion => !!a && typeof a === "object" && ASSERTION_OPS.includes((a as Assertion).op))
    .map((a) => ({ ...newAssertion(), ...a }));
}

type CaseRest = Omit<SavedCase, "request">;

function readSuites<C>(input: unknown, readCase: (rest: CaseRest, request: unknown, sourceRequestId: string | undefined) => C | null): (Omit<TestSuite, "cases"> & { cases: C[] })[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter((s): s is TestSuite => !!s && typeof s === "object" && typeof s.id === "string" && Array.isArray(s.cases))
    .map((s) => ({
      id: s.id,
      name: typeof s.name === "string" ? s.name : "Test suite",
      description: typeof s.description === "string" ? s.description : "",
      options: { ...DEFAULT_SUITE_OPTIONS, ...(s.options ?? {}), repeat: clampRepeat(s.options?.repeat ?? DEFAULT_SUITE_OPTIONS.repeat) },
      data: s.data && typeof s.data.name === "string" && typeof s.data.text === "string" ? { name: s.data.name, text: s.data.text } : undefined,
      cases: s.cases.flatMap((c): C[] => {
        if (!c || typeof c.id !== "string") return [];
        const rest: CaseRest = {
          id: c.id,
          name: typeof c.name === "string" ? c.name : "Test case",
          enabled: c.enabled !== false,
          preScript: typeof c.preScript === "string" ? c.preScript : "",
          postScript: typeof c.postScript === "string" ? c.postScript : "",
          assertions: cleanAssertions(c.assertions),
          ...(c.runs === "before" || c.runs === "after" ? { runs: c.runs } : {}),
          ...(c.retry && cleanRetry(c.retry).times > 0 ? { retry: cleanRetry(c.retry) } : {}),
        };
        const read = readCase(rest, c.request, c.sourceRequestId);
        return read ? [read] : [];
      }),
    }));
}

const isCaseRequest = (x: unknown): boolean => isPlainObject(x) && "kind" in x;

/** A case as 0.3 stored it: the whole request, and the id of the one it was copied from. */
function readOldCase(rest: CaseRest, request: unknown, sourceRequestId: string | undefined): TestCase | null {
  const own = cleanCaseRequest({ kind: "own", request });
  return own?.kind === "own" ? { ...rest, request: own.request, sourceRequestId } : null;
}

/**
 * Reads stored suites of either shape and drops what cannot be used. A case with a whole request is linked to the saved request it
 * came from. One whose request cannot be read takes the one it has in `spare`.
 */
export function cleanSuites(input: unknown, find: FindRequest, spare: SavedCase[] = []): SavedSuite[] {
  return readSuites<SavedCase>(input, (rest, x, sourceId) => {
    if (!isCaseRequest(x)) {
      const old = readOldCase(rest, x, sourceId);
      return old && migrateCase(old, find);
    }
    const request = cleanCaseRequest(x) ?? spare.find((c) => c.id === rest.id)?.request;
    return request ? { ...rest, request } : null;
  });
}

/** A suite in an import: each case has the whole request it sent where it came from. One whose request is not in the file keeps its link. */
export type ImportedSuite = Omit<TestSuite, "cases"> & { cases: (TestCase | SavedCase)[] };

export const isWholeCase = (c: TestCase | SavedCase): c is TestCase => !isCaseRequest(c.request);

/** For a file. Without links, the suites are written as 0.3 did, so 0.3 can read them. */
export function suitesForFile(suites: SavedSuite[]): { suites: (SavedSuite | TestSuite)[]; linked: boolean } {
  const linked = suites.some((s) => s.cases.some((c) => c.request.kind === "linked"));
  if (linked) return { suites, linked };
  return { suites: suites.map((s) => ({ ...s, cases: s.cases.flatMap((c) => (c.request.kind === "own" ? [{ ...c, request: c.request.request }] : [])) })), linked };
}

/** Reads the suites of a file of any version. `inFile` finds the requests of the same file. */
export function cleanImportedSuites(input: unknown, inFile: FindRequest): ImportedSuite[] {
  return readSuites<TestCase | SavedCase>(input, (rest, x, sourceId) => {
    if (!isCaseRequest(x)) return readOldCase(rest, x, sourceId);
    const request = cleanCaseRequest(x);
    if (!request) return null;
    const saved = { ...rest, request };
    const whole = resolveCase(saved, inFile);
    return whole.blocked ? saved : whole;
  });
}

const countCases = (suites: unknown): number => (Array.isArray(suites) ? suites.reduce((n: number, s) => n + (Array.isArray(s?.cases) ? s.cases.length : 0), 0) : -1);

const hasOldCases = (stored: unknown): boolean => Array.isArray(stored) && stored.some((s) => Array.isArray(s?.cases) && s.cases.some((c: { request?: unknown } | null) => !!c?.request && !isCaseRequest(c.request)));

/** The suites as this start read them, when their new form could not be stored. The old text says the same, so it stays. */
let sameAsOldText: SavedSuite[] | null = null;

/**
 * The first start with suites in the old form stores them in the new one. It keeps the old text until a later start has read the
 * new form whole, and takes from it what that start cannot read. Without room for both, the old text stays as it is until the user changes a suite or a saved request.
 */
export function loadSuites(find: FindRequest): SavedSuite[] {
  const stored = load<unknown>(SUITES_KEY, null);
  const suites = cleanSuites(stored, find);
  if (!hasOldCases(stored)) {
    if (readText(OLD_SUITES_KEY) === null) return suites;
    if (countCases(stored) === countCases(suites)) {
      putBackText(OLD_SUITES_KEY, null);
      return suites;
    }
    const old = cleanSuites(load<unknown>(OLD_SUITES_KEY, []), find);
    // Per suite: a copy of a suite has the same case ids.
    return Array.isArray(stored) ? stored.flatMap((s) => cleanSuites([s], find, old.find((o) => o.id === s?.id)?.cases)) : old;
  }
  if (!putBackText(OLD_SUITES_KEY, readText(SUITES_KEY)) || !saveSuites(suites)) {
    putBackText(OLD_SUITES_KEY, null);
    sameAsOldText = suites;
  }
  return suites;
}

/** Before a change of the saved requests: read against the changed ones, the old text would no longer say the same. */
export function storeLinks(suites: SavedSuite[]): void {
  if (suites !== sameAsOldText) return;
  sameAsOldText = null;
  if (!saveSuites(suites)) sameAsOldText = suites;
}

/** Leaves out CSV data that is too large. Returns false when storage refused the value. */
export function saveSuites(suites: SavedSuite[]): boolean {
  if (suites === sameAsOldText) return true;
  return save(SUITES_KEY, suites.map((s) => (s.data && s.data.text.length > MAX_SAVED_CSV ? { ...s, data: undefined } : s)));
}
