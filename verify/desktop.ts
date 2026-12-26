// The Windows desktop app for a check: its title bar, its keychain and notices that stay up. Native calls are stubbed.
import type { Page } from "@playwright/test";
import type { Flow } from "../src/lib/flows/types";
import type { Tool } from "../src/lib/tools/types";
import { assertion, collections, environments, request, saved, suite, testCase, type Seed } from "./data";

export interface Desktop {
  /** Secret values by environment id, then variable id. */
  keychain?: Record<string, Record<string, string>>;
  /** Whether reading the keychain works, waits for `__finishReads()`, or fails until then. */
  reads?: "work" | "wait" | "fail";
}

/** Call before `app.open`. Native calls are listed in `window.__calls` and the keychain is `window.__keychain`. */
export const asWindows = (page: Page, { keychain = {}, reads = "work" }: Desktop = {}) =>
  page.addInitScript(
    ({ keychain, reads }) => {
      const w = window as unknown as Record<string, any>;
      Object.defineProperty(Navigator.prototype, "platform", { get: () => "Win32" });
      const data = new Map(Object.entries(keychain).map(([id, vars]) => [id, JSON.stringify(vars)]));
      w.__keychain = data;
      w.__calls = [];
      const waiting: (() => void)[] = [];
      w.__finishReads = () => {
        reads = "work";
        waiting.splice(0).forEach((go) => go());
      };
      let next = 1;
      w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      w.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
        transformCallback: () => next++,
        unregisterCallback() {},
        convertFileSrc: (p: string) => p,
        async invoke(cmd: string, args: any) {
          w.__calls.push(cmd);
          if (cmd === "plugin:event|listen") return args.handler;
          if (cmd === "plugin:app|version") return "0.3.10";
          if (cmd === "secrets_available" && reads === "fail") throw "The keychain is locked.";
          if (cmd === "secrets_available" && reads === "wait") return new Promise<void>((go) => waiting.push(go));
          if (cmd === "secrets_list_envs") return [...data.keys()];
          if (cmd === "secrets_read_env") return data.get(args.envId) ?? null;
          if (cmd === "secrets_write_env") return void data.set(args.envId, args.json);
          if (cmd === "secrets_delete_env") return void data.delete(args.envId);
          if (cmd.startsWith("plugin:window|is_")) return false;
          return null;
        },
      };
    },
    { keychain, reads },
  );

/** Notices do not run out from here on, as while the window is hidden. */
export const holdNotices = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(Document.prototype, "visibilityState", { get: () => "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });

const flow: Flow = {
  id: "nightly",
  name: "Nightly checks",
  description: "",
  nodes: [
    { id: "start", type: "start", position: { x: 80, y: 160 } },
    { id: "list", type: "run-request", position: { x: 340, y: 160 }, requestId: "list-people", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
  ],
  edges: [{ id: "e", source: "start", sourceHandle: "next", target: "list" }],
};
const tool: Tool = {
  id: "person",
  name: "Look up a person",
  description: "",
  inputs: [{ name: "id", label: "Person ID", kind: "text", default: "7" }],
  calls: [
    { id: "c1", name: "Person", requestId: "get-person", mappings: { id: { input: "id" } }, write: false },
    { id: "c2", name: "Add", requestId: "add-person", mappings: {}, write: true },
  ],
  blocks: [
    { id: "b1", type: "fields", title: "Person", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, span: 6, callId: "c1" },
    { id: "b2", type: "action", title: "Add person", fields: [], text: "This adds a person.", row: 1, span: 6, callId: "c2" },
  ],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
};

/** Something open in every section, a secret, and a "Spare request" to delete. `name` goes into every name in the title bar. */
export const everySection = (extra: Seed = {}, name = (text: string) => text): Seed => ({
  collections: [{ ...collections[0], name: name(collections[0].name), items: [...collections[0].items, saved(request("spare", "{{baseUrl}}/spare", { name: name("Spare request") }))] }],
  suites: [suite("smoke", name("Smoke checks"), [testCase("one", "List people", "{{baseUrl}}/people", [assertion("a", "status", "", "eq", "200")])])],
  flows: [{ ...flow, name: name(flow.name) }],
  tools: [{ ...tool, name: name(tool.name) }],
  environments: [{ ...environments[0], name: name(environments[0].name), vars: [...environments[0].vars, { id: "key", key: "apiKey", value: "demo-secret-value", enabled: true, secret: true }] }, environments[1]],
  ...extra,
  more: { "flow-open": "nightly", "test-open-suite": "smoke", "tool-open": "person", ...extra.more },
});
