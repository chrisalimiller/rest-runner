// What every check uses: a private browser session with seeded data, and a fake API. See README.md.
import { chromium, expect, test as base, type BrowserContext, type Locator, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { API, storage, type Seed } from "./data";
import { takeTurn } from "./lib/client.mjs";

export { expect };
export * from "./data";

const APP = `http://127.0.0.1:${process.env.RR_VERIFY_PORT ?? 47631}`;

export interface Reply {
  status?: number;
  json?: unknown;
  body?: string;
  headers?: Record<string, string>;
  /** Waits this long before answering, to look at a run in progress. */
  delayMs?: number;
}

/** The API at http://api.example.test. Nothing leaves the computer. */
export class Api {
  /** Every request the app sent, in order, such as "GET /local/people/1". */
  readonly calls: string[] = [];
  readonly bodies: (string | null)[] = [];
  private replies = new Map<string, Reply | (() => Reply)>();

  /** Answers `call`, such as "GET /local/people/1" (the query is not compared). Anything else gets a 404. */
  on(call: string, reply: Reply | (() => Reply)) {
    this.replies.set(call, reply);
  }
  reply(method: string, url: URL, body: string | null): Reply {
    this.calls.push(`${method} ${url.pathname}${url.search}`);
    this.bodies.push(body);
    const found = this.replies.get(`${method} ${url.pathname}`);
    return typeof found === "function" ? found() : (found ?? { status: 404, json: { error: "The check has no reply for this call" } });
  }
}

/** The app in one browser session. */
export class App {
  /** The tab of each kind that was on screen last. */
  private readonly lastTab = new Map<string, string>();
  constructor(
    readonly page: Page,
    private readonly shots: string,
    private readonly build: string,
  ) {}

  /** The top bar and the page on screen, without the side panels, the status bar and the dialogs of the window. */
  get root() {
    return this.page.locator(".root-sections");
  }
  /** The tree of saved items at the left of the Library. */
  get sidebar() {
    return this.page.getByRole("complementary", { name: "Library" });
  }
  /** Replaces what is stored, then starts the app. */
  async open(seed: Seed = {}) {
    await this.page.goto(`${APP}/__rr/blank`);
    await this.page.evaluate((items) => {
      localStorage.clear();
      for (const [key, value] of Object.entries(items)) localStorage.setItem(key, JSON.stringify(value));
    }, storage(seed));
    await this.start();
  }
  /** Starts the app on what is already stored. */
  async start() {
    await this.page.goto(`${APP}/`);
    await expect(this.root).toBeVisible();
  }
  async goTo(name: "Library" | "Runs") {
    await this.page.getByRole("navigation", { name: "Pages" }).getByRole("button", { name: new RegExp(`^${name}`) }).click();
  }
  /** The tab of a request, a suite, a flow or a tool in the Library: the one that was on screen last, else one that is open, else the first saved one. */
  async section(name: "Requests" | "Testing" | "Flows" | "Tools") {
    await this.goTo("Library");
    const tabs = this.page.getByRole("tablist", { name: "Open tabs" });
    const kindOf = (id: string) => (id.includes(":") ? id.split(":")[0] : "request");
    const here = (await tabs.count()) > 0 ? await tabs.locator('[data-tab-id]:has([aria-selected="true"]), [data-tab-id][aria-selected="true"]').first().getAttribute("data-tab-id") : null;
    if (here) this.lastTab.set(kindOf(here), here);
    const kind = { Requests: "request", Testing: "suite", Flows: "flow", Tools: "tool" }[name];
    const editors = { request: ".requests-main", suite: ".testing-mode", flow: ".flows-layout", tool: ".tools-layout" };
    const editor = this.page.locator(editors[kind as keyof typeof editors]);
    // One of them is always there, once the page is.
    await expect(this.page.locator(Object.values(editors).join(", ")).filter({ visible: true }).first()).toBeVisible();
    if (await editor.first().isVisible()) return;
    // In a narrow window the open sidebar lies over the tabs.
    const scrim = this.page.locator(".side-scrim");
    if (await scrim.isVisible()) {
      await this.page.keyboard.press("Control+b");
      await expect(scrim).toHaveCount(0);
    }
    const last = tabs.locator(`[data-tab-id="${this.lastTab.get(kind)}"]`);
    const tab = (await last.count()) > 0 ? last : tabs.locator(kind === "request" ? '[data-tab-id]:not([data-tab-id*=":"])' : `[data-tab-id^="${kind}:"]`).first();
    if ((await tabs.count()) > 0 && (await tab.count()) > 0) await tab.click();
    else if (kind === "request") await this.page.keyboard.press("Control+t");
    else {
      const shown = await this.sidebar.isVisible();
      await this.showSidebar();
      const row = this.sidebar.locator(`[data-kind="${kind}"] .tree-main`).first();
      // Nothing of this kind is saved. Checks that only want to leave the editor get the other page.
      if ((await row.count()) === 0) {
        if (!shown) await this.page.keyboard.press("Control+b");
        return this.goTo("Runs");
      }
      await row.click();
    }
    await expect(editor.first()).toBeVisible();
  }
  async showSidebar() {
    await this.goTo("Library");
    if (!(await this.sidebar.isVisible())) await this.page.keyboard.press("Control+b");
    await expect(this.sidebar).toBeVisible();
  }
  /** Opens a saved item with a click on its row in the sidebar. */
  async openItem(name: string | RegExp) {
    await this.showSidebar();
    await this.sidebar.locator(".tree-main").filter({ hasText: name }).first().click();
  }
  /** Imports a file with the button of the sidebar and what the dialog suggests. Returns the dialog, which shows the summary. */
  async importFile(name: string, content: object) {
    await this.showSidebar();
    await this.sidebar.getByRole("button", { name: "Import", exact: true }).click();
    const dialog = this.page.getByRole("dialog", { name: "Import" });
    await dialog.locator("input[type=file]").setInputFiles({ name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(content)) });
    await dialog.getByRole("button", { name: "Review" }).click();
    await dialog.getByRole("button", { name: /^Import \d/ }).click();
    await expect(dialog.getByRole("heading", { name: "Import finished" })).toBeVisible();
    return dialog;
  }
  /** The sent requests in Quick open: the newest six, or the best six for `query`. Esc closes it. */
  async history(query = "") {
    const search = this.page.getByRole("dialog", { name: "Quick open" }).getByRole("combobox", { name: "Search" });
    if (!(await search.isVisible())) await this.page.keyboard.press("Control+k");
    await search.fill(query);
    return this.page.getByRole("group", { name: "History" }).getByRole("option");
  }
  /** The saved runs of the suite or flow on screen, in the list of "Earlier runs". Esc closes it. */
  async earlierRuns() {
    const list = this.root.getByRole("dialog", { name: "Earlier runs" });
    if (!(await list.isVisible())) await this.root.getByRole("button", { name: "Earlier runs" }).click();
    await expect(list).toBeVisible();
    return list.locator(".run-row");
  }
  /** Runs a command from Quick open. */
  async command(name: string) {
    await this.page.keyboard.press("Control+k");
    await this.page.keyboard.insertText(`>${name}`);
    await this.page.getByRole("option", { name }).first().click();
  }
  /**
   * Copies `text` and pastes it over [from, to] of a text box with the keyboard, as a person does. All checks share one
   * clipboard, so text that another check copied in between is refused, and the paste is done again.
   */
  async paste(field: Locator, text: string, from: number, to = from) {
    const { page } = this;
    for (;;) {
      await page.evaluate((t) => {
        const box = document.body.appendChild(Object.assign(document.createElement("textarea"), { id: "copy-from", value: t }));
        box.focus();
        box.select();
      }, text);
      await page.keyboard.press("Control+c");
      await page.evaluate((mine) => {
        document.getElementById("copy-from")!.remove();
        const check = (e: ClipboardEvent) => {
          const ok = e.clipboardData!.getData("text/plain").replaceAll("\r\n", "\n") === mine;
          document.documentElement.dataset.pasted = String(ok);
          if (ok) return;
          e.preventDefault();
          e.stopImmediatePropagation();
        };
        window.addEventListener("paste", check, { capture: true, once: true });
      }, text);
      await field.focus();
      await field.evaluate((el, [a, b]) => (el as HTMLTextAreaElement).setSelectionRange(a, b), [from, to]);
      await page.keyboard.press("Control+v");
      if (await page.evaluate(() => document.documentElement.dataset.pasted === "true")) return;
    }
  }
  stored<T>(key: string): Promise<T> {
    return this.page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null"), `rest-runner.${key}`);
  }
  /** Saves a picture with the result. `--base` takes the same one on the other version. */
  async shot(name: string) {
    await this.page.screenshot({ path: path.join(this.shots, `${name}.png`), animations: "disabled" });
  }
  /** Writes a synthetic state sample outside the repository for PR evidence. */
  proof(name: string, value: unknown) {
    const dir = process.env.RR_PROOF_DIR;
    if (!dir) throw new Error("RR_PROOF_DIR is required for proof samples");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${name}-${this.build.slice(0, 8)}.json`), `${JSON.stringify(value, null, 2)}\n`);
  }
}

/** Connects a session to its build and the fake API, and collects what must not happen. */
async function prepare(context: BrowserContext, build: string, api: Api) {
  const problems: string[] = [];
  await context.addCookies([{ name: "rr-build", value: build, url: APP }]);
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === APP) return route.continue();
    if (url.origin !== API) {
      problems.push(`Blocked a request to ${url.origin}. Checks may only call ${API}.`);
      return route.abort();
    }
    const { status = 200, json, body = "", headers = {}, delayMs = 0 } = api.reply(request.method(), url, request.postData());
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    const type = json === undefined ? "text/plain" : "application/json";
    // The app may have stopped the request, or closed, while it waited.
    await route
      .fulfill({ status, headers: { "access-control-allow-origin": "*", "access-control-expose-headers": "*", "content-type": type, ...headers }, body: json === undefined ? body : JSON.stringify(json) })
      .catch(() => {});
  });
  await context.routeWebSocket(/.*/, (socket) => {
    problems.push(`Blocked a WebSocket to ${new URL(socket.url()).origin}.`);
    void socket.close();
  });
  const watch = (page: Page) => {
    page.on("pageerror", (error) => problems.push(`Page error: ${error.stack ?? error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) problems.push(`Console error: ${message.text()}`);
    });
    // Left alone, the unsaved-changes question would keep the page from reloading.
    page.on("dialog", (dialog) => void (dialog.type() === "beforeunload" ? dialog.accept() : dialog.dismiss()).catch(() => {}));
  };
  context.pages().forEach(watch);
  context.on("page", watch);
  return problems;
}

