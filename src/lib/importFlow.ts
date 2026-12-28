import { countRequests, listRequests, type Collection } from "./collections";
import { defaultEnvColor, newEnvironment, type Environment } from "./environments";
import { describeKept, idsIn, landCarried, landNodes, linkImportedFlow, linkImportedSuite, linkImportedTool, mergeNodes, newFileIds, requestsForFile, usesOf, type ExportedRequest, type FileIds } from "./library/importLinks";
import { settleLinks, type Settled } from "./library/links";
import { landProject, MAX_PROJECTS, projectName, withoutHome, type Project } from "./library/projects";
import { requestFinder, resolveCase } from "./testing/caseRequest";
import { differingParts } from "./testing/requestSame";
import type { ImportedSuite } from "./testing/suites";
import type { SavedSuite } from "./testing/types";
import { landedSheets, readRestRunnerFile, type Workspace } from "./workspace";
import { arriveTool, lostLockNote } from "./tools/environment";
import { newId } from "./ids";
import {
  envNameFromFile,
  isBrunoCollection,
  isInsomniaExport,
  looksLikeBrunoEnvironment,
  looksLikeDotEnv,
  looksSecret,
  markSecretLooking,
  parseBrunoCollection,
  parseBrunoEnvironment,
  parseDotEnv,
  parseInsomnia,
} from "./importFormats";
import { detectPostmanFile, importPostmanCollection, importPostmanEnvironment, isPostmanGlobals } from "./postman";
import type { Flow } from "./flows/types";
import { readToolsShare } from "./tools/toolsFile";
import { isDefinedIn, needsOfTool, sampleLookup, type ToolNeed, type ToolSample } from "./tools/toolsShare";
import type { LookupRecord, Tool } from "./tools/types";
import { describeLanded, type FileSheet } from "./sheet/sheetFile";

/**
 * The unified Import dialog's logic: find what is in each file (`scanText`), work out what each choice
 * would do to the workspace (`applyImport`) and which choices clash with something that already exists.
 * Pure: it works on a copy of the workspace and never writes anything.
 */

export type ImportKind = "collection" | "environment" | "suite" | "flow" | "tool" | "project" | "certificates";

/** Where an item came from: its own file, variables embedded in a collection, or a Postman globals file. */
export type ImportOrigin = "file" | "embedded" | "globals";

export interface ImportItem {
  /** Unique across everything scanned in one dialog session. */
  key: string;
  kind: ImportKind;
  file: string;
  /** Tells files of the same name apart. Missing means `file` does. */
  fileKey?: string;
  /** "Postman collection", "Insomnia export" and so on. */
  format: string;
  origin: ImportOrigin;
  name: string;
  /** "12 requests", "5 variables". */
  detail: string;
  /** Collections and standalone environments start checked; embedded variables and globals do not. */
  defaultChecked: boolean;
  warnings: string[];
  /** The project the file has it in. Missing in a file without projects. An item of the kind "project" is this one, with nothing in it. */
  project?: Project;
  collection?: Collection;
  environment?: Environment;
  suite?: ImportedSuite;
  flow?: Flow;
  tool?: Tool;
  requests?: ExportedRequest[];
  /** A tool from a tools file: the environment variables it needs, as its file says. */
  needs?: ToolNeed[];
  /** A tool from a tools file: the answers the exporter included, shown as its saved lookup. */
  sample?: ToolSample;
  /** Certificate rules from a workspace file (applied by the caller; they have no names to clash). */
  certificates?: unknown[];
  /** The rows in its file, by the ids that requests have there. */
  sheets?: FileSheet[];
}

