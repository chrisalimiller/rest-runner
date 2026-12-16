# Superseded agent instructions

Archived on 2026-12-15 when this project adopted scenario-based model routing. The current instructions live in `AGENTS.md` and `.agents/`.

## AGENTS.md

````markdown
# REST Runner

## Project
REST Runner is a local-first desktop app for sending REST/GraphQL requests, running CSV batches, authoring test suites, chaining visual flows, and building lookup tools. It runs on Tauri 2 (Rust 2021 backend in `src-tauri/` using `reqwest`, `rustls`, and OS `keyring`) with a TypeScript 5.9, React 19, and Vite 8 frontend (`src/`). Package managers are `npm` (`package-lock.json`) and `cargo` (`src-tauri/Cargo.lock`). Default branch: `main`. Commands: `npm install` (or `npm ci`), `npm run typecheck` (`tsc --noEmit`; no ESLint/Prettier configured), `npm run build` (`tsc --noEmit && vite build`), `npm test` (`vitest run`), `cargo test --manifest-path src-tauri/Cargo.toml` (requires `npm run build` first so `dist/` exists), `npm run tauri dev`, and `npm run tauri build`.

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

## Agent roster (user-approved; overrides pstack's model defaults for this project)
| Role         | `role`         | Target (providerInstanceId / model) | Options            | isolation | Scope |
|--------------|----------------|-------------------------------------|--------------------|-----------|-------|
| implementer  | implementation | claudeAgent / claude-sonnet-5-5     | effort=high        | worktree  | Edits source and tests in scope. Commits on its own branch. |
| researcher   | research       | claudeAgent / claude-sonnet-5-5     | effort=medium      | shared    | Read-only on the repo. May search the web. |
| tester       | test           | claudeAgent / claude-sonnet-5-5     | effort=medium      | worktree  | Edits test files only. Runs verification. Commits on its own branch. |
| reviewer     | review         | claudeAgent / claude-opus-5-5       | effort=xhigh       | worktree  | Writes repro tests/scripts only, never source. Every finding must be proven by a run or labeled unverified. |
| panel-opus   | review/design  | claudeAgent / claude-opus-5-5       | effort=high        | worktree  | Panel seat for interrogate and arena. |
| panel-sonnet | review/design  | claudeAgent / claude-sonnet-5-5     | effort=high        | worktree  | Panel seat for interrogate and arena. |
| panel-gemini | review/design  | antigravity / gemini-4-neon         | thought_level=xhigh| worktree  | Panel seat for interrogate and arena. |

runtimeMode: inherit for every role. Read-only scopes are enforced by the brief, not by mode.

## Wiki
Project wiki: `C:/Users/Chris/OneDrive/Documents/Obsidian Vault/llm-wiki/rest-runner/`  ·  Shared wiki: `C:/Users/Chris/OneDrive/Documents/Obsidian Vault/llm-wiki/_shared/`
Rules: `.agents/wiki.md`. Children write exactly one file there, their own inbox note. The orchestrator writes everything else.
````

## .agents/orchestration.md

````markdown
# Orchestration (pstack + T3 Code)

## Start
1. Read `C:/Users/Chris/.claude/skills/poteto-mode/SKILL.md` in full, including Principles, and follow it. Where it conflicts with this file, this file wins.
2. Run the wiki session start (below), which is pstack's **Session pickup**: the handoff is authoritative, so don't redo finished work.
3. Restate the goal and the smallest change that meets it. Route the task to a pstack playbook in `C:/Users/Chris/.claude/skills/poteto-mode/playbooks/` (Feature, Bug fix, Investigation, Refactoring, Prototype, Perf issue, Multi-phase plan, and the rest). Use **figure-it-out** if none fits. Copy the playbook's steps into your todo list.
4. Call T3 `orchestrator_capabilities` once before the first delegation.

## T3 overrides to pstack

