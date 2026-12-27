import { DENSITY_PREFS, type DensityPref } from "./density";
import type { ThemePref } from "./theme";
import { CURL_COMMAND_ID, IMPORT_COMMAND_ID, UPDATES_COMMAND_ID, type QuickItem } from "./quickOpen";
import { PAGE_LABELS, type Page } from "./pages";
import { shortcutKeys } from "./shortcuts";

/**
 * The command registry behind the command palette (Ctrl/Cmd + K). A command is plain data plus
 * `enabled` and `run`. Filtering and ranking are pure and live in quickOpen.ts (searchQuickOpen).
 *
 * To add a command: add an entry in `buildCommands`, or have the feature build its own `Command`
 * and append it to the list Root passes to the palette. Give it a `shortcut` only if the key really
 * exists, and add that key to shortcuts.ts first.
 */

export type CommandGroup = "Go to" | "Library" | "Environment" | "View" | "App";

/** Things a command asks the app to do. Root implements these; tests pass fakes. */
export interface CommandActions {
  setPage: (page: Page) => void;
  /** Work of the Library page. */
  library: (action: LibraryAction) => void;
  setEnvironment: (id: string | null) => void;
  editEnvironments: () => void;
  toggleVariables: () => void;
  openCertificates: () => void;
  openAbout: () => void;
  openImport: () => void;
  openShortcuts: () => void;
  setTheme: (pref: ThemePref) => void;
  setDensity: (pref: DensityPref) => void;
}

export type LibraryAction =
  | { type: "send" }
  | { type: "open-rows" }
  | { type: "new"; what: "request" | "collection" | "suite" | "flow" | "tool" | "project" }
  | { type: "export-workspace" }
  | { type: "clear-history" }
  | { type: "import-curl" };

export interface CommandCtx {
  page: Page;
  /** A request is on screen in the Library. */
  showsRequest: boolean;
  environments: { id: string; name: string }[];
  activeEnvId: string | null;
  theme: ThemePref;
  density: DensityPref;
  actions: CommandActions;
}

/** What `run` may return: keep the palette open with this text typed in (a "submenu"). */
export type CommandResult = { query: string } | void;

export interface Command {
  id: string;
  title: string;
  /** Extra words that find it, space separated. */
  keywords: string;
  /** Keys shown at the right, e.g. "Mod+Enter". Use `shortcutKeys` so it matches shortcuts.ts. */
  shortcut?: string;
  group: CommandGroup;
  /** Shown muted after the title ("Current", ...). */
  detail?: string;
  enabled: (ctx: CommandCtx) => boolean;
  run: (ctx: CommandCtx) => CommandResult;
}

export { CURL_COMMAND_ID, IMPORT_COMMAND_ID, UPDATES_COMMAND_ID };
export const SHORTCUTS_COMMAND_ID = "keyboard-shortcuts";
/** Typed into the palette by "Switch environment…" so the environments are listed. */
export const ENV_MENU_QUERY = ">Environment: ";

const always = () => true;
const onRequest = (ctx: CommandCtx) => ctx.page === "library" && ctx.showsRequest;

const THEME_LABELS: Record<ThemePref, string> = { system: "System", light: "Light", dark: "Dark" };

const DENSITY_LABELS: Record<DensityPref, string> = { compact: "Compact", default: "Default", comfortable: "Comfortable", larger: "Larger" };