export interface ScannedFile {
  file: string;
  /** What the file was detected as, or "" when it was not recognised. */
  format: string;
  items: ImportItem[];
  /** Set when the file could not be read; the other fields are then empty. */
  error?: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function envItem(base: Omit<ImportItem, "kind" | "detail" | "name" | "environment">, environment: Environment): ImportItem {
  const n = environment.vars.filter((v) => v.key.trim() !== "").length;
  return { ...base, kind: "environment", name: environment.name, detail: plural(n, "variable"), environment };
}

function collectionItem(base: Omit<ImportItem, "kind" | "detail" | "name" | "collection">, collection: Collection): ImportItem {
  return { ...base, kind: "collection", name: collection.name, detail: plural(countRequests(collection.items), "request"), collection };
}

/** Reads one file's text, whatever it is, and lists what it holds. Never throws: problems come back in `error`. */
export function scanText(file: string, text: string, keyPrefix = file): ScannedFile {
  let n = 0;
  const key = () => `${keyPrefix}#${n++}`;
  const fail = (error: string): ScannedFile => ({ file, format: "", items: [], error });
  try {
    const trimmed = text.replace(/^﻿/, "");
    if (trimmed.trim() === "") return fail("The file is empty.");
    let data: unknown;
    let isJson = true;
    try {
      data = JSON.parse(trimmed);
    } catch {
      isJson = false;
    }
    const base = (format: string, origin: ImportOrigin, defaultChecked: boolean, warnings: string[]) => ({ key: key(), file, fileKey: keyPrefix, format, origin, defaultChecked, warnings });

    if (!isJson) {
      if (looksLikeBrunoEnvironment(trimmed)) {
        const { environment, warnings } = parseBrunoEnvironment(trimmed, envNameFromFile(file.replace(/\.bru$/i, "")));
        return { file, format: "Bruno environment", items: [envItem(base("Bruno environment", "file", true, warnings), environment)] };
      }
      if (looksLikeDotEnv(trimmed)) {
        const { environment, warnings } = parseDotEnv(trimmed, envNameFromFile(file));
        return { file, format: ".env file", items: [envItem(base(".env file", "file", true, warnings), environment)] };
      }
      if (/^\s*(openapi|swagger|type:\s*collection\.insomnia)/m.test(trimmed)) return fail("Insomnia 8+ YAML and OpenAPI files are not supported. In Insomnia, export as Insomnia v4 (JSON).");
      return fail("This is not a file REST Runner can import. It reads Postman, Insomnia (v4 JSON), Bruno, .env and REST Runner files.");
    }

    const obj = data as Record<string, unknown> | null;
    if (obj && typeof obj === "object" && obj.app === "rest-runner") {
      const ws = readRestRunnerFile(trimmed);
      const items: ImportItem[] = [];
      const b = (x: { projectId?: string } = {}) => {
        const project = ws.projects.find((p) => p.id === x.projectId);
        return { ...base("REST Runner file", "file", true, []), ...(ws.requests.length > 0 ? { requests: ws.requests } : {}), ...(project ? { project } : {}) };
      };
      for (const c of ws.collections) items.push(collectionItem(b(c), c));
      for (const e of ws.environments) items.push(envItem(b(), e));
      for (const s of ws.suites) items.push({ ...b(s), kind: "suite", name: s.name, detail: plural(s.cases.length, "test case"), suite: s });
      for (const f of ws.flows) items.push({ ...b(f), kind: "flow", name: f.name, detail: plural(f.nodes.length, "step"), flow: f, warnings: ["Imported flow schedules are off. Review and enable them in each flow."] });
      const share = obj.kind === "tools" ? readToolsShare(trimmed) : { needs: [], samples: [] };
      for (const t of ws.tools) {
        const needs = needsOfTool(t, share.needs);
        const sample = share.samples.find((x) => x.toolId === t.id);
        items.push({ ...b(t), kind: "tool", name: t.name, detail: plural(t.blocks.length, "block"), tool: t, ...(needs.length > 0 ? { needs } : {}), ...(sample ? { sample } : {}) });
      }
      // The other projects come with what is in them.
      const used = new Set(items.map((i) => i.project?.id));
      for (const p of ws.projects) if (!used.has(p.id)) items.push({ ...b({ projectId: p.id }), kind: "project", name: p.name, detail: "empty project" });
      const certs = Array.isArray(obj.certificates) ? obj.certificates : [];
      if (certs.length > 0) items.push({ ...b(), kind: "certificates", name: "Certificate rules", detail: plural(certs.length, "rule"), certificates: certs });
      if (items.length === 0) return fail("This REST Runner file has nothing to import.");
      if (ws.sheets?.length) for (const item of items) item.sheets = ws.sheets;
      return { file, format: "REST Runner file", items };
    }

    const postman = detectPostmanFile(data);
    if (postman === "collection") {
      const r = importPostmanCollection(data);
      const items = [collectionItem(base("Postman collection", "file", true, r.warnings), r.collection)];
      if (r.variables) {
        items.push(envItem(base("Postman collection", "embedded", false, []), { ...r.variables, name: `${r.collection.name} variables` }));
      }
      return { file, format: "Postman collection", items };
    }
    if (postman === "environment") {
      const r = importPostmanEnvironment(data);
      if (isPostmanGlobals(data)) {
        const name = typeof (data as { name?: unknown }).name === "string" && (data as { name: string }).name.trim() !== "" ? r.environment.name : "Postman globals";
        return { file, format: "Postman globals", items: [envItem(base("Postman globals", "globals", false, r.warnings), { ...r.environment, name })] };
      }
      return { file, format: "Postman environment", items: [envItem(base("Postman environment", "file", true, r.warnings), r.environment)] };
    }
    if (isInsomniaExport(data)) {
      const r = parseInsomnia(data);
      const items = [
        ...r.collections.map((c) => collectionItem(base("Insomnia export", "file", true, r.warnings), c)),
        ...r.environments.map((e) => envItem(base("Insomnia export", "file", true, []), e)),
      ];
      // Warnings belong to the export, so show them once, on the first item.
      for (const it of items.slice(1)) it.warnings = it.kind === "collection" ? [] : it.warnings;
      return { file, format: "Insomnia export", items };
    }
    if (isBrunoCollection(data)) {
      const r = parseBrunoCollection(data);
      const items = [
        ...r.collections.map((c) => collectionItem(base("Bruno collection", "file", true, r.warnings), c)),
        ...r.environments.map((e) => envItem(base("Bruno collection", "file", true, []), e)),
      ];
      return { file, format: "Bruno collection", items };
    }
    return fail("This JSON file is not a Postman, Insomnia, Bruno or REST Runner export.");
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
}

// ---- Choices and applying them ----------------------------------------------

export type Resolution = "merge" | "replace" | "keep-both";

/** What the user decided for one item in the review step. */
export interface ImportChoice {
  item: ImportItem;
  checked: boolean;
  name: string;
  /** Environments only. */
  isProduction: boolean;
  /** Environments only: mark variables named like token, key, secret or password as secret. */
  markSecrets: boolean;
  /** How to settle a name clash. Null until the user picks; unresolved clashes block the import. */
  resolution: Resolution | null;
  /** Tools only: which environment the tool needs variables in, and the values typed for the ones it lacks. */
  setup: ToolSetup;
}

/** Where a tool's needed variables go: an environment that exists, a new one, or none (the tool is imported as it is). */
export type ToolSetupTarget = { kind: "none" } | { kind: "existing"; envId: string } | { kind: "new"; name: string };

export interface ToolSetup {
  target: ToolSetupTarget;
  defaultEnvironmentId?: string;
  useImportedLock?: boolean;
  /** What was typed for a variable, by its name. A blank value sets nothing. */
  values: Record<string, string>;
}

export const NO_SETUP: ToolSetup = { target: { kind: "none" }, values: {} };

/** An environment that a REST Runner file marks as production stays marked, unless the user says otherwise. */
export function defaultChoice(item: ImportItem): ImportChoice {
  return { item, checked: item.defaultChecked, name: item.name, isProduction: item.environment?.isProduction === true, markSecrets: true, resolution: null, setup: NO_SETUP };
}

/** Prefill variable setup from the file's lock, or from the app selection. */
export function defaultToolSetup(item: ImportItem, environments: readonly Environment[], activeEnvId: string | null): ToolSetup {
  if (!item.needs?.length) return NO_SETUP;
  const lock = item.tool?.settings.environment;
  if (lock?.kind === "locked" && lock.environmentId === null) return NO_SETUP;
  const locked = lock?.kind === "locked" ? environments.find((e) => e.id === lock.environmentId) : undefined;
  const env = locked ?? environments.find((e) => e.id === activeEnvId);
  const setup: ToolSetup = env ? { target: { kind: "existing", envId: env.id }, defaultEnvironmentId: env.id, values: {} } : environments.length === 0 ? { target: { kind: "new", name: item.name }, values: {} } : NO_SETUP;
  return lock?.kind === "locked" ? { ...setup, useImportedLock: true } : setup;
}

/** The environment a setup points at, or undefined for none or for a new one. */
export function setupEnvironment(setup: ToolSetup, environments: readonly Environment[]): Environment | undefined {
  return setup.target.kind === "existing" ? environments.find((e) => e.id === (setup.target as { envId: string }).envId) : undefined;
}

/** The names a setup fills in: needed variables the environment lacks and a value was typed for. */
function filledNeeds(needs: readonly ToolNeed[], env: Environment | undefined, values: Record<string, string>): ToolNeed[] {
  return needs.filter((n) => !isDefinedIn(env, n.name) && (values[n.name] ?? "") !== "");
}

/**
 * Puts the typed values into the chosen environment (made new when asked) and returns the environments and the id the tool should use.
 * A variable the environment already has with a value is left alone. A secret goes in as a secret variable, so saving the
 * environment sends it to the keychain like any other. A variable nobody typed a value for is not added.
 */
export function applyToolSetup(environments: readonly Environment[], needs: readonly ToolNeed[], setup: ToolSetup): { environments: Environment[]; environmentId: string | null } {
  const { target } = setup;
  if (target.kind === "none") return { environments: [...environments], environmentId: null };
  const existing = target.kind === "existing" ? environments.find((e) => e.id === target.envId) : undefined;
  if (target.kind === "existing" && !existing) return { environments: [...environments], environmentId: null };
  const taken = new Set(environments.map((e) => norm(e.name)));
  const base: Environment = existing ?? { ...newEnvironment(uniqueName(target.kind === "new" && target.name.trim() ? target.name.trim() : "Imported", taken)), vars: [] };
  const vars = base.vars.filter((v) => v.key.trim() !== "" || base.vars.length === 1);
  for (const need of filledNeeds(needs, existing, setup.values)) {
    const value = setup.values[need.name];
    const at = vars.findIndex((v) => v.key.trim() === need.name);
    const secret = need.secret || looksSecret(need.name) ? { secret: true as const } : {};
    if (at >= 0) vars[at] = { ...vars[at], value, enabled: true, ...secret };
    else vars.push({ id: newId(), key: need.name, value, enabled: true, ...secret });
  }
  const next: Environment = { ...base, vars: vars.length > 0 ? vars : base.vars };
  return { environments: existing ? environments.map((e) => (e.id === next.id ? next : e)) : [...environments, next], environmentId: next.id };
}

/** The resolutions that make sense for a kind: suites and flows cannot be merged. */
export function resolutionsFor(kind: ImportKind): Resolution[] {
  return kind === "collection" || kind === "environment" ? ["merge", "replace", "keep-both"] : ["replace", "keep-both"];
}

const norm = (s: string) => s.trim().toLowerCase();

/** `name (2)`, `name (3)` ... the first not in `taken` (lower-case names). */
export function uniqueName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(norm(name))) return name;
  for (let i = 2; ; i++) {
    const candidate = `${name} (${i})`;
    if (!taken.has(norm(candidate))) return candidate;
  }
}

