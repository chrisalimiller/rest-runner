# Shared Verification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `npm run verify` checks any version of REST Runner with one shared browser, reused builds and reused passes.

**Architecture:** A CLI snapshots the worktree as a Git tree and derives keys from it. A per-computer service on a fixed
loopback port owns the browser, serves builds and hands out turns. Playwright runs the checks against that service.

**Tech Stack:** Node 22 `.mjs`, `@playwright/test` 1.66.1, Vitest for the harness's own tests.

**Spec:** `docs/superpowers/specs/2026-12-23-shared-verification-design.md`

## Global Constraints

- At most 4 page turns, 1 separate-browser turn, 1 build turn and 1 heavy (typecheck, unit, rust) turn per computer.
- Only a full pass is reused: no failed, skipped, flaky or empty run.
- Fake API host `http://api.example.test`. Every other host is blocked.
- The service exits after 5 idle minutes. It never runs from, or keeps its working folder in, a worktree.
- Cache: the user's cache folder, `rest-runner-verify/`. `RR_VERIFY_HOME` and `RR_VERIFY_PORT` override it for tests.
- No user-directory paths in the repo. Synthetic data only.

## Review Focus

1. A file is edited during a run: the result is not stored. (Task 3)
2. Two worktrees start at the same moment: one service, not two. (Task 2)
3. An agent is killed during a check: its turn returns. (Task 2)
4. The worktree that started the service is removed: other worktrees keep working. (Task 2)
5. `--base` has a different `package-lock.json`: it is built with its own packages. (Task 1)

---

### Task 1: Snapshot, keys, results and builds

**Files:** Create `verify/lib/store.mjs`, `verify/lib/build.mjs`; test `verify/lib/store.test.mjs`.

**Produces:** `HOME`, `snapshot(root): treeSha`, `resolveTree(root, ref)`, `appKey(root, tree)`,
`checkKey(root, tree, name)`, `saveResult(key, name, checkKey, tempDir, result)`, `latestResult(key, name, checkKey)`,
`ensureBuild(root, tree, key)`.

- [ ] Tests, in a temporary Git repo: an uncommitted `src` edit changes `appKey`; adding `src/a.test.ts` does not;
      editing `verify/checks/b.check.ts` changes b's `checkKey` and not a's; editing `verify/check.ts` changes both;
      `snapshot` leaves the real index untouched; `latestResult` returns the newest run, so a failure after a pass wins.
- [ ] Run `npx vitest run verify`: fails. Implement. Run again: passes. Commit.

### Task 2: Service

**Files:** Create `verify/lib/service.mjs` (process), `verify/lib/client.mjs`; test `verify/lib/service.test.mjs`.

**Produces:** `ensureService(): {url, id}`, `takeTurn(pool): Promise<release>`, `browserEndpoint(): string`,
`stopService()`. HTTP: `/__rr/info`, `/__rr/turn?pool=`, `/__rr/browser`, `/__rr/blank`, `POST /__rr/retire`; any other
path serves the build named by the `rr-build` cookie.

- [ ] Tests: two simultaneous `ensureService` calls give one pid; the 5th page turn waits until one is released; a
      killed holder's turn is granted to the next; unknown build is 404; `..` paths cannot leave the build; the process
      runs from the cache folder.
- [ ] Fail, implement, pass, commit.

### Task 3: CLI, fixtures and the first check

**Files:** Create `verify/cli.mjs`, `verify/playwright.config.ts`, `verify/check.ts`, `verify/data.ts`,
`verify/checks/requests.check.ts`; modify `package.json`, `package-lock.json`, `tsconfig.json`, `.gitignore`.

**Produces:** `test` with fixtures `app` (`open(seed)`, `section(name)`, `shot(name)`), `api` (`on(path, reply)`,
`calls`), `separate` (`open(seed)`, `crash()`); CLI `verify [names] [--base ref] [--fresh] [--out dir]`, `verify status`,
`verify stop`; names `typecheck`, `unit`, `rust` beside the browser checks.

- [ ] Write the Requests check, then the harness until it passes.
- [ ] Prove by running: a second run reuses; an app edit makes it stale; a broken app fails; a mid-run edit is not
      stored; a call to another host is blocked; a page error fails. Commit.

### Task 4: The rest of the library

**Files:** Create `verify/checks/{batch,testing,flows,tools,crash}.check.ts`.

- [ ] Each check drives its section's main path and asserts both the calls sent and what is shown. Commit.

### Task 5: Agent rules and proof

**Files:** Create `verify/README.md`; modify `AGENTS.md`, `.agents/orchestration.md`,
`.agents/roles/{implementer,tester,reviewer,panel}.md`.

- [ ] Rules: use the command; never start a browser directly; the reviewer reads existing results, then adds new checks.
- [ ] From a second worktree at the same commit: every result is reused and no browser starts. Two worktrees at once:
      one browser, never more than 4 page turns. Run typecheck, unit and build. Commit.