/** A browser of its own, for checks that end it as a crash would. One at a time on the whole computer. */
interface Separate {
  /** Starts it, or starts it again on the same stored data. */
  launch(): Promise<App>;
  crash(): Promise<void>;
}

interface Fixtures {
  api: Api;
  app: App;
  separate: Separate;
  shots: string;
  turn: void;
}

export const test = base.extend<Fixtures & { build: string; out: string }>({
  build: ["", { option: true }],
  out: ["", { option: true }],
  shots: async ({ out }, use, info) => use(path.join(out, info.project.name, path.basename(info.file, ".check.ts"))),
  api: async ({}, use) => use(new Api()),
  // Waiting for other agents does not count towards the check's own time.
  turn: [
    async ({}, use) => {
      const release = await takeTurn("page");
      await use();
      release();
    },
    { timeout: 30 * 60_000 },
  ],
  app: async ({ turn: _turn, context, build, api, shots }, use) => {
    const problems = await prepare(context, build, api);
    await use(new App(await context.newPage(), shots, build));
    expect(problems).toEqual([]);
  },
  separate: [
    // The page turn first, always. The other way round, a check and a measure can wait for each other.
    async ({ turn: _turn, build, api, shots, out }, use) => {
      const release = await takeTurn("separate");
      const dir = fs.mkdtempSync(path.join(out, "profile-"));
      const problems: string[][] = [];
      let context: BrowserContext | null = null;
      await use({
        async launch() {
          context = await chromium.launchPersistentContext(dir, { ignoreDefaultArgs: ["--hide-scrollbars"], viewport: { width: 1280, height: 800 }, colorScheme: "dark", locale: "en-US", timezoneId: "UTC" });
          problems.push(await prepare(context, build, api));
          return new App(context.pages()[0] ?? (await context.newPage()), shots, build);
        },
        async crash() {
          if (!context) throw new Error("Launch the browser first.");
          const closed = new Promise((resolve) => context!.once("close", resolve));
          const session = await context.newCDPSession(context.pages()[0]);
          void session.send("Browser.crash").catch(() => {});
          await closed;
          context = null;
        },
      });
      await (context as BrowserContext | null)?.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
      release();
      expect(problems.flat()).toEqual([]);
    },
    { timeout: 30 * 60_000 },
  ],
});
