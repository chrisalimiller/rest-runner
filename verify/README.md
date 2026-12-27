# Verify

`npm run verify` checks REST Runner with one hidden browser shared by every agent and worktree on the computer.

```
node verify/cli.mjs                    typecheck, unit tests and every browser check
node verify/cli.mjs requests flows     only these (also: typecheck, unit, rust)
node verify/cli.mjs status             what is already proven for the code as it is now
node verify/cli.mjs requests --base origin/main --out <folder>
                                       the same check before and after, with its pictures copied to <folder>
node verify/cli.mjs requests --fresh   run again even when a pass is stored
```

`npm run verify` is the same as the first line. Use `node` when you add names or options: npm in PowerShell drops the
`--` that passes them on.

A worktree needs its packages first (`npm ci`). Uncommitted files count, so there is no need to commit before a run.

## What is reused

- **Builds.** Identical frontend code is built once, whichever worktree asks.
- **Passes.** A pass counts while the app and the check are unchanged. Editing the app, that check, or a shared file in
  `verify/` makes it stale. A unit test does not, because it is not part of the app. `typecheck`, `unit` and `rust` read
  the whole repo, so any edited file makes them stale.
- **Never:** a failed or empty run, a browser check with a skipped test, or one whose files changed while it ran.

## Adding a check

One file per subject in `verify/checks/<name>.check.ts`. The file name is the name you run. Playwright's
[locators and assertions](https://playwright.dev/docs/writing-tests) all work.

```ts
import { expect, test } from "../check";

test("shows a server error", async ({ app, api }) => {
  api.on("GET /local/people", { status: 500, json: { error: "down" } });
  await app.open();
  await app.page.getByText("List people", { exact: true }).click();
  await app.root.getByRole("button", { name: /^Send/ }).click();
  await expect(app.root.getByText("500").first()).toBeVisible();
  expect(api.calls).toEqual(["GET /local/people"]);
  await app.shot("server-error");
});
```

- `app.open(seed)` stores made-up data and starts the app. The seed and its defaults are in `data.ts`.
- `app.root` is the window without the side panels and the status bar. The page that is not on screen is hidden, not gone.
- `app.goTo("Runs")` changes the page, `app.sidebar` is the sidebar of the Library, and `app.section(name)` shows the open suite, flow,
  tool or request, or opens the first one. `app.history()` lists the sent requests in Quick open.
- `app.command(name)`, `app.stored(key)` and `app.shot(name)` are in `check.ts`. `app.page` is the
  Playwright page, for example `app.page.setViewportSize({ width: 900, height: 600 })`.
- `app.paste(field, text, from, to)` copies and pastes with the keyboard. Use it for every paste: all checks share one clipboard.
- `copyRun(app.page, { count, bytes })` in `runs.ts` fills the store with copies of one saved run, for long lists and
  measures. `everyStoredByte(app.page)` is there too, to look for a secret.
- `api.on(call, reply)` answers a request and `api.calls` lists what was sent. `delayMs` holds an answer back.
- `separate` starts a browser of its own and can `crash()` it. Only one runs at a time, so use it only for crashes.
- Save a download with `download.saveAs(info.outputPath("name"))`. `download.path()` does not work with a shared browser.
- A page error, a console error, or a request to any other host fails the check.
- Import only types from `src/`. With `--base`, a value would come from your version, not the one being checked.

Prove a new check can fail: run it on a version without the change (`--base`), or break the app for a moment
and restore it. Never commit the broken version.

## Failing on a number

Take `test` from `../measure` instead of `../check`. The test then runs alone: it takes every turn, so other checks,
builds and repo commands of all worktrees wait for it. `measure(name, { reset, run, done, count, limits })` repeats a
step 5 times after an uncounted first one. It reports the median time and spread, the 95th percentile frame, the longest
task over 50 ms and the elements that match `count`, and fails on a number over its limit. `status` shows the numbers.
See `checks/measure-tools.check.ts` and the comments in `measure.ts`.

Frames are 16.7 ms apart at best in this browser. A time ends on a frame, so it moves in steps of one: compare medians,
not single repetitions. Programs outside the service, such as an editor or a `vitest` started by hand, still disturb a
measure and can double a time. Set a limit at about three times the usual number, and prove that it catches a slowdown.
A step cannot load the page again, and a measured test cannot use `separate`.

## What it cannot prove

The app runs in a browser here. The OS keychain, native windows and dialogs, client certificates and requests sent by
Rust need `node verify/cli.mjs rust` or the desktop app itself. Say so in your report when a change touches them.

## How it works

`cli.mjs` makes keys from Git's content hashes (`lib/store.mjs`), builds what is missing (`lib/build.mjs`) and runs
Playwright. `lib/service.mjs` is one process per computer. It owns the browser, serves the builds, and hands out turns:
four checks at once, one build, crash check or repo command at a time, and a measured test alone. It starts when needed and exits after five
idle minutes. A killed agent gives its turn back. When a worktree needs another
version of the service, the running one finishes its runs and then makes way.

Builds, results and `service.log` are in the user's cache folder under `rest-runner-verify`, and are removed after 14
days. If port 47631 is taken, set `RR_VERIFY_PORT`.
