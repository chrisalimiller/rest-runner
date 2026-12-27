// The app-wide findings of the 0.3.10 UI review: icons (U25), times and dates (U28), green buttons and small
// windows (R01, R25, R32), and labels (U24). The scans visit every section and main dialog, so they also catch new ones.
import type { Flow, FlowNode } from "../../src/lib/flows/types";
import type { Tool } from "../../src/lib/tools/types";
import { assertion, expect, request, saved, suite, test, testCase, type Seed } from "../check";

// ---- seed ----

const start: FlowNode = { id: "start", type: "start", position: { x: 80, y: 160 } };
const flow: Flow = {
  id: "greet",
  name: "Greet people",
  description: "",
  nodes: [
    start,
    { id: "get", type: "run-request", position: { x: 340, y: 160 }, requestId: "get-person", retry: { times: 1, delayMs: 0 }, httpErrorsFail: true },
    { id: "list", type: "run-request", position: { x: 600, y: 160 }, requestId: "list-people", retry: { times: 0, delayMs: 0 }, httpErrorsFail: true },
    { id: "daily", type: "schedule", position: { x: 80, y: 340 }, schedule: { kind: "daily", time: "21:30" }, enabled: true },
  ],
  edges: [
    { id: "e1", source: "start", sourceHandle: "next", target: "get" },
    { id: "e2", source: "get", sourceHandle: "passed", target: "list" },
  ],
};

const smoke = suite("smoke", "Smoke checks", [
  testCase("one", "List people", "{{baseUrl}}/people", [assertion("a", "status", "", "eq", "200")]),
  testCase("two", "Missing person", "{{baseUrl}}/people/9", [assertion("b", "status", "", "eq", "200")]),
]);

const tool: Tool = {
  id: "person",
  name: "Find a person",
  description: "",
  inputs: [{ name: "id", label: "Person ID", kind: "text", default: "1" }],
  calls: [{ id: "call", name: "Person", requestId: "get-person", mappings: { id: { input: "id" } }, write: false }],
  blocks: [
    { id: "card", type: "fields", title: "Person", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, span: 4, callId: "call" },
    { id: "raw", type: "json", title: "Person response", fields: [], row: 0, span: 4, callId: "call" },
  ],
  settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
};

const scripted = saved(request("add-person", "{{baseUrl}}/people", { name: "Add person", method: "POST", bodyMode: "json", body: '{"name":"Ada"}', postScript: 'rr.test("is up", () => rr.expect(rr.response.status).toBe(200));\nrr.test("is down", () => rr.expect(1).toBe(2));' }));
const collections = [{ id: "people", name: "People", items: [saved(request("get-person", "{{baseUrl}}/people/{{id}}", { name: "Get person" })), saved(request("list-people", "{{baseUrl}}/people", { name: "List people" })), scripted] }];

const seed = (extra: Seed = {}): Seed => ({ collections, suites: [smoke], flows: [flow], tools: [tool], ...extra, more: { "flow-open": flow.id, "test-open-suite": smoke.id, "tool-open": tool.id, ...extra.more } });

// ---- the walk ----

type App = Parameters<Parameters<typeof test>[2]>[0]["app"];
type Api = Parameters<Parameters<typeof test>[2]>[0]["api"];

function answers(api: Api) {
  api.on("GET /local/people", { json: [{ name: "Ada" }] });
  api.on("GET /local/people/1", { json: { name: "Ada" } });
  api.on("POST /local/people", { json: { name: "Ada" } });
  api.on("GET /local/people/{{id}}", { json: { name: "Ada" } });
}

/** The step settings, once they have slid all the way in. */
const opened = async (root: App["root"]) => {
  const panel = root.getByRole("complementary", { name: "Step settings" });
  await expect(panel).toBeInViewport({ ratio: 1 });
  await panel.evaluate((e) => Promise.all(e.getAnimations({ subtree: true }).map((a) => a.finished)));
};

