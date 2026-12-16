# REST Runner

## Project
REST Runner is a local-first desktop app for sending REST/GraphQL requests, running CSV batches, authoring test suites, chaining visual flows, and building lookup tools. It runs on Tauri 2 (Rust 2021 backend in `src-tauri/` using `reqwest`, `rustls`, and OS `keyring`) with a TypeScript 5.9, React 19, and Vite 8 frontend (`src/`). Package managers are `npm` (`package-lock.json`) and `cargo` (`src-tauri/Cargo.lock`). Default branch: `main`. Commands: `npm install` (or `npm ci`), `npm run typecheck` (`tsc --noEmit`; no lint command or Prettier configuration), `npm run build` (`tsc --noEmit && vite build`), `npm test` (`vitest run`), `cargo test --manifest-path src-tauri/Cargo.toml` (requires `npm run build` first so `dist/` exists), `npm run tauri dev`, and `npm run tauri build`.

## Conventions
- TypeScript uses `strict: true`, `noUnusedLocals`, `noUnusedParameters`, and `noFallthroughCasesInSwitch`; 2-space indent, double quotes, semicolons, and explicit `type` imports.
- UI components live in `src/components/` (`PascalCase.tsx` with co-located `camelCase.css`); pure logic lives in `src/lib/` (`camelCase.ts`, no React UI code) with domain subfolders `flows/`, `scriptExport/`, `testing/`, and `tools/`.
- Unit tests are co-located (`*.test.ts`, `*.test.tsx`) and run in Vitest's `node` environment; Rust tests live in `src-tauri/src/` (`#[cfg(test)]`, `tls_tests.rs`).
- Storage helpers in `src/lib/storage.ts` validate parsed shapes and never throw; HTTP results use discriminated unions (`SendOutcome`); Tauri commands in `src-tauri/src/lib.rs` use `#[serde(rename_all = "camelCase")]`, return `Result<T, String>`, and offload blocking cert/keychain I/O with `spawn_blocking`. Secrets are stored in the OS keychain (`src-tauri/src/secrets.rs`), never plain `localStorage`.

## Agents
This project runs on pstack (`C:/Users/Chris/.claude/skills`) with T3 Code orchestration.
- **Orchestrator** (the thread I ask to orchestrate): read `.agents/orchestration.md` before anything else.
- **Child agent** (started by `delegate_task`): your brief's first line points you to `C:/Users/Chris/.claude/skills/poteto-mode/worker.md`. Read it, then `.agents/roles/<your role>.md`, then `.agents/wiki.md`. Your brief plus your role file is the whole bar.
- Children never start subagents. If a pstack skill tells you to spawn one, do that step yourself.
- Children never ask the human questions. Make the reversible choice, then report what you chose and why.
- Never put secrets, tokens, or credentials in code, briefs, commits, or the wiki.

## Agent roles
Role and isolation come from this table. Model and effort come from `.agents/model-routing.json`. Every delegate uses `runtimeMode: "inherit"`.

| Role file | T3 role | Isolation | Scope |
|---|---|---|---|
| implementer | implementation | worktree | Edits scoped source and tests. Commits on its branch. |
| researcher | research | shared | Reads project files, may search the web, and reports findings. |
| tester | test | worktree | Edits test files, runs verification, and commits on its branch. |
| reviewer | review | worktree | Reviews changes and writes proof tests or scripts. Labels unproven findings. |
| panel | design (runners) or review (adversaries and judges) | worktree | Arena and eval candidates may edit their assigned sandbox. Adversaries and judges review within their briefs. |

## Wiki
Project wiki: `C:/Users/Chris/OneDrive/Documents/Obsidian Vault/llm-wiki/rest-runner/`  ·  Shared wiki: `C:/Users/Chris/OneDrive/Documents/Obsidian Vault/llm-wiki/_shared/`
Rules: `.agents/wiki.md`. Children write exactly one file there, their own inbox note. The orchestrator writes everything else.