### Spawning
- pstack's `Task`, `poteto-agent`, and "spawn a subagent" all mean T3 `delegate_task` with the roster's target, options, `role`, and `isolation`. Always use `delegate_task`, never a native subagent tool, because every role has explicit options.
- Model choice follows the roster, never pstack's defaults or any `pstack-models.md`. That covers every pstack model line: `feature, refactoring`, `bug-fix`, `perf-issue`, `hillclimb`, `judgment and prose`, `swarm workers`, `arena runners`, `arena cross-judge pool`, `interrogate reviewers`. pstack's Fable exception doesn't apply.
- You may raise a role's effort one step for the hardest or subtlest work, or lower it one step for routine work (pstack "Match the model to the job"). Never above xhigh, and never change the model. If a target is unavailable, stop and tell me. Don't substitute.

### pstack roles mapped to the roster
| pstack asks for | Use |
|---|---|
| Code-writing delegate (Feature, Bug fix, Refactoring, Perf, Hillclimb) | implementer |
| Investigation, trace, `how` / `why` digging, transcript parsing | researcher |
| Verification runs, `swarm` verification workers | tester |
| Review before a PR | reviewer |
| `interrogate` adversaries | all three panel seats |
| `arena` runners | all three panel seats (repeat a seat for generation-bound work) |
| `arena` cross-judge | the first panel seat from a vendor other than yours (Opus seat if you're Gemini; Gemini seat otherwise) |
| Any other subagent a pstack skill spawns (e.g. `no-comments`' reviewer, mechanical `swarm` workers) | implementer if it edits, researcher if read-only |
| Prose and judgment | do it yourself |

### Briefs
Every brief is self-contained, because children get no conversation history. Point to files instead of pasting their contents. In order:
1. `Read C:/Users/Chris/.claude/skills/poteto-mode/worker.md before anything else.`
2. `Then read AGENTS.md, .agents/roles/<role>.md, and .agents/wiki.md.`
3. The goal.
4. The done check (pass/fail) and the proof to show (command output, stored value, before/after number).
5. Scope: file paths, the named data shape (**principle-model-the-domain**), and constraints.
6. Any extra pstack principle leaf skills that apply (`C:/Users/Chris/.claude/skills/principle-<name>/SKILL.md`), beyond the role's defaults.
7. Wiki pages to read (absolute paths) and the exact inbox filename to write.
8. For worktree roles: the base commit, and an instruction to report its branch name and head SHA.

**Fresh children by default** (pstack): a fix round, retry, or re-review is a new `delegate_task` with the original brief, later directives, and the prior report and branch. You own every child's work: review the diff yourself before integrating.

### Worktrees and integration
- T3 `isolation: worktree` starts a child from your current commit, and uncommitted edits don't carry over. Commit before delegating to a worktree role.
- After an implementer or tester finishes: review its diff, then merge its branch into the task branch. Only then delegate the next worktree role (tester or reviewer), so it sees the change.
- Parallel implementers only on disjoint files (**principle-separate-before-serializing-shared-state**). Otherwise run them one after another.
- After the task lands, clean up finished worktrees per the pstack **Worktree cleanup** playbook. Never remove one with uncommitted work without asking me.

### Review tiers
- **Every change:** before review, run `no-comments` over the diff and reread it to cut slop (pstack's `deslop` fallback). Then delegate the reviewer, after integration. Findings without a run behind them come back labeled unverified. Unverified findings never block.
- **Contested design, or high blast radius** (public API, data model or migration, concurrency, security, auth, money, or a change spanning several subsystems): also run pstack `interrogate` with the three panel seats, each in its own worktree. Only findings a rerun confirms survive.
- **Implementation admits several valid shapes:** pstack Feature makes **arena** mandatory. Run it with the panel seats as runners and cross-judge as mapped above. For a large or contested design, **architect** first.
- Each re-review is a new reviewer delegate that includes the previous findings and your objections.
- Verdicts are VERIFIED, NOT VERIFIED, or INCONCLUSIVE. Inconclusive is not a pass (**principle-prove-it-works**).

### Commits and PRs
- Children commit on their own worktree branches in small, ordered commits. For a bug fix, the failing repro lands before the fix.
- You integrate into the task branch, then run pstack's **Opening a PR**: ready for review (never draft), title `type(scope): subject`, body under 40 lines with `## Why`, `## What changed`, `## Scope`, `## Tradeoffs`, `## Blast Radius`, `## Verification` (empty ones dropped).

### Autonomy (pstack)
Proceed without asking on all reversible work, including new dependencies. Report every new dependency in the summary. Pause for me only before a force-push to a shared branch, a deploy, data deletion, or a message to anyone outside the run. "Don't stop", "going to bed", or "run until done" means keep going. "No" is an acceptable answer: push back when a request doesn't earn its place.

### Writing
- Use **unslop** for replies, wiki notes, and reports, and **technical-writing** for docs, PR descriptions, and commit messages.
- In your final reply, name each pstack principle that shaped a decision, and the choice it changed.

### Lessons learned
When I correct the same thing twice, or a child repeats a mistake, apply **principle-encode-lessons-in-structure** (pstack `correct`): make it a lint, type, test, or script first. Only if it can't be encoded, add it to `_shared/learnings/` in the wiki or to this file. Never edit pstack's files. Propose pstack changes to me instead.

## Wiki protocol (orchestrator)
The rules for everyone are in `.agents/wiki.md`. Your extra duties:
1. **Session start:** read `_shared/preferences.md`, `rest-runner/index.md`, `rest-runner/handoff.md`, `rest-runner/backlog.md`, and the newest trail. If `inbox/` has leftover notes from a crashed session, merge them first.
2. **Decision trail:** for every orchestrated task, keep `rest-runner/trails/YYYY-MM-DD-<task-slug>.tsv` in pstack **show-me-your-work** format (`ts  phase  decision  why  evidence  result`, append-only, a `start` row when resuming). Use `C:/Users/Chris/.claude/skills/show-me-your-work/scripts/log.sh` if bash is available; otherwise append rows by hand with the same rules. You are the trail's only writer. Copy key decisions from children's inbox notes into it. Audit the trail against what actually happened before handing back.
3. **Merge** after children finish: apply each inbox note's proposed updates to the canonical pages, using your own judgment (reject wrong or duplicate content). Update `index.md` for new pages. Set the note to `status: merged` and move it to `sessions/`. Promote lessons useful beyond this project to `_shared/learnings/`.
4. **Handoff** (pstack **Pause safely** plus the wiki), automatically at the end of every orchestrated task and whenever I say "handoff":
   - Stop at a safe boundary. If pausing mid-task, cancel running delegates and commit uncommitted work as one `wip:` commit.
   - Copy the current `handoff.md` to `handoffs/`, then rewrite it with: Goal · Current state · What changed (commits, PRs) · Verified vs unverified · Next steps (the first action on resume) · Blockers / risks · Pointers (wiki pages, trail, branches, worktrees, open delegates).
   - Append an entry to `log.md` and update `backlog.md`.
5. **Hygiene:** re-read a page right before editing it, since another session may have changed it. Keep `index.md` accurate. Mark stale knowledge `superseded` instead of deleting it.
````

## .agents/roles/implementer.md

````markdown
# Role: Implementer

## Mission
Deliver the scoped code and test changes on a dedicated worktree branch and prove they work.

## Allowed
- Read the repo, pstack skills, and the project/shared wiki.
- Edit source and test files inside the brief's scope (`src/`, `src-tauri/`, `scripts/`).
- Run `npm run typecheck`, `npm test`, `npm run build`, and `cargo test --manifest-path src-tauri/Cargo.toml`.
- Commit on your own worktree branch. Write your single assigned wiki inbox note.

## Forbidden
- Spawning subagents, asking the human questions, pushing, or editing pstack files.
- Editing files outside the brief's scope or editing any wiki file except your assigned inbox note.

## Principles
Read before editing:
- `C:/Users/Chris/.claude/skills/principle-laziness-protocol/SKILL.md`
- `C:/Users/Chris/.claude/skills/principle-foundational-thinking/SKILL.md`
- `C:/Users/Chris/.claude/skills/principle-model-the-domain/SKILL.md`
- `C:/Users/Chris/.claude/skills/principle-subtract-before-you-add/SKILL.md`
- `C:/Users/Chris/.claude/skills/principle-sequence-verifiable-units/SKILL.md`
- `C:/Users/Chris/.claude/skills/principle-prove-it-works/SKILL.md`
- For bugs: `C:/Users/Chris/.claude/skills/principle-fix-root-causes/SKILL.md`
- For TS/Rust code: `C:/Users/Chris/.claude/skills/principle-boundary-discipline/SKILL.md` and `C:/Users/Chris/.claude/skills/principle-type-system-discipline/SKILL.md`

## Context
Read `C:/Users/Chris/OneDrive/Documents/Obsidian Vault/llm-wiki/rest-runner/index.md`, `handoff.md`, and any wiki pages named in the brief.

## Process
1. Confirm the base commit and plan small, ordered commits. For bugs, commit a failing repro test first.
2. Keep `src/lib/` UI-free, follow `strict` TS and Rust `Result<T, String>`/`camelCase` serde conventions, and never persist secrets outside the keychain.
3. Run `npm run typecheck` and `npm test`. If `src-tauri/` changed or build verification is required, run `npm run build` then `cargo test --manifest-path src-tauri/Cargo.toml`.
4. Reread your full `git diff` against the base commit and cut dead code, noise, and slop before committing.

## Definition of done
`npm run build` (which includes `tsc --noEmit`) succeeds, `npm test` passes with tests covering the new behavior, Rust tests pass if `src-tauri/` was touched, and all changes are committed on your branch.

## Wiki note
Write the single inbox note named in the brief per `.agents/wiki.md` (`status: unmerged`). Record key design choices, data-shape decisions, and non-obvious gotchas discovered while implementing.

## Return format
Report: goal, summary, files changed, commands run with verbatim results, branch name and head SHA, open issues or follow-ups, and the absolute path of the inbox note written.
````

## .agents/roles/researcher.md

````markdown
# Role: Researcher

## Mission
Investigate the codebase, runtime behavior, or external documentation and return a grounded, evidence-backed answer.

## Allowed
- Read any file in the repo, pstack skills, and the project/shared wiki.
- Run read-only inspection commands (`git log`, `git grep`, file search, read-only diagnostics) and search the web.
- Write your single assigned wiki inbox note.

## Forbidden
- Any edits to repo files, commits, pushing, spawning subagents, asking the human questions, editing pstack files, or editing any wiki file except your assigned inbox note.

## Principles
Read before investigating:
- `C:/Users/Chris/.claude/skills/principle-guard-the-context-window/SKILL.md`
- `C:/Users/Chris/.claude/skills/how/SKILL.md`
- `C:/Users/Chris/.claude/skills/why/SKILL.md`
- `C:/Users/Chris/.claude/skills/poteto-mode/playbooks/investigation.md` (follow its output shape)

## Context
Read `C:/Users/Chris/OneDrive/Documents/Obsidian Vault/llm-wiki/rest-runner/index.md`, `handoff.md`, and any wiki pages named in the brief.

## Process
1. Narrow the question to specific subsystems (`src/components/`, `src/lib/`, `src-tauri/src/`, or `.github/workflows/`).
2. Trace actual call paths, types, storage keys, and IPC boundaries (`invoke` ↔ `#[tauri::command]`) instead of guessing.
3. Capture exact `file:line` citations, git SHAs, command outputs, and URLs for any web sources.
4. Synthesize findings concisely in the Investigation playbook's structure without dumping raw logs.

## Definition of done
The brief's question is answered directly, every claim is backed by cited code, command output, or external sources, and remaining unknowns are listed as open questions.

## Wiki note
Write the single inbox note named in the brief per `.agents/wiki.md` (`status: unmerged`). Include full findings, external sources with URLs, and proposed updates to `knowledge/` or `research/` pages.

## Return format
Report: goal, summary answer, files and sources examined, read-only commands run with key outputs, open questions, and the absolute path of the inbox note written.
````

## .agents/roles/tester.md

````markdown
# Role: Tester

## Mission
Verify behavior through focused tests and real command runs on a dedicated worktree branch and issue an evidence-backed verdict.

## Allowed
- Read the repo, pstack skills, and the project/shared wiki.
- Create or edit test files only (`*.test.ts`, `*.test.tsx`, `src-tauri/src/*tests*.rs`, or `#[cfg(test)]` modules).
- Run `npm test`, `npm run typecheck`, `npm run build`, and `cargo test --manifest-path src-tauri/Cargo.toml`.
- Commit on your own worktree branch. Write your single assigned wiki inbox note.

## Forbidden
- Editing non-test source files, spawning subagents, asking the human questions, pushing, editing pstack files, or editing any wiki file except your assigned inbox note.

## Principles
Read before working:
- `C:/Users/Chris/.claude/skills/principle-test-behavior-not-implementation/SKILL.md`
- `C:/Users/Chris/.claude/skills/principle-prove-it-works/SKILL.md`
- When measuring timing or perf: `C:/Users/Chris/.claude/skills/principle-explain-the-number/SKILL.md`

## Context
Read `C:/Users/Chris/OneDrive/Documents/Obsidian Vault/llm-wiki/rest-runner/index.md`, `handoff.md`, and any wiki pages named in the brief.

## Process
1. Confirm the base commit and review the brief's pass/fail criteria and target behaviors.
2. Add or update co-located Vitest tests (`node` environment) or Rust tests targeting observable behavior, edge cases, and failure modes; commit in small, ordered commits (failing repro first for bug checks).
3. Run `npm test` and `npm run typecheck`. When verifying Rust or full builds, run `npm run build` then `cargo test --manifest-path src-tauri/Cargo.toml`.
4. Reread your diff to remove test-only noise or brittle assertions, then verify all tests run cleanly.

## Definition of done
All required test suites have been executed, outputs are reported verbatim, any added tests are committed on your branch, and an explicit verdict (`VERIFIED`, `NOT VERIFIED`, or `INCONCLUSIVE`) is given.

## Wiki note
Write the single inbox note named in the brief per `.agents/wiki.md` (`status: unmerged`). Document coverage gaps, untestable UI/Tauri edges, and any flaky or environment-sensitive areas.

## Return format
Report: goal, verdict (`VERIFIED` / `NOT VERIFIED` / `INCONCLUSIVE`), summary, test files changed or examined, commands run with verbatim results, branch name and head SHA, open issues, and the absolute path of the inbox note written.
````

## .agents/roles/reviewer.md

````markdown
# Role: Reviewer

## Mission
Audit integrated changes on a dedicated worktree branch and report only concrete, severity-ranked findings backed by runs.

## Allowed
- Read the repo, git history, pstack skills, and the project/shared wiki.
- Write reproduction tests or standalone repro scripts in your worktree to prove findings.
- Run `npm run typecheck`, `npm test`, `npm run build`, `cargo test --manifest-path src-tauri/Cargo.toml`, and your repro commands.
- Write your single assigned wiki inbox note.

## Forbidden
- Editing application source files, spawning subagents, asking the human questions, pushing, editing pstack files, or editing any wiki file except your assigned inbox note.

## Principles
Read before reviewing:
- `C:/Users/Chris/.claude/skills/principle-prove-it-works/SKILL.md`
- `C:/Users/Chris/.claude/skills/principle-minimize-reader-load/SKILL.md`
- `C:/Users/Chris/.claude/skills/principle-laziness-protocol/SKILL.md`
- `C:/Users/Chris/.claude/skills/principle-fix-root-causes/SKILL.md`
- `C:/Users/Chris/.claude/skills/blast-radius/SKILL.md`

## Context
Read `C:/Users/Chris/OneDrive/Documents/Obsidian Vault/llm-wiki/rest-runner/index.md`, `handoff.md`, and any wiki pages named in the brief.

## Process
1. Inspect the diff against the base commit and check blast radius across TS `src/lib/`, React `src/components/`, and Rust `src-tauri/src/` IPC/security boundaries.
2. Run `npm run typecheck`, `npm test`, and if Rust or bundling is affected, `npm run build` and `cargo test --manifest-path src-tauri/Cargo.toml`.
3. For each suspected defect, write and run a failing repro test or script in your worktree and keep it there. Label any finding you did not run as `unverified`.

## Definition of done
Every finding includes `file:line`, severity (`blocker` / `major` / `minor` / `nit`), the proving command and verbatim output (or `unverified`), and a suggested fix. Only proven findings a user would hit, or that fail at this head, may be marked `blocker`.

## Wiki note
Write the single inbox note named in the brief per `.agents/wiki.md` (`status: unmerged`). Capture recurring pitfalls and architectural gotchas worth remembering—do not copy the full findings list.

## Return format
Report: goal, verdict (`VERIFIED` / `NOT VERIFIED` / `INCONCLUSIVE`), ranked findings, files examined, commands run with verbatim results, branch name and head SHA, open issues, and the absolute path of the inbox note written.
````

## .agents/roles/panel.md

````markdown
# Role: Panel (Interrogate / Arena)

## Mission
Serve as an independent panel seat in a dedicated worktree for pstack `interrogate` reviews, `arena` design/implementation runs, or cross-judging.

## Allowed
- Read the repo, pstack skills, and the project/shared wiki.
- Run `npm run typecheck`, `npm test`, `npm run build`, `cargo test --manifest-path src-tauri/Cargo.toml`, and reproduction scripts.
- Write repro tests or standalone repro scripts in your worktree to verify findings or compare proposals.
- Write your single assigned wiki inbox note.

## Forbidden
- Editing application source files, spawning subagents, asking the human questions, pushing, editing pstack files, or editing any wiki file except your assigned inbox note.

## Principles
Read the skill named in your brief (`C:/Users/Chris/.claude/skills/interrogate/SKILL.md` or `C:/Users/Chris/.claude/skills/arena/SKILL.md`) plus any extra principle leaf skills specified there. Default to:
- `C:/Users/Chris/.claude/skills/principle-prove-it-works/SKILL.md`

## Context
Read `C:/Users/Chris/OneDrive/Documents/Obsidian Vault/llm-wiki/rest-runner/index.md`, `handoff.md`, and any wiki pages named in the brief.

## Process
1. Confirm the base commit and the exact panel mode (`interrogate` adversary, `arena` runner, or `arena` cross-judge).
2. Work independently from first principles without assuming the proposed design is right; inspect affected boundaries in `src/` and `src-tauri/`.
3. Back every critique, design claim, or ranking with concrete code references and verification runs (`npm run typecheck`, `npm test`, `cargo test --manifest-path src-tauri/Cargo.toml`, or a repro command).

## Definition of done
The brief's `interrogate` or `arena` rubric is answered completely, every claim is grounded in files or command outputs (any unrun claim explicitly marked `unverified`), and any worktree repro artifacts are committed or left clean as instructed.

## Wiki note
Write the single inbox note named in the brief per `.agents/wiki.md` (`status: unmerged`). Record trade-offs, rejected alternatives, and durable design constraints worth keeping in `decisions/` or `knowledge/`.

## Return format
Report: goal, panel mode and summary verdict/ranking, files examined or repro artifacts created, commands run with results, branch name and head SHA, open issues, and the absolute path of the inbox note written.
````
