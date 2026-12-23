// What is being verified (keys made from Git content) and what is already proven (stored results).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Shared by every worktree of this user. Read on each call, so tests can point it elsewhere. */
export function home() {
  if (process.env.RR_VERIFY_HOME) return path.resolve(process.env.RR_VERIFY_HOME);
  const cache = process.env.LOCALAPPDATA ?? process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), process.platform === "darwin" ? "Library/Caches" : ".cache");
  return path.join(cache, "rest-runner-verify");
}

export function tempDir(prefix) {
  const parent = path.join(home(), "tmp");
  fs.mkdirSync(parent, { recursive: true });
  return fs.mkdtempSync(path.join(parent, prefix + "-"));
}

export const git = (root, args, env = {}) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8", env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }).trim();

const hash = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** The Git tree of the files as they are now, uncommitted and untracked ones included. The real index is not touched. */
export function snapshot(root) {
  const dir = tempDir("index");
  try {
    const index = path.join(dir, "index");
    const real = path.resolve(root, git(root, ["rev-parse", "--git-path", "index"]));
    if (fs.existsSync(real)) {
      const { atime, mtime } = fs.statSync(real);
      fs.copyFileSync(real, index);
      // Git compares this time with each file's to notice an edit made just after the index was written.
      fs.utimesSync(index, atime, mtime);
    }
    const env = { GIT_INDEX_FILE: index };
    git(root, ["add", "-A"], env);
    return git(root, ["write-tree"], env);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export const resolveTree = (root, ref) => git(root, ["rev-parse", "--verify", `${ref}^{tree}`]);

/** `[line, path]` of every file in a tree. The line holds the content hash. */
const files = (root, tree) => git(root, ["ls-tree", "-rz", tree]).split("\0").filter(Boolean).map((line) => [line, line.slice(line.indexOf("\t") + 1)]);
const hashFiles = (root, tree, wanted) => hash(files(root, tree).filter(([, file]) => wanted(file)).map(([line]) => line).join("\n"));

const isTest = (file) => /\.test\.[a-z]+$/.test(file);
const APP = /^(src\/|public\/|index\.html$|package\.json$|package-lock\.json$|vite\.config\.|tsconfig\.json$|\.env)/;

/** Same key, same frontend. Unit tests are left out: they are not in the build. */
export const appKey = (root, tree) => hashFiles(root, tree, (file) => APP.test(file) && !isTest(file));

/** Same key, same check: its own file, everything the checks share, and the Playwright version. */
export const checkKey = (root, tree, name) =>
  hashFiles(root, tree, (file) =>
    file === "package-lock.json" ||
    file === `verify/checks/${name}.check.ts` ||
    (file.startsWith("verify/") && !isTest(file) && !file.endsWith(".md") && !file.endsWith(".check.ts")),
  );

/** For checks that can read any file: typecheck, unit and Rust tests. */
export const treeKey = (tree) => hash(`${tree} ${process.version} ${process.platform}`);

/** Packages whose installed version is not the one in the lockfile. A run with those would prove something else. */
export function outdatedPackages(root) {
  const read = (file) => (fs.existsSync(path.join(root, file)) ? JSON.parse(fs.readFileSync(path.join(root, file), "utf8")).packages : {});
  const installed = read("node_modules/.package-lock.json");
  return Object.entries(read("package-lock.json"))
    .filter(([name, wanted]) => name && (installed[name] ? installed[name].version !== wanted.version : !wanted.optional))
    .map(([name]) => name);
}

const resultsDir = (key, name, check) => path.join(home(), "results", key, `${name}-${check}`);
const runs = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((d) => /^\d+$/.test(d)).sort((a, b) => a - b) : []);

/** Moves a finished run's folder into the store. Moving it whole means a killed run leaves no half result. */
export function saveResult(key, name, check, from, result) {
  const dir = resultsDir(key, name, check);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(from, "result.json"), JSON.stringify(result, null, 2));
  for (let tries = 0; ; tries++) {
    const to = path.join(dir, String(Math.max(Date.now(), Number(runs(dir).at(-1) ?? 0) + 1)));
    try {
      fs.renameSync(from, to);
      return { ...result, dir: to };
    } catch (error) {
      // On Windows a virus scanner can hold a new file for a moment.
      if (tries === 20) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}

/** The newest run, whatever its status, or null. */
export function latestResult(key, name, check) {
  const dir = resultsDir(key, name, check);
  const run = runs(dir).at(-1);
  if (!run) return null;
  const at = path.join(dir, run);
  try {
    return { ...JSON.parse(fs.readFileSync(path.join(at, "result.json"), "utf8")), dir: at };
  } catch {
    return null;
  }
}
