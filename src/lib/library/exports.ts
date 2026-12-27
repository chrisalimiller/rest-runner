import { loadCollections } from "../collections";
import { loadEnvironments } from "../environments";
import { toFlowsFile } from "../flows/flowFile";
import type { Flow } from "../flows/types";
import { saveTextFile } from "../saveFile";
import { storedSecrets } from "../secrets";
import { toSuitesFile } from "../testing/suiteFile";
import type { SavedSuite } from "../testing/types";
import { listLookups } from "../tools/lookupStore";
import { toToolsFile } from "../tools/toolsFile";
import { buildSamples } from "../tools/toolsShare";
import type { Tool } from "../tools/types";
import { libraryStore } from "./libraryStore";

/** Each writes a file and returns what to tell the person, or null when they closed the dialog. They never throw. */

const fileNameOf = (name: string, fallback: string) => name.replace(/[\\/:*?"<>|]+/g, " ").trim() || fallback;

async function write(name: string, content: () => Promise<{ text: string; note?: string }>, what: string): Promise<string | null> {
  try {
    const { text, note = "" } = await content();
    const result = await saveTextFile(name, text, what, "json");
    if (!result.saved) return null;
    return result.path ? `Exported to ${result.path}${note}` : `Export downloaded${note}.`;
  } catch (e) {
    return `Could not export: ${e instanceof Error ? e.message : String(e)}`;
  }
}

export const exportSuites = (list: SavedSuite[]) =>
  write(list.length === 1 ? `${fileNameOf(list[0].name, "suite")}.suite.json` : "rest-runner-test-suites.json", async () => ({ text: toSuitesFile(list, libraryStore.get().collections) }), "REST Runner test suites");

// Collections are read as stored: an answer there is masked with the secrets known when it was saved, also one that was replaced since.
export const exportFlows = (list: Flow[]) =>
  write(list.length === 1 ? `${fileNameOf(list[0].name, "flow")}.flow.json` : "rest-runner-flows.json", async () => ({ text: toFlowsFile(list, libraryStore.get().suites, loadCollections()) }), "REST Runner flows");

/** Writes the saved tools with the saved requests they use. Unsaved Build edits are not in the file. */
export const exportTools = (list: Tool[], withSamples = false) =>
  write(
    list.length === 1 ? `${fileNameOf(list[0].name, "tool")}.tool.json` : "rest-runner-tools.json",
    async () => {
      const collections = loadCollections();
      const environments = loadEnvironments();
      if (!withSamples) return { text: toToolsFile(list, collections, { environments }) };
      const lookups = Object.fromEntries(await Promise.all(list.map(async (t) => [t.id, await listLookups(t.id)] as const)));
      const { samples, omitted } = buildSamples(list, lookups, storedSecrets(), collections);
      const left = omitted.length;
      const note = samples.length ? ` with sample answers${left ? ` (${left} answers left out)` : ""}` : left ? ": saved answers could not be shared" : ": no successful saved answers to include";
      return { text: toToolsFile(list, collections, { environments, samples }), note };
    },
    "REST Runner tools",
  );
