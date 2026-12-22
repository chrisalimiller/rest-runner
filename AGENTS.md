# REST Runner

## Project
REST Runner is a local-first desktop app for sending REST/GraphQL requests, running CSV batches, authoring test suites, chaining visual flows, and building lookup tools. It runs on Tauri 2 (Rust 2021 backend in `src-tauri/` using `reqwest`, `rustls`, and OS `keyring`) with a TypeScript 5.9, React 19, and Vite 8 frontend (`src/`). Package managers are `npm` (`package-lock.json`) and `cargo` (`src-tauri/Cargo.lock`). Default branch: `main`. Commands: `npm install` (or `npm ci`), `npm run typecheck` (`tsc --noEmit`; no lint command or Prettier configuration), `npm run build` (`tsc --noEmit && vite build`), `npm test` (`vitest run`), `cargo test --manifest-path src-tauri/Cargo.toml` (requires `npm run build` first so `dist/` exists), `npm run tauri dev`, and `npm run tauri build`.

## Conventions
- TypeScript uses `strict: true`, `noUnusedLocals`, `noUnusedParameters`, and `noFallthroughCasesInSwitch`; 2-space indent, double quotes, semicolons, and explicit `type` imports.
- UI components live in `src/components/` (`PascalCase.tsx` with co-located `camelCase.css`); pure logic lives in `src/lib/` (`camelCase.ts`, no React UI code) with domain subfolders `flows/`, `scriptExport/`, `testing/`, and `tools/`.
- Unit tests are co-located (`*.test.ts`, `*.test.tsx`) and run in Vitest's `node` environment; Rust tests live in `src-tauri/src/` (`#[cfg(test)]`, `tls_tests.rs`).
- Storage helpers in `src/lib/storage.ts` validate parsed shapes and never throw; HTTP results use discriminated unions (`SendOutcome`); Tauri commands in `src-tauri/src/lib.rs` use `#[serde(rename_all = "camelCase")]`, return `Result<T, String>`, and offload blocking cert/keychain I/O with `spawn_blocking`. Secrets are stored in the OS keychain (`src-tauri/src/secrets.rs`), never plain `localStorage`.

## Agents
This project runs on pstack (`$PSTACK_HOME`) with Orca orchestration.

Set two local environment variables before using the pstack workflow. `PSTACK_HOME` points to the skills directory containing `poteto-mode/`. `REST_RUNNER_WIKI` points to the wiki directory containing `rest-runner/` and `_shared/`. Resolve those variables locally before opening files or briefing a worker. On Windows, use `$env:PSTACK_HOME` and `$env:REST_RUNNER_WIKI` in PowerShell. An already-running process can read the Windows user values with `[Environment]::GetEnvironmentVariable("PSTACK_HOME", "User")` and the equivalent call for the wiki.

Install the repository's local Git hooks with `git config --local core.hooksPath .githooks`. The pre-commit hook checks the staged snapshot for Windows user-directory paths. CI checks the tracked snapshot as well.
- **Orchestrator** (the thread I ask to orchestrate): read `.agents/orchestration.md` before anything else.
- **Child agent** (started by `orca orchestration worker-start`): your brief's first line points you to `$PSTACK_HOME/poteto-mode/worker.md`. Read it, then `.agents/roles/<your role>.md`, then `.agents/wiki.md`. Your brief plus your role file is the whole bar.
- Children never start agents by any route: subagent tools, `orca orchestration worker-start`, `orca agent launch`, or `orca worktree create --agent`. If a pstack skill tells you to spawn one, do that step yourself.
- Children never ask the human questions. Make the reversible choice, then report what you chose and why. A child that is truly blocked asks its coordinator with `orca orchestration ask`.
- Children finish with `worker_done` as their injected Orca preamble says. The role's Return format is the report: write it as your reply before sending `worker_done`.
- Never put secrets, tokens, or credentials in code, briefs, commits, or the wiki.
- Every PR carries artifacts that prove the change, such as before and after screenshots for UI. Follow the Artifacts rule under Commits and PRs in `.agents/orchestration.md`, even outside orchestration.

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
Rules: `.agents/wiki.md`. Children write exactly one file there, their own inbox note. The orchestrator writes everything else.
