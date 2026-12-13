# Animation Improvement Plans (`rest-runner`)

Grounded in Emil Kowalski's design-engineering skills (`find-animation-opportunities`, `improve-animations/AUDIT.md`, `remove-animations`, `choreograph`, `interrupt-ui`, `animation-performance`, `review-animations/STANDARDS.md`).

- **Base commit:** `c1d6005`
- **QA Protocol:** [QA-PLAN.md](./QA-PLAN.md) (executed by fresh `gemini-4-hydrogen` medium QA agents before any implementation agent is marked complete)

## Plan Index

| # | Plan | Severity | Dependency | Execution Model | Status |
|---|---|---|---|---|---|
| 001 | [Motion tokens, high-severity removals & GPU cleanup](./001-motion-tokens-and-removals.md) | HIGH | None (Stage 1 Foundation) | `claude-sonnet-5-5` (medium) | DONE |
| 002 | [Trigger-anchored popovers & warm hover cards](./002-trigger-anchored-popovers-and-hover-cards.md) | MEDIUM | `001` | `claude-sonnet-5-5` (medium) | DONE |
| 003 | [Tactile press & inline action feedback](./003-tactile-press-and-action-feedback.md) | MEDIUM | `001` | `claude-sonnet-5-5` (medium) | DONE |
| 004 | [FLIP drag reorder & test case collapse](./004-flip-drag-reorder.md) | MEDIUM | `001` | `claude-sonnet-5-5` (medium) | DONE |
| 005 | [Hold-to-discard UnsavedBar & symmetric exit](./005-hold-to-discard-unsaved-bar.md) | MEDIUM | `001` | `claude-sonnet-5-5` (medium) | DONE |
| 006 | [GPU-composited overlay panels & consistent left sidebars](./006-gpu-overlay-panels-and-consistent-sidebars.md) | MEDIUM | `001` | `claude-sonnet-5-5` (medium) | DONE |
| 007 | [Sonner-grade Toast stack, hover pause & swipe dismiss](./007-sonner-toast-stack-and-hover-pause.md) | MEDIUM | `001` | `claude-sonnet-5-5` (medium) | DONE |
| 008 | [FirstRun stagger, ImportDialog wizard & ToolBlocks reveal](./008-first-run-wizard-and-tool-reveals.md) | LOW | `001` | `claude-sonnet-5-5` (medium) | DONE |

## Execution Order & Parallelism

1. **Stage 1 (Sequential Foundation):** Execute and QA `001-motion-tokens-and-removals.md` first. It establishes shared tokens (`--ease-out`, `--ease-in-out`, `--ease-drawer`), installs `motion`, removes feel-breaking keyboard animations (`Ctrl+1–4`, `Ctrl+K`), replaces `--ease-in` exits, and moves core animations onto GPU transforms.
2. **Stage 2 (Parallel Worktrees):** Plans `002`–`008` have **disjoint file ownership** and run concurrently in isolated git worktrees branched from post-`001` `main`.
3. **QA Gate:** Each implementation thread is reviewed and tested by a fresh `gemini-4-hydrogen` (medium) QA agent following [QA-PLAN.md](./QA-PLAN.md) before its worktree is merged and marked `DONE`.