/** Opens every section and main dialog in turn, with runs behind them, and hands each to `visit`. */
async function everyView(app: App, visit: (name: string) => Promise<void>) {
  const { page, root } = app;
  const escape = () => page.keyboard.press("Escape");
  const dialog = async (name: string, open: () => Promise<unknown>, inside?: () => Promise<unknown>) => {
    await open();
    await expect(page.locator('[aria-modal="true"], [role="dialog"]').last()).toBeVisible();
    await inside?.();
    await visit(name);
    await escape();
    await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
  };
  const menu = async (name: string, button: string) => {
    await root.getByRole("button", { name: button }).first().click();
    await expect(page.getByRole("menu").last()).toBeVisible();
    await visit(name);
    await escape();
  };

  // Requests
  await root.getByText("Add person", { exact: true }).first().click();
  await root.getByRole("button", { name: /^Send/ }).click();
  await expect(root.getByText("200").first()).toBeVisible();
  await visit("requests");
  await root.getByRole("tab", { name: /Scripts/ }).last().click();
  await expect(root.getByText("is down")).toBeVisible();
  await visit("requests-script-results");
  await menu("requests-actions-menu", "More actions");
  await root.getByRole("tab", { name: "History", exact: true }).click();
  await visit("requests-history");
  await root.getByRole("tab", { name: /^Collections/ }).click();
  await root.getByText("List people", { exact: true }).first().click();
  await app.command("Run with CSV");
  await root.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2") });
  await root.getByRole("button", { name: "Run 2 requests" }).click();
  await expect(root.getByText("Finished").first()).toBeVisible();
  await visit("requests-batch");
  await root.getByRole("button", { name: /Open in run explorer/ }).click();
  await expect(root.getByRole("button", { name: /Back to request/ })).toBeVisible();
  await visit("requests-run-explorer");
  await root.getByRole("button", { name: /Back to request/ }).click();
  await app.command("Toggle Variables panel");
  await visit("requests-variables");
  await app.command("Toggle Variables panel");
  await app.command("Open Certificates");
  await visit("certificates");
  await page.getByRole("button", { name: "Close Certificates" }).click();

  await app.section("Testing");
  await root.getByRole("button", { name: "Run suite" }).click();
  await expect(root.getByRole("button", { name: "Open report" }).first()).toBeVisible();
  await visit("testing");
  await root.getByText("Missing person", { exact: true }).first().click();
  await visit("testing-case");
  await root.getByRole("button", { name: "Open report" }).first().click();
  await visit("testing-report");
  // One case's own result, with its badge and checks.
  await root.locator("table.test-results tbody tr").first().click();
  await expect(root.locator(".pill").filter({ hasText: /^(pass|fail)$/i }).first()).toBeVisible();
  await visit("testing-result");
  await root.getByRole("button", { name: /Back to/ }).click();
  await dialog("run-settings", () => root.getByRole("button", { name: /Run settings/ }).click());

  await app.section("Flows");
  await root.getByRole("button", { name: /^Run( ·|$)/ }).click();
  await expect(root.getByRole("button", { name: /Open report/ }).first()).toBeVisible();
  await visit("flows");
  await root.locator('.react-flow__node[data-id="daily"]').click();
  await opened(root);
  await visit("flows-schedule-settings");
  await escape();
  await root.locator('.react-flow__node[data-id="get"]').click();
  await visit("flows-step-settings");
  await escape();
  await menu("flows-actions-menu", "Flow actions");
  await root.getByRole("button", { name: /Open report/ }).first().click();
  await visit("flows-report");
  await root.getByRole("button", { name: /Back to flow/ }).click();

  await app.section("Tools");
  await root.getByRole("button", { name: "Look up", exact: true }).click();
  await expect(root.getByText("Ada").first()).toBeVisible();
  await visit("tools");
  await root.getByRole("radio", { name: "Build" }).click();
  await visit("tools-build");
  await dialog("tools-connect", () => root.getByRole("button", { name: "Connect Person", exact: true }).click());

  // Dialogs
  await app.section("Requests");
  await dialog("quick-open", () => page.keyboard.press("Control+k"));
  await dialog("shortcuts", () => app.command("Keyboard shortcuts"));
  await dialog("settings", () => root.getByRole("button", { name: "Settings and about" }).click());
  await dialog("environments", () => root.getByRole("button", { name: "Edit environments" }).click());
  await dialog("curl", () => app.command("Import from cURL…"), async () => {
    await page.locator('[role="dialog"] textarea').fill("curl http://api.example.test/local/people -H 'Accept: */*'");
    await expect(page.locator(".curl-swaps li").first()).toBeVisible();
  });
  await dialog("import", () => app.command("Import…"));
  await dialog("save", async () => {
    await app.command("New request");
    await page.keyboard.press("Control+s");
  });
}

