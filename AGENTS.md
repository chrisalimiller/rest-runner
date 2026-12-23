# REST Runner

## Project
REST Runner is a local-first desktop app for sending REST/GraphQL requests, running CSV batches, authoring test suites, chaining visual flows, and building lookup tools. It runs on Tauri 2 (Rust 2021 backend in `src-tauri/` using `reqwest`, `rustls`, and OS `keyring`) with a TypeScript 5.9, React 19, and Vite 8 frontend (`src/`). Package managers are `npm` (`package-lock.json`) and `cargo` (`src-tauri/Cargo.lock`). Default branch: `main`. Commands: `npm install` (or `npm ci`), `npm run typecheck` (`tsc --noEmit`; no lint command or Prettier configuration), `npm run build` (`tsc --noEmit && vite build`), `npm test` (`vitest run`), `npm run verify` (shared checks, see Verification), `cargo test --manifest-path src-tauri/Cargo.toml` (requires `npm run build` first so `dist/` exists), `npm run tauri dev`, and `npm run tauri build`.

## Conventions
- TypeScript uses `strict: true`, `noUnusedLocals`, `noUnusedParameters`, and `noFallthroughCasesInSwitch`; 2-space indent, double quotes, semicolons, and explicit `type` imports.
- UI components live in `src/components/` (`PascalCase.tsx` with co-located `camelCase.css`); pure logic lives in `src/lib/` (`camelCase.ts`, no React UI code) with domain subfolders `flows/`, `scriptExport/`, `testing/`, and `tools/`.
- Unit tests are co-located (`*.test.ts`, `*.test.tsx`) and run in Vitest's `node` environment; Rust tests live in `src-tauri/src/` (`#[cfg(test)]`, `tls_tests.rs`).
- Storage helpers in `src/lib/storage.ts` validate parsed shapes and never throw; HTTP results use discriminated unions (`SendOutcome`); Tauri commands in `src-tauri/src/lib.rs` use `#[serde(rename_all = "camelCase")]`, return `Result<T, String>`, and offload blocking cert/keychain I/O with `spawn_blocking`. Secrets are stored in the OS keychain (`src-tauri/src/secrets.rs`), never plain `localStorage`.

## Setup
This project runs on pstack with Orca orchestration. Before using the pstack workflow, set two local environment variables: `PSTACK_HOME` is the skills directory containing `poteto-mode/`; `REST_RUNNER_WIKI` is the wiki directory containing `rest-runner/` and `_shared/`. Resolve them before opening those files or briefing a worker. On Windows use `$env:NAME`, or `[Environment]::GetEnvironmentVariable("NAME", "User")` in an already-running process.
Install the local Git hooks with `git config --local core.hooksPath .githooks`. The pre-commit hook and CI reject Windows user-directory paths.

## Who are you
Take the first that matches.
- **Worker**: your prompt has Task and Dispatch IDs. Follow that preamble. Read `$PSTACK_HOME/poteto-mode/worker.md`, then `.agents/roles/<your role>.md` if your brief names a role, then `.agents/wiki.md`. Your brief plus your role file is the whole bar.
  - Never start agents, by subagent tools or any Orca command. If a pstack skill says to spawn one, do that step yourself.
  - Never ask the human. Make the reversible choice and report what you chose and why. If truly blocked, ask your coordinator.
  - The role's Return format is your report: write it as your reply before sending `worker_done`.
- **Bot**: you are running as an Orca bot. Your bot instructions apply first, then this file. Read the wiki's `rest-runner/handoff.md` before work (when coordinating, after `.agents/orchestration.md`). The wiki is the project memory; keep only your own habits in bot memory. If asked to orchestrate, also follow Coordinator.
- **Coordinator**: you are asked to orchestrate. Read `.agents/orchestration.md` before anything else. A chat or bot asked to orchestrate follows this.
- **Chat**: none of the above. Work directly; do not start agents unless asked.

## Verification
Check changes with `npm run verify`, not with your own scripts. It shares one browser, the builds and the passes between all agents. Read `verify/README.md` before the first use.
- Run `node verify/cli.mjs status` first. Don't repeat a pass it lists; it is for exactly this code.
- Never start Chrome, Edge, Playwright, a dev server or a browser script yourself for a check. Add a file to `verify/checks/`.
- If a check cannot be written this way, say what is missing in your report.
- The desktop shell (keychain, native windows, Rust networking) is outside it. Start the desktop app only when the change needs it, one at a time.

## Safety
- Never put secrets, tokens or credentials in code, briefs, commits or the wiki.
- Every PR carries artifacts that prove the change, such as before and after screenshots for UI. Follow the Artifacts rule under Commits and PRs in `.agents/orchestration.md`, even outside orchestration; the rest of that section is for the coordinator.

## Agent roles
Role and isolation come from this table. Agent, model, and effort come from `.agents/model-routing.json`.

| Role file | Isolation | Scope |
|---|---|---|
| implementer | new child worktree | Edits scoped source and tests. Commits on its branch. |
| researcher | current worktree | Reads project files, may search the web, and reports findings. |
| tester | new child worktree | Edits test files, runs verification, and commits on its branch. |
| reviewer | new child worktree | Reviews changes and writes proof tests or scripts. Labels unproven findings. |
| panel | new child worktree | Arena and eval candidates may edit their assigned sandbox. Adversaries and judges review within their briefs. |

## Wiki
Project wiki: `$REST_RUNNER_WIKI/rest-runner/`  ·  Shared wiki: `$REST_RUNNER_WIKI/_shared/`
Rules: `.agents/wiki.md`. Workers write exactly one file there, their own inbox note. The coordinator writes everything else; a chat or bot that is not coordinating only reads it unless asked.
