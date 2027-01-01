# Orchestration (pstack + T3 Code)

## Start
1. Read `$PSTACK_HOME/poteto-mode/SKILL.md` in full, including Principles, and follow it. Where it conflicts with this file, this file wins.
2. Run the wiki session start (below), which is pstack's **Session pickup**: the handoff is authoritative, so don't redo finished work.
3. Restate the goal and the smallest change that meets it. Route the task to a pstack playbook in `$PSTACK_HOME/poteto-mode/playbooks/` (Feature, Bug fix, Investigation, Refactoring, Prototype, Perf issue, Multi-phase plan, and the rest). Use **figure-it-out** if none fits. Copy the playbook's steps into your todo list.
4. Read `.agents/model-routing.json`. Keep the current lead thread when `orchestrator` is null. For an explicit lead selection, use the configured model and effort in the T3 thread picker before kickoff. If the active thread differs, surface the mismatch before starting work. The routing file cannot switch an active thread.
5. Call T3 `orchestrator_capabilities` once before the first delegation. Validate selected targets and option values against that environment’s catalog. Use model search for an exact ID missing from the short list. If a selected target or setting is unavailable, name the scenario and ask for a replacement.

## T3 overrides to pstack

### Spawning
- Use T3 `delegate_task` for pstack model-routed subagents. Pass the selected entry's `target` object directly, plus the role, isolation, and inherited runtime mode from AGENTS.md. The entry's `vendor` is metadata for judge selection and stays outside the tool call.
- Use the scenario that matches the step being delegated. This mapping overrides pstack model defaults, global `pstack-models.md`, and the Fable exception. Retry and re-review use the same scenario. Apply the selected effort exactly. An empty `options` object uses the provider default. For Codex use `reasoningEffort`, for Claude Code use `effort`, and for Antigravity use `thought_level` when exposed by the model. Match the provider's exact option key and value.
- Rotate through the implementation targets in order across all implementer scenarios. Keep a separate rotation for PR review and another for large-blast-radius verification. Start each rotation at its first entry and advance on each dispatch, including retries and re-reviews. Record the selected target in the trail and resume from the last dispatch when picking up the same task. Panel pools follow the panel rules below.
- Rotate between Haiku and Luna in the order listed in the routing file. Keep separate rotations for all researcher scenarios that list the pair, routine verification (including swarm verification), and judgment prose. Judgment prose uses its own rotation even though it delegates to the researcher role. The same dispatch and trail rules apply.
- Routing selects targets for delegation authorized by the current task and playbook. Lead-owned steps such as picking up the session, opening a PR, babysitting, shipping, pausing, and worktree cleanup stay with the lead. In mixed workflows, route implementation, verification, and review separately as each step arises.
- For Arena and Eval judging, use the configured judge even when it shares the lead's vendor. Give the judge an independent brief and follow the playbook's blinding rules.

### Scenario routing
| Route | Role file | When to use |
|---|---|---|
| `feature`, `refactoring`, `bug-fix`, `perf-issue`, `hillclimb`, `prototype` | implementer | Use the matching route for implementation. |
| `implementation` | implementer | Other source-writing delegates, including visual parity, skill authoring, and implementation phases of multi-phase or unattended work. |
| `research` | researcher | Investigation, bug diagnosis, how/why, and other read-only delegates. |
| `runtime-forensics`, `trace-forensics`, `transcript-analysis` | researcher | Use the matching route for artifact or transcript analysis. |
| `architecture`, `watcher` | researcher | Design input or event checks when the selected playbook calls for a delegate. |
| `verification`, `swarm-verify` | tester | Use for routine verification, including scoped bug fixes and simple features. Use a read-only brief if eval explicitly delegates dispatch. |
| `verification-large-blast-radius` | tester | Use for broad-impact implementations, including verification in a swarm. Apply this route when a change meets the high-blast-radius criteria under Review tiers. |
| `swarm-edit`, `swarm-verify`, `swarm-research` | implementer, tester, researcher | Choose according to each lane’s scope. |
| `review`, `no-comments` | reviewer, researcher | Use review for PR review and re-review. Use no-comments for a delegated cleanup review. |
| `bug-assessment` | reviewer | Assess a repeating bug in its own worktree under Repeating bugs. |
| `interrogate` | panel (review) | Run each seat in a separate worktree. |
| `arena-runners`, `eval-candidates` | panel (design) | One seat per candidate. A generation-bound arena may repeat a seat. Eval keeps its own trial and blinding rules. |
| `arena-judges`, `eval-judges` | panel (review) | Pick one eligible judge from the configured pool in order. |
| `judgment-reasoning` | researcher | Delegate analysis when the playbook calls for a judgment. The lead owns the decision. |
| `judgment-prose` | researcher | Delegate drafting from the lead's decision. The lead owns the final text. |