// ---- U25: icons ----

/** Text that starts or ends with a symbol used as an icon, on screen now. Symbols inside a sentence, key hints and "3×" are fine. */
const glyphs = (app: App) =>
  app.page.evaluate(() => {
    const glyph = "[×•‹›←-⇿⋮⋯⏎-⏿Ⓘⓘ■-➿⟰-⿿⤀-⯿]";
    const edge = new RegExp(`^${glyph}|${glyph}$`);
    const found: string[] = [];
    const check = (text: string, el: Element) => {
      const t = text.replace(/\s+/g, " ").trim();
      if (!edge.test(t) || /^•+$/.test(t) && t.length > 1 || /\d×$/.test(t)) return;
      found.push(`${t.slice(0, 40)} <${el.tagName.toLowerCase()} class="${el.getAttribute("class") ?? ""}">`);
    };
    for (const el of document.querySelectorAll("body *")) {
      const shown = el.tagName === "OPTION" ? Boolean(el.parentElement?.closest("select")?.checkVisibility()) : el.checkVisibility({ visibilityProperty: true });
      if (!shown || el.closest("kbd, pre, .cm-editor, textarea, svg")) continue;
      // Neighbouring text nodes are one piece of text: React splits "{n}×" in two.
      let text = "";
      for (const node of el.childNodes) {
        if (node.nodeType === Node.TEXT_NODE) text += node.textContent;
        else {
          if (text.trim()) check(text, el);
          text = "";
        }
      }
      if (text.trim()) check(text, el);
      for (const pseudo of ["::before", "::after"]) {
        const content = getComputedStyle(el, pseudo).content;
        if (content.startsWith('"')) check(content.slice(1, -1), el);
      }
    }
    return [...new Set(found)];
  });

test("U25 no text symbol is used as an icon", async ({ app, api }) => {
  test.setTimeout(120_000);
  answers(api);
  await app.page.setViewportSize({ width: 1280, height: 850 });
  await app.open(seed());
  const found: string[] = [];
  await everyView(app, async (view) => {
    found.push(...(await glyphs(app)).map((g) => `${view}: ${g}`));
  });
  expect(found).toEqual([]);
});

test("U25 pictures", async ({ app, api }) => {
  answers(api);
  await app.page.setViewportSize({ width: 1280, height: 850 });
  await app.open(seed({ section: "testing" }));
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect(app.root.getByRole("button", { name: "Open report" }).first()).toBeVisible();
  await app.shot("U25");
});

// ---- U28: times and dates ----

/** 24-hour times would show as "21:30" where the system locale writes "09:30 PM". */
const otherClocks = (app: App) =>
  app.page.evaluate(() => {
    const found: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const texts: string[] = [...document.querySelectorAll("[title]")].filter((e) => e.checkVisibility()).map((e) => e.getAttribute("title")!);
    const seen = new Set<Element>();
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement!;
      if (seen.has(el) || !el.checkVisibility({ visibilityProperty: true }) || el.closest("pre, .cm-editor, textarea, svg, script, style")) continue;
      seen.add(el);
      // The element's own text: React splits "Daily at {time}" into several nodes.
      texts.push([...el.childNodes].map((n) => (n.nodeType === Node.TEXT_NODE ? n.textContent : " ")).join(""));
    }
    for (const text of texts) {
      for (const m of text.matchAll(/(?<![\d:T-])\d{1,2}:\d{2}(?::\d{2})?(?![\d:])( ?[AP]M)?/g)) if (!m[1]) found.push(`24-hour time: ${text.slice(0, 80)}`);
      if (/\b\d{1,2}\/\d{1,2}\/\d{4}\b|\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4}\b/.test(text)) found.push(`other date style: ${text.slice(0, 80)}`);
    }
    return [...new Set(found)];
  });

