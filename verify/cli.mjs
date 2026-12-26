// node verify/cli.mjs [names] [--base <ref>] [--fresh] [--out <folder>] | status | stop. See README.md.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { ensureBuild } from "./lib/build.mjs";
import { browserEndpoint, stopService, takeTurn } from "./lib/client.mjs";
import { describeMeasure } from "./lib/measure.mjs";
import { appKey, checkKey, git, latestResult, outdatedPackages, resolveTree, saveResult, snapshot, tempDir, treeKey } from "./lib/store.mjs";

const root = path.resolve(import.meta.dirname, "..");
const HELP = `node verify/cli.mjs                   typecheck, unit tests and every browser check
node verify/cli.mjs requests flows    only these (also: typecheck, unit, rust)
node verify/cli.mjs requests --base origin/main --out <folder>
                                      the same check before and after, with its pictures copied to <folder>
node verify/cli.mjs requests --fresh  run again even when a pass is stored
node verify/cli.mjs status            what is already proven for the code as it is now
node verify/cli.mjs stop              close the shared browser once nobody uses it`;

const node = (...args) => [process.execPath, args];
const npm = (script) => (process.platform === "win32" ? ["cmd.exe", ["/d", "/c", `npm run ${script}`]] : ["npm", ["run", script]]);
/** Commands that read the whole repo. Their results are for the exact files, tests and docs included. */
const COMMANDS = {
  typecheck: [node("node_modules/typescript/bin/tsc", "--noEmit")],
  unit: [node("node_modules/vitest/vitest.mjs", "run", "--allowOnly=false")],
  rust: [npm("build"), ["cargo", ["test", "--manifest-path", "src-tauri/Cargo.toml"]]],
};
const DEFAULT_COMMANDS = ["typecheck", "unit"];
const checks = fs.readdirSync(path.join(root, "verify/checks")).filter((f) => f.endsWith(".check.ts")).map((f) => f.slice(0, -".check.ts".length)).sort();

const { values: flags, positionals } = parseArgs({ allowPositionals: true, options: { base: { type: "string" }, fresh: { type: "boolean" }, out: { type: "string" }, help: { type: "boolean" } } });