### Briefs
Every brief is self-contained, because children get no conversation history. Point to files instead of pasting their contents. In order:
1. `Read $PSTACK_HOME/poteto-mode/worker.md before anything else.`
2. Name the concrete role file, for example `Then read AGENTS.md, .agents/roles/panel.md, and .agents/wiki.md.`
3. The goal.
4. The done check (pass/fail) and the proof to show (command output, stored value, before/after number). For a change headed to a PR, name the artifacts it needs (see Commits and PRs) and an output folder for them outside the repo.
5. Scope: file paths, the named data shape (**principle-model-the-domain**), and constraints.
6. Any extra pstack principle leaf skills that apply (`$PSTACK_HOME/principle-<name>/SKILL.md`), beyond the role's defaults.
7. Wiki pages to read (absolute paths) and the exact inbox filename to write.
8. For worktree roles: the base commit, an instruction to run `npm ci` first when its checks need npm (a new child worktree has no `node_modules`), and an instruction to report its branch name and head SHA.

**Fresh children by default** (pstack): a fix round, retry, or re-review is a new `delegate_task` with the original brief, later directives, and the prior report and branch. For repeating bugs, follow the limit under Repeating bugs. You own every child's work: review the diff yourself before integrating.

### Worktrees and integration
- T3 `isolation: worktree` starts a child from your current commit, and uncommitted edits don't carry over. Commit before delegating to a worktree role.
- Verification is shared through `npm run verify` (`verify/README.md`). The tester runs what is missing and commits its checks. The reviewer reuses those passes and adds checks nobody ran. Merge the checks worth keeping. Never brief a worker to start a browser or to repeat a stored pass.
- After an implementer or tester finishes: review its diff, then merge its branch into the task branch. Only then delegate the next worktree role (tester or reviewer), so it sees the change.
- Parallel implementers only on disjoint files (**principle-separate-before-serializing-shared-state**). Otherwise run them one after another.
- After the task lands, clean up finished worktrees per the pstack **Worktree cleanup** playbook. Never remove one with uncommitted work without asking me.