export interface ImportOutcome {
  workspace: Workspace;
  importedEnvironments: ReadonlyMap<string, Environment>;
  /** Item keys of the tools whose locked environment is not here, so they will follow the app. */
  unlocked: ReadonlySet<string>;
  /** For each choice, whether its name clashes with something already there (or imported earlier). */
  clashes: boolean[];
  /** Checked choices that clash and have no resolution yet. */
  unresolved: number;
  /** Human lines for the result summary. */
  lines: string[];
  /** Item and file warnings of what was imported, without repeats. */
  warnings: string[];
  /** Number of items added, merged into, replaced. */
  counts: { added: number; merged: number; replaced: number };
  /** Sample answers of imported tools, as the saved lookups they become. */
  samples: LookupRecord[];
  /** Cases that were here and lost their saved request to a replaced collection. Undo links them again. */
  settled: Settled[];
  /** Rows that came along, by the request they belong to now. */
  sheets: Map<string, FileSheet>;
  /** Requests that were here, in a collection that is replaced, and for which the file has no rows. Any rows they have go. */
  emptied: string[];
}

function mergeEnvironment(existing: Environment, incoming: Environment): Environment {
  const vars = existing.vars.filter((v) => v.key.trim() !== "" || existing.vars.length === 1);
  for (const v of incoming.vars) {
    if (v.key.trim() === "") continue;
    const i = vars.findIndex((x) => x.key.trim() === v.key.trim());
    if (i >= 0) {
      const old = vars[i];
      // A blank secret in the file (Bruno, Postman) must not wipe the value already here.
      const value = v.secret && v.value === "" ? old.value : v.value;
      vars[i] = { ...old, value, enabled: v.enabled, secret: old.secret || v.secret ? true : undefined };
      if (!vars[i].secret) delete vars[i].secret;
    } else vars.push({ ...v, id: newId() });
  }
  return { ...existing, vars: vars.length > 0 ? vars : existing.vars };
}