test("U28 one clock and date style everywhere, following the locale", async ({ app, api }) => {
  test.setTimeout(120_000);
  answers(api);
  await app.page.setViewportSize({ width: 1280, height: 850 });
  await app.open(seed());
  const found: string[] = [];
  await everyView(app, async (view) => {
    found.push(...(await otherClocks(app)).map((t) => `${view}: ${t}`));
  });
  expect(found).toEqual([]);
});

test("U28 the schedule reads in the clock of the locale", async ({ app }) => {
  await app.page.setViewportSize({ width: 1280, height: 850 });
  await app.open(seed({ section: "flows" }));
  await app.root.locator('.react-flow__node[data-id="daily"]').click();
  await opened(app.root);
  await app.shot("U28");
  await expect(app.root.locator(".schedule-chip")).toContainText("Daily at 09:30 PM");
  await expect(app.root.locator('.react-flow__node[data-id="daily"]')).toContainText("Daily at 09:30 PM");
  // The native time field and the stored value stay as they were.
  await expect(app.root.locator('input[type="time"]')).toHaveValue("21:30");
});

test.describe("with a 24-hour locale", () => {
  test.use({ locale: "de-DE" });
  test("U28 the same schedule reads 21:30", async ({ app }) => {
    await app.open(seed({ section: "flows" }));
    await expect(app.root.locator(".schedule-chip")).toContainText("Daily at 21:30");
  });
});

// ---- R25: green buttons ----

/** Buttons filled with Send Green, on top of everything else in the view (a dialog covers what is behind it). */
const greenButtons = (app: App) =>
  app.page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.color = "var(--primary)";
    const green = getComputedStyle(probe).color;
    probe.remove();
    const modal = [...document.querySelectorAll('[aria-modal="true"]')].at(-1);
    return [...(modal ?? document).querySelectorAll("button, label, a")].filter((b) => b.checkVisibility({ visibilityProperty: true }) && getComputedStyle(b).backgroundColor === green).map((b) => b.textContent!.trim());
  });

const SENDS = /^(Send|Run|Look up|⚠ Send)\b/;

for (const size of [
  { width: 900, height: 600 },
  { width: 1280, height: 850 },
]) {
  test(`R25 at most one green button, for sending or running, at ${size.width}x${size.height}`, async ({ app, api }) => {
    test.setTimeout(120_000);
    answers(api);
    await app.page.setViewportSize({ width: 1280, height: 850 });
    await app.open(seed());
    const found: string[] = [];
    await everyView(app, async (view) => {
      await app.page.setViewportSize(size);
      const green = await greenButtons(app);
      if (green.length > 1 || green.some((b) => !SENDS.test(b))) found.push(`${view}: ${green.join(", ")}`);
      await app.shot(`view-${view}-${size.width}`);
      await app.page.setViewportSize({ width: 1280, height: 850 });
    });
    expect(found).toEqual([]);
  });

  test(`R25 empty sections have no green button, at ${size.width}x${size.height}`, async ({ app }) => {
    await app.page.setViewportSize(size);
    await app.open({ collections: [] });
    for (const section of ["Testing", "Flows", "Tools"] as const) {
      await app.section(section);
      await app.shot(`empty-${section}-${size.width}`);
      expect(await greenButtons(app), section).toEqual([]);
    }
  });
}

// ---- R01 and R32: small windows ----

