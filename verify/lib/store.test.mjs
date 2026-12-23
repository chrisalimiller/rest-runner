import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appKey, checkKey, latestResult, outdatedPackages, resolveTree, saveResult, snapshot, treeKey } from "./store.mjs";

let root, dir;
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const write = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
};

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "rr-store-"));
  root = path.join(dir, "repo");
  fs.mkdirSync(root);
  process.env.RR_VERIFY_HOME = path.join(dir, "home");
  git("init", "-q");
  git("config", "user.email", "test@example.test");
  git("config", "user.name", "Test");
  write("src/main.ts", "1");
  write("index.html", "x");
  write("verify/check.ts", "shared");
  write("verify/checks/a.check.ts", "a");
  write("verify/checks/b.check.ts", "b");
  git("add", "-A");
  git("commit", "-qm", "first");
});
afterAll(() => {
  delete process.env.RR_VERIFY_HOME;
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

describe("keys", () => {
  it("a clean worktree has the keys of its commit", () => {
    expect(snapshot(root)).toBe(resolveTree(root, "HEAD"));
  });

  it("follow uncommitted app code, not unit tests, and leave the index alone", () => {
    const before = snapshot(root);
    write("src/main.test.ts", "test");
    const withTest = snapshot(root);
    expect(withTest).not.toBe(before);
    expect(appKey(root, withTest)).toBe(appKey(root, before));
    expect(treeKey(withTest)).not.toBe(treeKey(before));
    write("src/main.ts", "2");
    expect(appKey(root, snapshot(root))).not.toBe(appKey(root, before));
    expect(git("diff", "--cached", "--name-only")).toBe("");
  });

  it("a check's key follows that check and the shared files", () => {
    const before = snapshot(root);
    write("verify/checks/b.check.ts", "b2");
    const editedB = snapshot(root);
    expect(checkKey(root, editedB, "a")).toBe(checkKey(root, before, "a"));
    expect(checkKey(root, editedB, "b")).not.toBe(checkKey(root, before, "b"));
    write("verify/check.ts", "shared2");
    const editedShared = snapshot(root);
    expect(checkKey(root, editedShared, "a")).not.toBe(checkKey(root, before, "a"));
  });
});

describe("keys cover every input", () => {
  it("a helper beside the checks counts for all of them", () => {
    const before = snapshot(root);
    write("verify/checks/helpers.ts", "h");
    expect(checkKey(root, snapshot(root), "a")).not.toBe(checkKey(root, before, "a"));
  });

  it("so does an app file whose name Git would quote", () => {
    const before = snapshot(root);
    write("src/café.ts", "1");
    expect(appKey(root, snapshot(root))).not.toBe(appKey(root, before));
  });

  it("an edit of the same size right after a commit is seen", () => {
    write("src/quick.ts", "aaaa");
    git("add", "-A");
    git("commit", "-qm", "quick");
    const before = snapshot(root);
    write("src/quick.ts", "bbbb");
    expect(snapshot(root)).not.toBe(before);
  });
});

describe("installed packages", () => {
  const lock = (packages) => JSON.stringify({ packages: { "": { version: "1.0.0" }, ...packages } });
  it("must be the ones in the lockfile, except optional ones for other systems", () => {
    write("package-lock.json", lock({ "node_modules/react": { version: "19.3.1" }, "node_modules/other-os": { version: "1.0.0", optional: true } }));
    expect(outdatedPackages(root)).toEqual(["node_modules/react"]);
    write("node_modules/.package-lock.json", lock({ "node_modules/react": { version: "19.1.0" } }));
    expect(outdatedPackages(root)).toEqual(["node_modules/react"]);
    write("node_modules/.package-lock.json", lock({ "node_modules/react": { version: "19.3.1" } }));
    expect(outdatedPackages(root)).toEqual([]);
  });
});

describe("results", () => {
  const save = (status) => {
    const from = fs.mkdtempSync(path.join(dir, "run-"));
    fs.writeFileSync(path.join(from, "after.png"), status);
    return saveResult("app1", "a", "check1", from, { status });
  };

  it("the newest run wins, so a failure after a pass is not hidden", () => {
    expect(latestResult("app1", "a", "check1")).toBeNull();
    save("passed");
    expect(latestResult("app1", "a", "check1").status).toBe("passed");
    save("failed");
    const last = latestResult("app1", "a", "check1");
    expect(last.status).toBe("failed");
    expect(fs.readFileSync(path.join(last.dir, "after.png"), "utf8")).toBe("failed");
    expect(latestResult("app2", "a", "check1")).toBeNull();
    expect(latestResult("app1", "a", "check2")).toBeNull();
  });
});