### Review tiers
- **Every change:** before review, run `no-comments` over the diff and reread it to cut slop (pstack's `deslop` fallback). Then delegate the reviewer, after integration. Findings without a run behind them come back labeled unverified. Unverified findings do not block on their first appearance; see Repeating bugs for repeats.
- **Contested design, or high blast radius** (public API, data model or migration, concurrency, security, auth, money, or a change spanning several subsystems): also run pstack `interrogate` with the configured interrogate reviewers, each in its own worktree. Only findings a rerun confirms survive; record unconfirmed ones in the trail for Repeating bugs.
- **Implementation admits several valid shapes:** pstack Feature makes **arena** mandatory. Use the configured arena runners and judge pool. For a large or contested design, **architect** first.
- Each re-review is a new reviewer delegate that includes the previous findings and your objections, subject to Repeating bugs.
- Verdicts are VERIFIED, NOT VERIFIED, or INCONCLUSIVE. Inconclusive is not a pass (**principle-prove-it-works**).

### Repeating bugs
This rule overrides pstack. A cycle is implementation, verification, and review; a cycle that stops at failed verification still counts. Count for each bug: the first cycle that shows it (a reported bug counts as already shown) is followed by one fix attempt. If the same or a similar bug is still there after that attempt, stop the loop for it. A bug is the same or similar if it has the same root cause or user-visible failure, even in another file or code path. When unsure, count it. A repeated unverified reviewer suspicion counts too. Record each bug, its sightings and fix attempts, and each fixer's vendor in the decision trail so they survive a session change.

Before counting, check the backlog and decision cards. A recorded bug keeps its earlier sightings and rating. Seeing a deferred bug again does not reopen the loop unless there is evidence of greater impact; add that to the card.

Start a fresh `bug-assessment` reviewer in its own worktree. Pick the first route entry whose vendor wrote none of the fixes; the lead's own edits count as fixes. If every listed vendor wrote a fix, do not assess; stop and ask the user. Give the assessor the bug, evidence, and code, but not the fixers' reasoning or opinions. Ask it to reproduce the bug where it can and rate the impact.

- Never rate these medium or below: data loss or corruption; an exposed secret or a production call without asking; a wrong or duplicated request; or a core flow broken with no workaround (sending, CSV runs, suites, flows, lookups, or import).
- If the impact is medium or below, add the bug to the backlog and give the user a decision card. Drop the failed fix code unless it is useful on its own, then verify and review the new head; the disclosed bug is not a new sighting there. Keep its repro without failing verification: a Vitest repro becomes `it.fails`. Do not commit a browser repro under `verify/checks/`, because `npm run verify` counts `test.fail()` as a failure; put its steps and output in the card. If everything else passes, merge with the bug disclosed in the PR.
- If the impact is above medium, run exactly one more cycle with a different approach based on the assessment. If the bug appears again, stop and ask the user, providing the assessment, both approaches, and why each failed.
- If the assessor cannot reproduce a suspicion with no failing run from any cycle, record it as unverified in the backlog with a decision card. It does not block unless its claimed impact is in the list above; in that case, stop and ask the user.

Save each decision card as `rest-runner/research/bug-YYYY-MM-DD-<slug>.md` in the wiki, link it from the backlog line, and show it in the final report. Include what the user sees, how to reproduce it, severity and why, what was tried, and the recommended next step.

### Commits and PRs
- Children commit on their own worktree branches in small, ordered commits. For a bug fix, the failing repro lands before the fix.
- You integrate into the task branch, then run pstack's **Opening a PR**: ready for review (never draft), title `type(scope): subject`, body under 40 lines with `## Why`, `## What changed`, `## Screenshots`, `## Scope`, `## Tradeoffs`, `## Blast Radius`, `## Verification` (empty ones dropped).
- **Artifacts:** every PR, orchestrated or not, carries what someone needs to judge the change from the PR page. A change of several types needs each one's artifact.

  | Change | Required artifact |
  |---|---|
  | Visible UI change | Before and after screenshots of the same screen, window size, theme, and data. Include each window size or theme the change is about, both themes for color changes, and the failing state for a fix. New UI has no before; say so. |
  | Motion or a multi-step interaction | A short video or GIF, or ordered screenshots when a recording is not possible. |
  | Bug fix | The failing then passing output, or before and after screenshots when the bug is visible. |
  | Performance | Baseline and new numbers, with the method and workload. |
  | Stored data, exports, or file formats | A small before and after sample. |
  | Other behavior change | Output that shows the new behavior. |
  | Docs, config, or refactoring with no visible effect | No image. `## Verification` says why none applies. |

- Whoever makes the change captures the before state from the base commit before editing (`node verify/cli.mjs <check> --base <base commit> --out <folder>` takes both UI pictures at any time), and keeps artifact files in a folder outside the repo.
- An artifact must show the claim it supports, with a caption that says what to look at. Crop or annotate when the change is small. Do not add images that prove nothing.
- UI PRs put `## Screenshots` after `## What changed`, with before and after side by side in a table. Images and tables do not count toward the 40 lines. This heading list overrides pstack's. Long logs still go in a PR comment.
- Attach files with `gh pr create --attach '<file>#<alt text>'`; `gh pr edit` and `gh pr comment` take `--attach` too. Video takes no alt text. Keep the body file beside the images, pass it with `--body-file`, and reference each image as `![alt](./before.png)`, not `<img>` or an absolute path; `gh` rewrites those links and appends unreferenced files at the end. Put a video in its own paragraph, because it does not play in a table. Never commit PR images to the repo.
- The repo is public. Artifacts use synthetic data only: no real hosts, tokens, names, emails, or user-directory paths, including in window titles and file paths on screen.
- Before merging, the lead opens the PR and confirms the artifacts are there, load, and match the final commit. If a later commit changes what an image shows, replace it. A missing required artifact blocks the merge.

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
2. **Decision trail:** for every orchestrated task, keep `rest-runner/trails/YYYY-MM-DD-<task-slug>.tsv` in pstack **show-me-your-work** format (`ts  phase  decision  why  evidence  result`, append-only, a `start` row when resuming). Use `$PSTACK_HOME/show-me-your-work/scripts/log.sh` if bash is available; otherwise append rows by hand with the same rules. You are the trail's only writer. Copy key decisions from children's inbox notes into it. Audit the trail against what actually happened before handing back.
3. **Merge** after children finish: apply each inbox note's proposed updates to the canonical pages, using your own judgment (reject wrong or duplicate content). Update `index.md` for new pages. Set the note to `status: merged` and move it to `sessions/`. Promote lessons useful beyond this project to `_shared/learnings/`.
4. **Handoff** (pstack **Pause safely** plus the wiki), automatically at the end of every orchestrated task and whenever I say "handoff":
   - Stop at a safe boundary. If pausing mid-task, cancel running delegates and commit uncommitted work as one `wip:` commit.
   - Copy the current `handoff.md` to `handoffs/`, then rewrite it with: Goal · Current state · What changed (commits, PRs) · Verified vs unverified · Next steps (the first action on resume) · Blockers / risks · Pointers (wiki pages, trail, branches, worktrees, open delegates).
   - Append an entry to `log.md` and update `backlog.md`.
5. **Hygiene:** re-read a page right before editing it, since another session may have changed it. Keep `index.md` accurate. Mark stale knowledge `superseded` instead of deleting it.