function keepBlankSecrets(incoming: Environment, existing: Environment): Environment {
  return {
    ...incoming,
    vars: incoming.vars.map((v) => {
      if (!v.secret || v.value !== "") return v;
      const mine = existing.vars.find((x) => x.key.trim() === v.key.trim() && x.key.trim() !== "");
      return mine?.secret || mine?.value ? { ...v, value: mine.value } : v;
    }),
  };
}

interface FileLanding {
  file: string;
  ids: FileIds;
  requests: ExportedRequest[];
  suites: Map<string, ImportedSuite>;
  flows: Map<string, Flow>;
  tools: Map<string, Tool>;
  /** The ids of the flows and tools here that were replaced. The others landed beside what is here. */
  replaced: Set<string>;
}

const landingUses = (f: FileLanding) => usesOf({ suites: [...f.suites.values()], flows: [...f.flows.values()], tools: [...f.tools.values()] });
const besideUses = (f: FileLanding) => usesOf({ flows: [...f.flows.values()].filter((x) => !f.replaced.has(x.id)), tools: [...f.tools.values()].filter((x) => !f.replaced.has(x.id)) }).sent;

function settleImport(current: Workspace, landed: Workspace, files: FileLanding[]): { workspace: Workspace; settled: Settled[]; lines: string[]; warnings: string[] } {
  const lines: string[] = [];
  const warnings: string[] = [];
  let { collections } = landed;
  for (const f of files) {
    if (f.requests.length === 0) continue;
    const others = files.filter((x) => x !== f).flatMap((x) => {
      const { sent, linked } = landingUses(x);
      return [...x.ids.requests.values(), ...[...sent, ...linked].map((id) => x.ids.requests.get(id) ?? id)];
    });
    const r = landCarried(collections, f.requests, landingUses(f), f.ids, new Set(others), besideUses(f));
    collections = r.collections;
    if (r.added > 0) lines.push(`Added ${plural(r.added, "request")} that came with "${f.file}".`);
    if (r.kept > 0) lines.push(describeKept(r.kept, `The test cases from "${f.file}"`));
    if (r.changed > 0) lines.push(`Updated ${plural(r.changed, "request")} that came with "${f.file}".`);
  }

  const { suites, settled } = settleLinks(current.collections, collections, landed.suites);
  const before = requestFinder(current.collections);
  const find = requestFinder(collections);
  const following = suites.flatMap((s) => s.cases).filter((c) => {
    if (c.request.kind !== "linked") return false;
    const [was, is] = [resolveCase(c, before), resolveCase(c, find)];
    return !was.blocked && !is.blocked && differingParts(was.request, is.request).length > 0;
  }).length;
  if (following > 0) lines.push(`${plural(following, "test case")} ${following === 1 ? "follows a request" : "follow requests"} that this import changed.`);
  if (settled.length > 0) lines.push(`${plural(settled.length, "test case")} kept ${settled.length === 1 ? "its" : "their"} own copy of a request that this import removed.`);

  const from = <K extends "suites" | "flows" | "tools">(list: K, id: string) => files.find((f) => f[list].has(id));
  return {
    workspace: {
      ...landed,
      collections,
      suites: suites.map((s) => {
        const f = from("suites", s.id);
        if (!f) return s;
        const suite = linkImportedSuite({ ...f.suites.get(s.id)!, id: s.id, name: s.name, projectId: s.projectId }, f.ids, find);
        const lost = suite.cases.filter((c) => resolveCase(c, find).blocked).length;
        if (lost > 0) warnings.push(`${plural(lost, "test case")} in "${s.name}" ${lost === 1 ? "uses a request that is" : "use requests that are"} not in the file.`);
        return suite;
      }),
      flows: landed.flows.map((x) => {
        const f = from("flows", x.id);
        return f ? linkImportedFlow(x, f.ids) : x;
      }),
      tools: landed.tools.map((x) => {
        const f = from("tools", x.id);
        return f ? linkImportedTool(x, f.ids) : x;
      }),
    },
    settled,
    lines,
    warnings,
  };
}

