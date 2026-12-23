# Shared verification for agents

Status: approved in conversation, 2026-12-23.

## Why

Agents that check REST Runner each write a browser driver and start their own Chrome. Two task folders held 796 check
scripts, 370 of them exact duplicates, and 73 that start a browser. Nothing limits how many run at once, and a reviewer
repeats what QA already proved. The computer slows down and the effort does not improve the review.

## Goals

- One command, `npm run verify`, for implementers, testers and reviewers in any worktree.
- One hidden browser for the whole computer, at most four checks at a time, closed when idle.
- Identical code is built once. A before/after comparison uses the same store.
- A pass is reused while the code and the check are unchanged. The reviewer reads it and writes new checks.
- A committed library of checks for Requests, Batch, Testing, Flows and Tools.

## Non-goals

- Proving the installed desktop app: keychain, native windows, Rust networking. That stays a separate step.
- Running browser checks in CI.
- Moving the old scripts over.

## Must not happen

- A stale or failed result shown as a pass.
- One check seeing another's data, or a check reaching a real host.
- Browsers or servers left running after a crash.

## Approaches

1. **Playwright with one shared browser and a result store (chosen).** Standard API, isolated sessions, screenshots.
   Costs one dev dependency and a small service that shares the browser.
2. **Tidy up the existing hand-written driver.** No dependency, but we maintain waiting, input and isolation ourselves.
3. **Plain Playwright in each worktree.** Least code, but every worktree starts its own browser and repeats every check,
   which is the problem being solved.

## Design

- **Service.** The first run starts it and it exits when idle. It owns the browser, serves stored builds and hands out
  turns. A turn ends when its connection closes, so a crashed agent cannot hold one.
- **Builds.** Stored outside the repo under a key made from the Git content of the frontend inputs. Unit tests are left
  out of the key, so adding one does not make browser results stale. Uncommitted work counts.
- **Checks.** One file per check in `verify/checks/`. Each test gets its own session, seeded data and a fake API at
  `http://api.example.test`. Requests to any other host are blocked. Page errors fail the check.
- **Results.** Stored per build and per check version, with test names, branch, time and screenshots. Only a full pass is
  reused. A failed, skipped or interrupted run is not. `--fresh` runs again.
- **Before and after.** `--base <ref>` also runs the check on that version. A failure there is reported, not fatal.
- **Crash tests.** They get a separate browser, one at a time.
- **Typecheck, unit and Rust tests.** They use the same result store, because the reviewer repeats those too. This part
  is the builder's reading of "reuse the QA checks instead of re-running them".
- **Agent rules.** The role files and `AGENTS.md` point to the command, and forbid starting a browser directly. The
  reviewer reads existing results and the checks behind them, then writes checks for what they miss.

## Left to the builder

File layout, port, idle time, store location and cleanup, and the exact checks in the starting library.
