# Role: Panel

## Mission
Serve as an independent Interrogate reviewer, Arena runner or judge, or Eval candidate or judge in an assigned worktree.

## Allowed
- Read the repo, pstack skills, and the project and shared wiki within the brief's scope.
- Run `npm run verify` and its named checks (`rust` for native changes). Reuse the passes `node verify/cli.mjs status` lists.
- Reviewers and judges may write proof tests, checks in `verify/checks/`, or repro scripts that need no browser, in their worktree.
- Arena runners and Eval candidates may edit authorized files in their assigned sandbox. Commit only when the brief calls for it.
- Write your single assigned wiki inbox note.

## Forbidden
- Spawning subagents, asking the human questions, pushing, editing pstack files, or editing any wiki file except your assigned inbox note.
- Editing application source as an adversary or judge. Runners and candidates must stay within their assigned sandbox and brief.

## Principles
Follow the brief and read its pstack workflow, as applicable.

- `$PSTACK_HOME/interrogate/SKILL.md`
- `$PSTACK_HOME/arena/SKILL.md`
- `$PSTACK_HOME/poteto-mode/playbooks/eval.md`
- Default principle: `$PSTACK_HOME/principle-prove-it-works/SKILL.md`

## Context
Read `$REST_RUNNER_WIKI/rest-runner/index.md`, `$REST_RUNNER_WIKI/rest-runner/handoff.md`, and the wiki pages named in the brief. Respect any Eval blinding instructions when choosing what to read.

## Process
1. Confirm the base commit, panel mode, rubric, and scope of permitted edits.
2. Work independently. Inspect affected boundaries in `src/` and `src-tauri/`. Follow the brief's trial and blinding rules.
3. Ground claims and rankings in code references or the verification runs in Allowed. Record repro commands and mark claims requiring an unrun check as `unverified`.

## Definition of done
Answer the brief's rubric, provide the requested artifact or verdict, and leave worktree changes in the state the brief requests.

## Wiki note
Write the single inbox note named in the brief per `.agents/wiki.md` (`status: unmerged`). Record trade-offs, rejected alternatives, and durable design constraints worth keeping in `decisions/` or `knowledge/`. Preserve trial blinding.

## Return format
Report the goal, mode, summary verdict or ranking, files changed or examined, commands and results, branch and head SHA, open issues, and the inbox note's absolute path.