for (const size of [
  { width: 900, height: 600 },
  { width: 1280, height: 850 },
]) {
  test(`R32 one switcher row for a flow and a tool at ${size.width}x${size.height}`, async ({ app }) => {
    await app.page.setViewportSize(size);
    await app.open(seed({ section: "flows" }));
    for (const [section, name] of [["Flows", "Greet people"], ["Tools", "Find a person"]] as const) {
      await app.section(section);
      await app.shot(`R32-${section}-${size.width}`);
      // The top bar names it; a second control with the same name is either the sidebar list or a doubled switcher.
      const switchers = await app.root.evaluate(
        (root, name) => [...root.querySelectorAll("button[aria-haspopup], select")].filter((e) => e.checkVisibility() && (e instanceof HTMLSelectElement ? e.selectedOptions[0]?.textContent : e.textContent)?.includes(name)).length,
        name,
      );
      expect(switchers, section).toBeLessThanOrEqual(1);
    }
  });
}

test("R01 the working area keeps most of a 900x600 window", async ({ app, api }) => {
  answers(api);
  await app.page.setViewportSize({ width: 900, height: 600 });
  await app.open(seed({ section: "testing" }));
  await app.root.getByRole("button", { name: "Run suite" }).click();
  await expect(app.root.getByRole("button", { name: "Open report" }).first()).toBeVisible();
  await app.shot("R01-testing-900");
  // The open case and its first assertion are on screen, with the last run as one line under them.
  await expect(app.root.getByRole("tab", { name: /^Assertions/ })).toBeInViewport({ ratio: 1 });
  await expect(app.root.getByRole("combobox", { name: /Check/ }).first()).toBeInViewport();

  await app.section("Flows");
  await app.shot("R01-flows-900");
  expect((await app.root.locator(".flow-canvas").boundingBox())!.height).toBeGreaterThan(300);

  await app.section("Tools");
  await app.root.getByRole("button", { name: "Look up", exact: true }).click();
  await expect(app.root.getByText("Ada").first()).toBeInViewport();
  await app.shot("R01-tools-900");

  await app.section("Requests");
  await app.page.getByRole("button", { name: "Collections sidebar" }).click();
  await app.root.getByText("Add person", { exact: true }).first().click();
  await app.root.getByRole("tab", { name: /Scripts/ }).first().click();
  await app.shot("R01-requests-900");
  expect((await app.root.locator(".request-col .cm-editor").first().boundingBox())!.height).toBeGreaterThan(100);
});

// ---- U24: labels ----

/** Labels in capitals or with letter spacing (HTTP methods and the PROD warning stay), and section titles and table heads that are not 12px muted. */
const shouting = (app: App) =>
  app.page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.cssText = "color: var(--muted); font-size: var(--fs-sm)";
    const muted = getComputedStyle(probe).color;
    const small = getComputedStyle(probe).fontSize;
    probe.remove();
    const found: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("body *")) {
      if (!el.checkVisibility({ visibilityProperty: true }) || el.closest("svg, .cm-editor, pre")) continue;
      const text = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join("").trim();
      if (!text) continue;
      const style = getComputedStyle(el);
      const what = `${text.slice(0, 40)} <${el.tagName.toLowerCase()} class="${el.className}">`;
      // A method (GET, DELETE) and the PROD badge are meant to stand out.
      if (el.closest(".method, .method-select, .method-option, .env-prod-badge, .production-confirm-label")) continue;
      if (style.textTransform !== "none") found.push(`transformed: ${what}`);
      if (style.letterSpacing !== "normal" && style.letterSpacing !== "0px" && parseFloat(style.letterSpacing) > 0) found.push(`spaced: ${what}`);
      if (/\b(PASS|FAIL|PASSED|FAILED)\b/.test(text)) found.push(`capitals: ${what}`);
      // The h4 that heads a Settings page is that page's title, like a dialog heading.
      if (el.matches("thead th, h4") && !el.matches(".update-body h4") && (style.fontSize !== small || style.color !== muted)) found.push(`title or table head ${style.fontSize} ${style.color}: ${what}`);
    }
    return [...new Set(found)];
  });