const ago = (iso) => {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return minutes < 1 ? "just now" : minutes < 120 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`;
};
const pictures = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith(".png"));
const measureLines = (tests) => (tests ?? []).flatMap((t) => t.measures ?? []).map((m) => `           ${describeMeasure(m)}`);

/** Everything the results depend on, for the files as they are now. */
function now() {
  const tree = snapshot(root);
  const keyOf = Object.fromEntries(checks.map((name) => [name, checkKey(root, tree, name)]));
  return { tree, app: appKey(root, tree), command: treeKey(tree), check: (name) => keyOf[name] };
}
const about = () => ({
  at: new Date().toISOString(),
  branch: git(root, ["rev-parse", "--abbrev-ref", "HEAD"]),
  commit: git(root, ["rev-parse", "--short", "HEAD"]),
  uncommitted: git(root, ["status", "--porcelain"]) !== "",
});

function status() {
  const state = now();
  console.log(`App ${state.app}. A result counts only for the code and the check as they are now.\n`);
  for (const name of [...Object.keys(COMMANDS), ...checks]) {
    const result = name in COMMANDS ? latestResult(state.command, name, "command") : latestResult(state.app, name, state.check(name));
    if (!result) {
      console.log(`not run  ${name}`);
      continue;
    }
    console.log(`${result.status.padEnd(8)} ${name}  ${ago(result.at)}, on ${result.branch} at ${result.commit}${result.uncommitted ? " with uncommitted changes" : ""}`);
    if (result.summary) console.log(`           ${result.summary}`);
    for (const t of result.tests ?? []) console.log(`           ${t.passed ? "✓" : "✗"} ${t.title}`);
    for (const line of measureLines(result.tests)) console.log(line);
    console.log(`           ${result.dir}${pictures(result.dir).length ? ` (${pictures(result.dir).join(", ")})` : ""}`);
  }
}

/** Runs a command with its output in a log file. */
function logged(file, [command, args], env = {}) {
  return new Promise((resolve) => {
    const log = fs.openSync(file, "a");
    const child = spawn(command, args, { cwd: root, env: { ...process.env, ...env }, stdio: ["ignore", log, log] });
    child.on("error", (error) => fs.appendFileSync(file, `${error.message}\n`));
    child.on("close", (code) => (fs.closeSync(log), resolve(code === 0)));
  });
}

async function runCommand(name, state) {
  const release = await takeTurn("heavy");
  try {
    const dir = tempDir(name);
    const log = path.join(dir, "output.txt");
    let passed = true;
    for (const step of COMMANDS[name]) passed = passed && (await logged(log, step));
    // For example "Tests  3390 passed | 13 skipped", so a reader sees what was left out.
    const summary = fs.readFileSync(log, "utf8").replace(/\x1b\[[0-9;]*m/g, "").match(/^\s*Tests\s.*$|^test result: .*$/m)?.[0].trim().replace(/\s+/g, " ");
    if (!passed) console.log(fs.readFileSync(log, "utf8").split("\n").slice(-60).join("\n"));
    return { name, label: "after", key: state.command, check: "command", dir, result: { status: passed ? "passed" : "failed", summary } };
  } finally {
    release();
  }
}

async function endpoint() {
  try {
    return await browserEndpoint();
  } catch (error) {
    if (!/Executable doesn't exist/.test(error.message)) throw error;
    console.log("Installing the browser Playwright needs (once per Playwright version)...");
    // Without the setting, Playwright deletes the browsers of its other versions, which other projects may use.
    const install = spawn(process.execPath, ["node_modules/@playwright/test/cli.js", "install", "chromium-headless-shell"], { cwd: root, stdio: "inherit", env: { ...process.env, PLAYWRIGHT_SKIP_BROWSER_GC: "1" } });
    await new Promise((r) => install.on("close", r));
    return browserEndpoint();
  }
}

const specsOf = (s) => [...(s.specs ?? []), ...(s.suites ?? []).flatMap(specsOf)];

async function runBrowser(todo, state) {
  const out = tempDir("run");
  const versions = Object.values(Object.groupBy(todo, (t) => t.label)).map((list) => ({ label: list[0].label, build: list[0].key, checks: list.map((t) => t.name) }));
  const run = { versions, endpoint: await endpoint(), out: out.replaceAll("\\", "/") };
  const child = spawn(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "-c", "verify/playwright.config.ts"], { cwd: root, stdio: "inherit", env: { ...process.env, RR_VERIFY_RUN: JSON.stringify(run) } });
  await new Promise((r) => child.on("close", r));
  const report = fs.existsSync(path.join(out, "report.json")) ? JSON.parse(fs.readFileSync(path.join(out, "report.json"), "utf8")) : { suites: [], errors: [] };
  const specs = report.suites.flatMap(specsOf);
  const done = todo.map(({ name, label, key }) => {
    const dir = path.join(out, label, name);
    fs.mkdirSync(dir, { recursive: true });
    const mine = specs.filter((s) => path.basename(s.file) === `${name}.check.ts`).flatMap((s) => s.tests.filter((t) => t.projectName === label).map((t) => ({ title: s.title, test: t })));
    // "expected" alone is a pass: skipped and flaky are not, and neither is a file without tests.
    const tests = mine.map(({ title, test }) => {
      const measures = test.annotations.filter((a) => a.type === "measure").map((a) => JSON.parse(a.description));
      return { title, passed: test.status === "expected" && test.expectedStatus === "passed", ...(measures.length && { measures }) };
    });
    const errors = mine.flatMap(({ test }) => test.results.flatMap((r) => (r.errors ?? []).map((e) => e.message)));
    for (const [i, picture] of mine.flatMap(({ test }) => test.results.flatMap((r) => r.attachments ?? [])).filter((a) => a.path?.endsWith(".png")).entries())
      if (fs.existsSync(picture.path)) fs.copyFileSync(picture.path, path.join(dir, `failure-${i + 1}.png`));
    const passed = tests.length > 0 && tests.every((t) => t.passed);
    return { name, label, key, check: state.check(name), dir, result: { status: passed ? "passed" : "failed", tests, errors } };
  });
  return { done, out };
}

async function verify() {
  const names = positionals.length ? [...new Set(positionals)] : [...DEFAULT_COMMANDS, ...checks];
  const unknown = names.filter((n) => !(n in COMMANDS) && !checks.includes(n));
  if (unknown.length) throw new Error(`Unknown: ${unknown.join(", ")}. Known: ${[...Object.keys(COMMANDS), ...checks].join(", ")}`);
  const outdated = outdatedPackages(root);
  if (outdated.length) throw new Error(`Run \`npm ci\` first. ${outdated.length} installed packages are not the ones in package-lock.json, such as ${outdated[0]}.`);
  const state = now();
  const versions = [{ label: "after", tree: state.tree, key: state.app }];
  if (flags.base) {
    const tree = resolveTree(root, flags.base);
    versions.unshift({ label: "before", tree, key: appKey(root, tree) });
    if (versions[0].key === state.app) console.log(`The app is the same as at ${flags.base}, so before and after will match.`);
  }
  const wanted = names.flatMap((name) => (name in COMMANDS ? [{ name, label: "after", key: state.command, check: "command" }] : versions.map(({ label, key }) => ({ name, label, key, check: state.check(name) }))));
  const finished = [];
  const todo = [];
  for (const item of wanted) {
    const stored = flags.fresh ? null : latestResult(item.key, item.name, item.check);
    if (stored?.status === "passed") finished.push({ ...item, reused: true, dir: stored.dir, result: stored });
    else todo.push(item);
  }

  let changed = false;
  if (todo.length) {
    const release = await takeTurn("run");
    try {
      const browser = todo.filter((t) => !(t.name in COMMANDS));
      const commands = todo.filter((t) => t.name in COMMANDS).map((t) => t.name);
      const save = (runs) => {
        const after = now();
        for (const { dir, result, ...item } of runs) {
          // A file edited meanwhile may or may not have been part of the run.
          const same = item.check === "command" ? after.command === state.command : after.check(item.name) === item.check && (item.label === "before" || after.app === state.app);
          changed ||= !same;
          const full = { ...result, ...about() };
          finished.push({ ...item, unsaved: !same, ...(same ? { result: full, dir: saveResult(item.key, item.name, item.check, dir, full).dir } : { result, dir }) });
        }
      };
      if (commands.includes("typecheck")) save([await runCommand("typecheck", state)]);
      if (browser.length) {
        for (const v of versions) if (browser.some((t) => t.label === v.label)) await ensureBuild(root, v.tree, v.key, state.tree);
        const { done, out } = await runBrowser(browser, state);
        save(done);
        if (!changed) fs.rmSync(out, { recursive: true, force: true, maxRetries: 5 });
      }
      // Alone, because some unit tests measure time and fail on a busy computer.
      for (const name of commands.filter((c) => c !== "typecheck")) save([await runCommand(name, state)]);
    } finally {
      release();
    }
  }

  console.log("");
  for (const { name, label, reused, unsaved, dir, result } of finished) {
    const where = flags.base && !(name in COMMANDS) ? ` (${label})` : "";
    console.log(`${result.status.padEnd(7)} ${name}${where}  ${reused ? `reused, ran ${ago(result.at)} on ${result.branch}` : unsaved ? "not stored: files changed during the run" : "ran now"}`);
    for (const line of measureLines(result.tests)) console.log(line);
    if (result.status !== "passed") console.log(`        see ${dir}`);
  }
  if (flags.out) {
    fs.mkdirSync(flags.out, { recursive: true });
    for (const { name, label, dir } of finished) for (const file of pictures(dir)) fs.copyFileSync(path.join(dir, file), path.join(flags.out, `${name}-${file.slice(0, -4)}-${label}.png`));
    console.log(`Pictures are in ${path.resolve(flags.out)}`);
  }
  // A failure on the base version is a finding, not an error: it is what a fix is meant to change.
  if (changed || finished.some((f) => f.label === "after" && f.result.status !== "passed")) process.exitCode = 1;
}

try {
  // npm in PowerShell drops the "--", and then keeps the options for itself.
  const lost = ["base", "fresh", "out"].filter((name) => process.env[`npm_config_${name}`] !== undefined);
  if (lost.length) throw new Error(`npm did not pass on --${lost.join(", --")}. Use: node verify/cli.mjs <names> --${lost[0]}`);
  if (!fs.existsSync(path.join(root, "node_modules/@playwright/test"))) throw new Error("Run `npm ci` first.");
  if (flags.help) console.log(HELP);
  else if (positionals[0] === "status") status();
  else if (positionals[0] === "stop") await stopService();
  else await verify();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