/**
 * Works out the result of an import without touching anything: the checked choices are applied, in
 * order, to a copy of `current`. A clash is a checked item whose (renamed) name matches an existing
 * item of the same kind, ignoring case, or an earlier checked item. A clash with no resolution is
 * left out and counted in `unresolved`; the caller must not commit until that is zero.
 *
 * What is new goes into the project that its file names: one that is here with that id or name, else a new one. Without one in the
 * file it goes into `open`. What is merged or replaced stays in its project here.
 */
export function computeImport(current: Workspace, choices: readonly ImportChoice[], open?: Project): ImportOutcome {
  let ws: Workspace = { projects: current.projects, collections: [...current.collections], environments: [...current.environments], suites: [...current.suites], flows: [...current.flows], tools: [...current.tools] };
  const clashes: boolean[] = [];
  const lines: string[] = [];
  const warnings: string[] = [];
  const samples: LookupRecord[] = [];
  // Resolve tool locks after import has assigned the final environment IDs.
  const environmentIds = new Map<string, string>();
  const imported: { id: string; choice: ImportChoice }[] = [];
  const counts = { added: 0, merged: 0, replaced: 0 };
  let unresolved = 0;
  // Links are settled once everything has landed. Until then an imported suite holds its place without cases.
  const files = new Map<string, FileLanding>();
  const landingOf = (item: ImportItem): FileLanding => {
    const key = item.fileKey ?? item.file;
    if (!files.has(key)) files.set(key, { file: item.file, ids: newFileIds(), requests: [], suites: new Map(), flows: new Map(), tools: new Map(), replaced: new Set() });
    const landing = files.get(key)!;
    if (item.requests) landing.requests = item.requests;
    return landing;
  };
  const projectLines: string[] = [];
  const homes = new Map<string, string>();
  const replacedCollections = new Set<string>();
  const importedCollections = new Map<string, { landing: FileLanding; source: Collection }[]>();
  let intoOpen = 0;
  /** The new item in its project. Without one the library store puts it into the open one. */
  const housed = <T extends { projectId?: string }>(x: T, { project, fileKey, file }: ImportItem): T => {
    const loose = withoutHome(x);
    const key = project && `${fileKey ?? file}\n${project.id}`;
    let home = key && homes.get(key);
    if (project && !home) {
      const { projects, landed, added } = landProject(ws.projects ?? [], project);
      ws = { ...ws, projects };
      home = landed?.id;
      if (added) projectLines.push(`Added project "${project.name}".`);
    }
    if (key && home) homes.set(key, home);
    if (!home) intoOpen += 1;
    return home ? { ...loose, projectId: home } : loose;
  };
  const warn = (w: string) => {
    if (!warnings.includes(w)) warnings.push(w);
  };

  for (const choice of choices) {
    const { item } = choice;
    if (!choice.checked || item.kind === "certificates") {
      clashes.push(false);
      continue;
    }
    const wanted = choice.name.trim() === "" ? item.name : choice.name.trim();
    if (item.kind === "project") {
      // A project here with its name is the same one, so there is no clash.
      clashes.push(false);
      const { projects, landed, added } = landProject(ws.projects ?? [], { id: item.project!.id, name: projectName(wanted) });
      ws = { ...ws, projects };
      if (added) counts.added += 1;
      if (landed) lines.push(added ? `Added project "${landed.name}".` : `Project "${landed.name}" is here already.`);
      else warn(`Project "${wanted}" was not added. There is room for ${MAX_PROJECTS} projects.`);
      continue;
    }
    const list = item.kind === "collection" ? ws.collections : item.kind === "environment" ? ws.environments : item.kind === "suite" ? ws.suites : item.kind === "tool" ? ws.tools : ws.flows;
    const names = new Set(list.map((x) => norm(x.name)));
    const clashing = list.find((x) => norm(x.name) === norm(wanted));
    clashes.push(!!clashing);
    if (clashing && choice.resolution === null) {
      unresolved += 1;
      continue;
    }
    const mode: Resolution | null = clashing ? choice.resolution : null;
    const finalName = mode === "keep-both" ? uniqueName(wanted, names) : mode ? clashing!.name : wanted;
    const label = `${item.kind} "${finalName}"`;
    for (const w of item.warnings) warn(w);

    if (item.kind === "environment") {
      let env: Environment = { ...structuredClone(item.environment!), name: finalName };
      if (choice.markSecrets) env = markSecretLooking(env);
      const prod = choice.isProduction;
      const idTaken = ws.environments.some((e) => e.id === env.id);
      if (mode === "merge") {
        const merged = mergeEnvironment(clashing as Environment, env);
        const next = { ...merged, isProduction: merged.isProduction || prod };
        ws = { ...ws, environments: ws.environments.map((e) => (e.id === merged.id ? next : e)) };
        environmentIds.set(item.environment!.id, next.id);
        counts.merged += 1;
        lines.push(`Merged variables into environment "${next.name}".`);
      } else if (mode === "replace") {
        const old = clashing as Environment;
        const next: Environment = { ...keepBlankSecrets(env, old), id: old.id, name: old.name, color: old.color, isProduction: old.isProduction || prod };
        ws = { ...ws, environments: ws.environments.map((e) => (e.id === old.id ? next : e)) };
        environmentIds.set(item.environment!.id, next.id);
        counts.replaced += 1;
        lines.push(`Replaced ${label}.`);
      } else {
        const next: Environment = { ...env, id: mode === "keep-both" || idTaken ? newId() : env.id, color: env.color ?? defaultEnvColor(finalName), isProduction: prod };
        ws = { ...ws, environments: [...ws.environments, next] };
        environmentIds.set(item.environment!.id, next.id);
        counts.added += 1;
        lines.push(`Added ${label}${prod ? " (production)" : ""}.`);
      }
      if (prod && item.environment!.isProduction) lines.push(`"${finalName}" keeps its production mark from the file.`);
    } else if (item.kind === "collection") {
      const col = item.collection!;
      const { ids } = landingOf(item);
      const old = clashing as Collection | undefined;
      const used = idsIn(mode === "replace" ? ws.collections.filter((c) => c !== old) : ws.collections);
      if (mode === "merge") {
        ws = { ...ws, collections: ws.collections.map((c) => (c === old ? { ...c, items: mergeNodes(c.items, col.items, used, ids) } : c)) };
        counts.merged += 1;
        lines.push(`Merged requests into collection "${finalName}".`);
      } else if (mode === "replace") {
        for (const earlier of importedCollections.get(old!.id) ?? []) {
          if (earlier.landing === landingOf(item)) continue;
          earlier.landing.requests.push(...requestsForFile(idsIn([earlier.source]), [earlier.source]));
          const removed = idsIn([old!]);
          for (const [source, target] of earlier.landing.ids.requests) {
            if (removed.has(target)) earlier.landing.ids.requests.delete(source);
          }
        }
        ws = { ...ws, collections: ws.collections.map((c) => (c === old ? { ...c, items: landNodes(col.items, used, ids) } : c)) };
        replacedCollections.add(old!.id);
        counts.replaced += 1;
        lines.push(`Replaced ${label}.`);
      } else {
        const fresh = mode === "keep-both";
        const next: Collection = { ...col, id: fresh || used.has(col.id) ? newId() : col.id, name: finalName, items: landNodes(col.items, used, ids, fresh) };
        const housedNext = housed(next, item);
        ws = { ...ws, collections: [...ws.collections, housedNext] };
        counts.added += 1;
        lines.push(`Added ${label} (${plural(countRequests(next.items), "request")}).`);
      }
      const landedCollection = ws.collections.find((c) => norm(c.name) === norm(finalName));
      if (landedCollection) {
        const previous = mode === "merge" ? importedCollections.get(landedCollection.id) ?? [] : [];
        importedCollections.set(landedCollection.id, [...previous, { landing: landingOf(item), source: col }]);
      }
    } else if (item.kind === "suite") {
      const suite: SavedSuite = { ...item.suite!, name: finalName, cases: [] };
      const landing = landingOf(item);
      if (mode === "replace") {
        suite.id = clashing!.id;
        ws = { ...ws, suites: ws.suites.map((s) => (s.id === suite.id ? suite : s)) };
        counts.replaced += 1;
        lines.push(`Replaced ${label}.`);
      } else {
        if (mode === "keep-both" || ws.suites.some((s) => s.id === suite.id)) suite.id = newId();
        const housedSuite = housed(suite, item);
        ws = { ...ws, suites: [...ws.suites, housedSuite] };
        counts.added += 1;
        lines.push(`Added ${label}.`);
      }
      landing.ids.suites.set(item.suite!.id, suite.id);
      for (const f of files.values()) f.suites.delete(suite.id);
      landing.suites.set(suite.id, item.suite!);
    } else if (item.kind === "tool") {
      let tool = { ...item.tool!, name: finalName };
      if (mode === "replace") {
        const old = clashing as Tool;
        tool = { ...tool, id: old.id, name: old.name };
        ws = { ...ws, tools: ws.tools.map((t) => (t.id === old.id ? tool : t)) };
        imported.push({ id: tool.id, choice });
        counts.replaced += 1;
        lines.push(`Replaced ${label}.`);
      } else {
        const idTaken = ws.tools.some((t) => t.id === tool.id);
        tool = { ...tool, id: mode === "keep-both" || idTaken ? newId() : tool.id };
        const housedTool = housed(tool, item);
        ws = { ...ws, tools: [...ws.tools, housedTool] };
        imported.push({ id: tool.id, choice });
        counts.added += 1;
        lines.push(`Added ${label}.`);
      }
      for (const f of files.values()) f.tools.delete(tool.id);
      const landing = landingOf(item);
      landing.tools.set(tool.id, tool);
      if (mode === "replace") landing.replaced.add(tool.id);
      if (item.sample && tool.settings.keepHistory) {
        samples.push(sampleLookup(item.sample, tool.id, tool.name));
        lines.push(`Kept the sample answers of "${tool.name}" as a saved lookup.`);
      }
    } else {
      const flow = { ...item.flow!, name: finalName };
      if (mode === "replace") {
        flow.id = clashing!.id;
        ws = { ...ws, flows: ws.flows.map((f) => (f.id === flow.id ? flow : f)) };
        counts.replaced += 1;
        lines.push(`Replaced ${label}.`);
      } else {
        if (mode === "keep-both" || ws.flows.some((f) => f.id === flow.id)) flow.id = newId();
        const housedFlow = housed(flow, item);
        ws = { ...ws, flows: [...ws.flows, housedFlow] };
        counts.added += 1;
        lines.push(`Added ${label}.`);
      }
      for (const f of files.values()) f.flows.delete(flow.id);
      const landing = landingOf(item);
      landing.flows.set(flow.id, flow);
      if (mode === "replace") landing.replaced.add(flow.id);
    }
  }
  lines.push(...projectLines);
  if (open && intoOpen > 0) lines.push(`Put ${plural(intoOpen, "new item")} into the project that is open, "${open.name}".`);
  const linked = settleImport(current, ws, [...files.values()]);
  ws = linked.workspace;
  lines.push(...linked.lines);
  linked.warnings.forEach(warn);
  const importedEnvironments = new Map<string, Environment>();
  for (const [source, id] of environmentIds) {
    const env = ws.environments.find((e) => e.id === id);
    if (env) importedEnvironments.set(source, env);
  }
  const toolLocks = new Map<string, string | null>();
  const unlocked = new Set<string>();
  for (const { id, choice } of imported) {
    let chosen: string | null = null;
    if (choice.item.needs?.length) {
      const lock = choice.item.tool?.settings.environment;
      const incoming = lock?.kind === "locked" && lock.environmentId !== null ? importedEnvironments.get(lock.environmentId) : undefined;
      const setup = choice.setup.useImportedLock && incoming
        ? { ...choice.setup, target: { kind: "existing" as const, envId: incoming.id }, defaultEnvironmentId: incoming.id }
        : choice.setup;
      const applied = applyToolSetup(ws.environments, choice.item.needs, setup);
      ws = { ...ws, environments: applied.environments };
      if (applied.environmentId !== setup.defaultEnvironmentId || (incoming && setup.useImportedLock === false)) chosen = applied.environmentId;
    }
    toolLocks.set(id, chosen);
    const arrived = ws.tools.find((t) => t.id === id)!;
    if (chosen === null && arriveTool(arrived, ws.environments, environmentIds).settings.environment.kind !== arrived.settings.environment.kind) {
      unlocked.add(choice.item.key);
      warn(lostLockNote(arrived.name));
    }
  }
  ws = {
    ...ws,
    tools: ws.tools.map((t) => {
      const chosen = toolLocks.get(t.id);
      if (chosen === undefined) return t;
      return chosen === null ? arriveTool(t, ws.environments, environmentIds) : { ...t, settings: { ...t.settings, environment: { kind: "locked", environmentId: chosen } } };
    }),
  };
  const sheets = landedRows(ws.collections, choices, files);
  const rows = describeLanded([...sheets].map(([id, s]) => [requestFinder(ws.collections)(id)!.name, s]));
  lines.push(...rows.lines);
  rows.warnings.forEach(warn);
  const wasHere = new Set(listRequests(current.collections).map((r) => r.request.id));
  const emptied = listRequests(ws.collections.filter((c) => replacedCollections.has(c.id))).flatMap(({ request: { id } }) => (wasHere.has(id) && !sheets.has(id) ? [id] : []));
  return { workspace: ws, importedEnvironments, unlocked, clashes, unresolved, lines, warnings, counts, samples, settled: linked.settled, sheets, emptied };
}

/** Rows go with their request, wherever its collection landed. */
function landedRows(collections: Collection[], choices: readonly ImportChoice[], files: ReadonlyMap<string, FileLanding>): Map<string, FileSheet> {
  const here = new Set(listRequests(collections).map((r) => r.request.id));
  const out = new Map<string, FileSheet>();
  for (const [key, { ids }] of files) {
    const sheets = choices.find(({ item }) => (item.fileKey ?? item.file) === key)?.item.sheets ?? [];
    for (const [id, sheet] of landedSheets(sheets, ids)) if (here.has(id)) out.set(id, sheet);
  }
  return out;
}

/** Sets the same resolution on every checked, clashing item that has none (the "apply to all clashes" shortcut). */
export function applyToAllClashes(choices: readonly ImportChoice[], clashes: readonly boolean[], resolution: Resolution): ImportChoice[] {
  return choices.map((c, i) => (c.checked && clashes[i] && resolutionsFor(c.item.kind).includes(resolution) ? { ...c, resolution } : c));
}

/** True when the Import button may be pressed: something is checked and no clash is waiting for an answer. */
export function canImport(choices: readonly ImportChoice[], outcome: ImportOutcome): boolean {
  return outcome.unresolved === 0 && choices.some((c) => c.checked);
}