export function buildCommands(ctx: Pick<CommandCtx, "environments" | "activeEnvId" | "theme" | "density">): Command[] {
  const goTo = (page: Page): Command => ({
    id: `go-${page}`,
    title: `Go to ${PAGE_LABELS[page]}`,
    keywords: page === "library" ? "switch go page requests suites testing flows tools collections" : "switch go page runs history results reports",
    shortcut: shortcutKeys(`page-${page}`),
    group: "Go to",
    enabled: (c) => c.page !== page,
    run: (c) => c.actions.setPage(page),
  });
  const make = (what: Extract<LibraryAction, { type: "new" }>["what"], keywords: string, shortcut?: string): Command => ({
    id: `new-${what}`,
    title: `New ${what}`,
    keywords: `new create ${keywords}`,
    shortcut,
    group: "Library",
    enabled: always,
    run: (c) => c.actions.library({ type: "new", what }),
  });

  const activeKnown = ctx.environments.some((e) => e.id === ctx.activeEnvId);
  const envs: { id: string | null; name: string }[] = ctx.environments.length
    ? [{ id: null, name: "None" }, ...ctx.environments.map((e) => ({ id: e.id, name: e.name || "(unnamed)" }))]
    : [];

  return [
    goTo("library"),
    goTo("runs"),
    { id: "send", title: "Send request", keywords: "run request send", shortcut: shortcutKeys("send"), group: "Library", enabled: onRequest, run: (c) => c.actions.library({ type: "send" }) },
    { id: "run-csv", title: "Add rows or a CSV…", keywords: "batch csv sheet data run with", group: "Library", enabled: onRequest, run: (c) => c.actions.library({ type: "open-rows" }) },
    make("request", "tab untitled", shortcutKeys("new-request")),
    make("collection", "folder"),
    make("suite", "test tests testing"),
    make("flow", "chain canvas steps"),
    make("tool", "lookup page"),
    make("project", "group"),
    { id: IMPORT_COMMAND_ID, title: "Import…", keywords: "import postman insomnia bruno env dotenv file collection environment open drop", group: "Library", enabled: always, run: (c) => c.actions.openImport() },
    { id: CURL_COMMAND_ID, title: "Import from cURL…", keywords: "curl paste import command", group: "Library", enabled: always, run: (c) => c.actions.library({ type: "import-curl" }) },
    { id: "export-workspace", title: "Export workspace…", keywords: "export save backup download file", group: "Library", enabled: always, run: (c) => c.actions.library({ type: "export-workspace" }) },
    { id: "clear-history", title: "Clear history", keywords: "clear history delete remove sent", group: "Library", enabled: always, run: (c) => c.actions.library({ type: "clear-history" }) },
    { id: "edit-environments", title: "Edit environments…", keywords: "env environment variables add new manage", group: "Environment", enabled: always, run: (c) => c.actions.editEnvironments() },
    ...(envs.length > 0
      ? [{ id: "switch-environment", title: "Switch environment…", keywords: "env environment change pick", group: "Environment", enabled: always, run: () => ({ query: ENV_MENU_QUERY }) } satisfies Command]
      : []),
    ...envs.map(
      (e): Command => ({
        id: `env:${e.id ?? "none"}`,
        title: `Environment: ${e.name}`,
        keywords: "env environment switch",
        group: "Environment",
        detail: e.id === ctx.activeEnvId || (e.id === null && !activeKnown) ? "Current" : undefined,
        enabled: always,
        run: (c) => c.actions.setEnvironment(e.id),
      }),
    ),
    { id: "toggle-variables", title: "Toggle Variables panel", keywords: "variables panel side sidebar vars", group: "View", enabled: always, run: (c) => c.actions.toggleVariables() },
    { id: "open-certificates", title: "Open Certificates", keywords: "certificates tls mtls client cert panel", group: "View", enabled: always, run: (c) => c.actions.openCertificates() },
    ...(["system", "light", "dark"] as ThemePref[]).map(
      (pref): Command => ({
        id: `theme:${pref}`,
        title: `Appearance: ${THEME_LABELS[pref]}`,
        keywords: "appearance theme dark light system color mode",
        group: "View",
        detail: ctx.theme === pref ? "Current" : undefined,
        enabled: always,
        run: (c) => c.actions.setTheme(pref),
      }),
    ),
    ...DENSITY_PREFS.map(
      (pref): Command => ({
        id: `density:${pref}`,
        title: `Display density: ${DENSITY_LABELS[pref]}`,
        keywords: "display density compact comfortable spacing size text rows",
        group: "View",
        detail: ctx.density === pref ? "Current" : undefined,
        enabled: always,
        run: (c) => c.actions.setDensity(pref),
      }),
    ),
    { id: SHORTCUTS_COMMAND_ID, title: "Keyboard shortcuts", keywords: "keys hotkeys help cheat sheet shortcuts", shortcut: shortcutKeys("keyboard-shortcuts"), group: "App", enabled: always, run: (c) => c.actions.openShortcuts() },
    { id: UPDATES_COMMAND_ID, title: "Settings and about…", keywords: "settings preferences about update upgrade version release check for updates", shortcut: shortcutKeys("settings"), group: "App", enabled: always, run: (c) => c.actions.openAbout() },
  ];
}

/** Palette rows for the enabled commands, in registry order. The item `id` is the command id. */
export function commandItems(commands: Command[], ctx: CommandCtx): QuickItem[] {
  return commands
    .filter((c) => c.enabled(ctx))
    .map((c) => ({ kind: "command" as const, id: c.id, title: c.title, detail: c.detail ?? "", keywords: c.keywords, shortcut: c.shortcut }));
}