test("U24 labels are sentence case, 12px, muted and unspaced", async ({ app, api }) => {
  test.setTimeout(120_000);
  answers(api);
  await app.page.setViewportSize({ width: 1280, height: 850 });
  await app.open(seed());
  const found: string[] = [];
  await everyView(app, async (view) => {
    found.push(...(await shouting(app)).map((t) => `${view}: ${t}`));
  });
  expect(found).toEqual([]);
});

test("U24 pictures", async ({ app, api }) => {
  answers(api);
  await app.page.setViewportSize({ width: 1280, height: 850 });
  await app.open(seed());
  await app.root.getByText("Add person", { exact: true }).first().click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  // The response has a Scripts tab too, with the results.
  await app.root.getByRole("tab", { name: /Scripts.*1\/2/ }).click();
  await expect(app.root.locator(".pill").filter({ hasText: /^fail$/i })).toBeVisible();
  await app.command("Toggle Variables panel");
  await app.shot("U24");
});

// ---- the same three rules in history rows, batch results, Undo notices and Retry questions ----

test("U24 U25 U28 hold in history rows, batch results, Undo notices, the empty Flows screen and Retry questions", async ({ app, api }) => {
  test.setTimeout(120_000);
  const { page, root } = app;
  await page.setViewportSize({ width: 1280, height: 850 });
  const found: string[] = [];
  const visit = async (name: string) => {
    await app.shot(`later-${name}`);
    for (const t of [...(await glyphs(app)), ...(await shouting(app)), ...(await otherClocks(app))]) found.push(`${name}: ${t}`);
  };
  const def = request("old", "{{baseUrl}}/people", { name: "" });
  const hours = [1, 26, 24 * 40];
  const history = hours.map((h, i) => ({ id: `h${i}`, method: "GET", url: "http://api.example.test/local/people", def, status: i ? 500 : null, durationMs: 5, sentAt: new Date(Date.now() - h * 3_600_000).toISOString(), ...(i ? {} : { error: "No connection.", notSent: true }) }));

  api.on("GET /local/people/1", { json: { name: "Ada" } });
  api.on("GET /local/people/2", { status: 500, json: { error: "down" } });
  await app.open(seed({ more: { history } }));
  await root.getByText("Get person", { exact: true }).first().click();
  await app.command("Run with CSV");
  await root.locator(".batch input[type=file]").setInputFiles({ name: "people.csv", mimeType: "text/csv", buffer: Buffer.from("id\n1\n2") });
  await root.getByRole("button", { name: "Run 2 requests" }).click();
  await expect(root.getByRole("button", { name: /Open in run explorer/ })).toBeVisible();
  await visit("batch-results");
  await root.getByRole("tab", { name: "History", exact: true }).click();
  await expect(root.locator(".hist-row")).toHaveCount(3);
  await visit("history");
  await page.keyboard.press("Control+k");
  await page.getByRole("button", { name: "Clear history" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeVisible();
  await visit("history-cleared");

  await app.section("Flows");
  await root.getByRole("button", { name: "Flow actions" }).first().click();
  await page.getByRole("menuitem", { name: "Delete flow" }).click();
  await expect(root.getByRole("button", { name: "Create a flow" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo", exact: true }).last()).toBeVisible();
  await visit("flows-empty");

  api.on("GET /production/people/1", { status: 500, json: { error: "down" } });
  await app.open(seed({ section: "tools", environment: "production", more: { "tools-mode": "build" } }));
  await root.getByRole("button", { name: /^Run with sample/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Run with sample on Production" }).click();
  await root.getByRole("button", { name: /^(Retry|Run lookup again)$/ }).first().click();
  await expect(page.getByRole("dialog", { name: /on Production\?$/ })).toBeVisible();
  await visit("retry-question");
  expect(found).toEqual([]);
});
