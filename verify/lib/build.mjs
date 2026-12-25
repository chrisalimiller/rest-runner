// Builds a version of the frontend once, away from every worktree.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { takeTurn } from "./client.mjs";
import { git, home, tempDir } from "./store.mjs";

const lockOf = (root, tree) => git(root, ["ls-tree", tree, "package-lock.json"]);

/** Returns whether it had to build. `worktree` is the tree `root` has now, whose packages are the ones installed. */
export async function ensureBuild(root, tree, key, worktree) {
  const out = path.join(home(), "builds", key);
  const ready = () => fs.existsSync(path.join(out, "dist", "index.html"));
  if (ready()) {
    fs.utimesSync(out, new Date(), new Date());
    return false;
  }
  const release = await takeTurn("build");
  let dir, packages;
  let linked = false;
  try {
    if (ready()) return false;
    dir = tempDir("build");
    packages = path.join(dir, "node_modules");
    const env = { GIT_INDEX_FILE: path.join(dir, ".index"), GIT_WORK_TREE: dir, GIT_DIR: path.resolve(root, git(root, ["rev-parse", "--absolute-git-dir"])) };
    git(dir, ["read-tree", tree], env);
    git(dir, ["checkout-index", "-a"], env);
    if (lockOf(root, tree) === lockOf(root, worktree)) {
      fs.symlinkSync(path.join(root, "node_modules"), packages, "junction");
      linked = true;
    } else {
      execFileSync("npm ci --ignore-scripts --no-audit --no-fund", { cwd: dir, shell: true, stdio: ["ignore", "ignore", "pipe"] });
    }
    try {
      execFileSync(process.execPath, [path.join(packages, "vite/bin/vite.js"), "build", "--logLevel", "error"], { cwd: dir, stdio: "pipe" });
    } catch (error) {
      throw new Error(`The app does not build:\n${error.stderr}${error.stdout}`);
    }
    fs.mkdirSync(out, { recursive: true });
    fs.renameSync(path.join(dir, "dist"), path.join(out, "dist"));
    return true;
  } finally {
    release();
    try {
      // The link goes first, so the delete below can never reach the worktree's packages.
      if (linked) fs.unlinkSync(packages);
      if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    } catch {
      // The service removes what is left later.
    }
  }
}
