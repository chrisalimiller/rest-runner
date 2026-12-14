# Animation QA Plan (`gemini-4-hydrogen` Medium QA Gate)

Every implementation agent (`001`–`008`) **must pass** this QA protocol executed by a fresh `gemini-4-hydrogen` (medium) QA agent against the implementation's checkout/worktree **before** the implementation is marked complete and merged.

## 1. Automated Mechanical Checks (Mandatory — Block on Any Failure)

Run all three commands in the target worktree and verify exit code `0`:
1. `npm run typecheck` (`tsc --noEmit`) — zero TypeScript errors.
2. `npm run test` (`vitest run`) — all existing unit & SSR (`renderToStaticMarkup`) tests pass, plus any new motion/logic unit tests added by the plan.
3. `npm run build` (`tsc --noEmit && vite build`) — production Vite bundle succeeds cleanly with zero warnings/errors from CSS or `motion/react` imports.

## 2. Diff & Scope Audit (Mandatory)

Inspect `git status` and `git diff` against the assigned plan (`plans/NNN-*.md`):
- **Scope discipline:** Only files listed in the plan's `Steps` (plus targeted unit tests if appropriate) were modified. Zero unrelated edits, zero stray console logs, zero left-over commented-out code.
- **Dependency check:** Only Plan `001` modifies `package.json`/`package-lock.json` (installing `motion`). Plans `002`–`008` add zero new dependencies.
- **SSR / Vitest safety:** Any component rendered in `*.test.tsx` via `renderToStaticMarkup` (especially `ToolBlocks`, `ToolBuild`, `ToolsSidebar`, `ToolUse`) renders cleanly in Node without touching `window`/`document` during render.

## 3. Emil Kowalski Standards Audit (`review-animations/STANDARDS.md`)

Check every added or modified CSS rule and TSX animation against all 10 standards — **escalate/Block on sight** for any violation:

| Check | Pass Criteria | Auto-Block Violation |
|---|---|---|
| **No `transition: all`** | Zero occurrences in diff. | Any `transition: all`. |
| **No `ease-in` on UI** | Enter/exit use `var(--ease-out)` (`cubic-bezier(0.23, 1, 0.32, 1)`); on-screen moves use `var(--ease-in-out)`; drawers/panels use `var(--ease-drawer)`. | Any `ease-in` or `var(--ease-in)` on UI enter/exit. |
| **No `scale(0)`** | Entrances/exits start/end at `scale(0.92–0.98)` (checkbox tick `≥0.6`) + `opacity: 0`. | Any `scale(0)`. |
| **Keyboard actions instant** | `Ctrl+K` (`QuickOpen`), `Ctrl+1–4` mode switch, arrow-key list nav remain instant. | Any animation added to keyboard-initiated nav/palette. |
| **Sub-300ms UI budget** | All UI animations `< 300ms` (exempt: drawers/modals up to `500ms`, hold-to-discard intentional press fill, Sonner toasts). Exits faster than enters. | Non-exempt UI > `300ms`, or exit slower than enter. |
| **Trigger-aware origin** | Popovers/dropdowns/hover cards set `transform-origin` toward their trigger. Modals stay `center`. | Trigger-anchored popover scaling from `center`. |
| **GPU-composited properties** | Only `transform`, `opacity` (plus documented exceptions: `clip-path` for hold-to-discard, measured/grid-rows height for accordions). No animating `width`/`left`/`top`/`margin`/`padding` (except where explicitly scoped for docked sidebar with `dragging-split` disable). | New `left`/`top`/`margin`/`padding`/`width` animations on overlays, runners, or popovers. |
| **Interruptibility** | No `isAnimating` click guards, no disabled triggers during motion, `pointer-events: none` immediately on close, rapid toggles retarget cleanly (transitions/springs/WAAPI cancel-previous, not stuck timers). | Uninterruptible guards, stale timeouts, or blocked clicks during close. |
| **Accessibility** | Every new animated selector has `@media (prefers-reduced-motion: reduce)` handling (gentler opacity/color fade, zero travel/bounce/stagger — not broken invisible state). Hover-only motion gated with `@media (hover: hover) and (pointer: fine)`. Keyboard users can operate every interaction (especially Hold-to-Discard and Drag Reorder). | Missing reduced-motion rule, invisible stuck `opacity: 0` under reduced motion, or inaccessible pointer-only control. |
| **Tokens & cohesion** | Uses `var(--dur-fast)`, `var(--dur-base)`, `var(--dur-slow)`, `var(--ease-out)`, `var(--ease-in-out)`, `var(--ease-drawer)` (no stray bare `ease-out` / `0.2s` magic values except documented deliberate exceptions). | Arbitrary magic curves/durations bypassing tokens. |

## 4. Per-Plan Verification Checklist

QA agent must verify the specific plan's acceptance criteria:

- **Plan 001 (Foundation):**
  - `motion` is installed in `package.json` and resolves cleanly in TypeScript/Vite.
  - `styles.css` defines `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`, `--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)`, `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)`.
  - `.root-sections.switched` no longer plays `rr-rise 340ms`.
  - `QuickOpen.tsx` no longer uses `useExitTransition` and `layout.css` no longer animates `.quick-open` / `.quick-open-backdrop`.
  - Zero `var(--ease-in)` remains on modal/sheet/switcher/toast/overflow exits.
  - Checkbox tick starts at `scale(0.6)` + `opacity: 0` (no `scale(0)`).
  - `.send .runner`, `.batch-track .runner`, and `.tabs.slide.ul-ready::after` use `transform` (`translateX` / `scaleX`) instead of `left` / `width`.
  - `.mono` (or response live ms timer) has `font-variant-numeric: tabular-nums`.
- **Plan 002 (Popovers & Hover Cards):**
  - All 6 previously unanimated popovers (`MethodSelect`, `EnvPicker`, `EarlierSendsSelect`, `CollectionTree` `.menu`, `StepPicker`, `VariableHoverCard`) plus `RequestTabBar` popovers and `AddRequestFlyout` have smooth enter & exit (`ExitDiv` or CSS transition), `scale(0.96)` + `opacity`, and trigger-anchored `transform-origin`.
  - `VariableHoverCard` sets `data-instant` when switching directly from an already-open hover card so adjacent variable hovers have `0ms` transition.
  - `CollectionTree` menu position clamping still works cleanly without flashing off-screen.
- **Plan 003 (Press & Action Feedback):**
  - Interactive buttons (`.secondary`, `.primary-outline`, `.send`, `.icon-btn`, `.copy-split-main`, `.copy-split-caret`, etc.) have `:active:not(:disabled) { transform: scale(0.97) }` with `140ms var(--ease-out)` (and `SendButton` aligned).
  - `CopyMenu` crossfades Copy ↔ Check icon smoothly (`150ms var(--ease-out)`) and does NOT fire a duplicate toast on primary copy.
  - `RequestEditor` Format button shows inline `"Formatted"` / checkmark confirmation for ~1.4s with smooth crossfade without shifting layout.
  - `BatchPane` Run/Stop button crossfades cleanly like `SendButton`.
- **Plan 004 (FLIP Drag Reorder & Case Collapse):**
  - `SuiteEditor` pointer drag & keyboard reorder smoothly animates displaced sibling rows via FLIP (`motion` `layout` or WAAPI `translateY`) with `scale(1.01)` lift on `.step.lifted` and clean settle on drop.
  - `SuiteEditor` test case expand/collapse smoothly discloses `<CaseEditor>` without jarring teleport (using `<Collapse>` or smooth measured transition while keeping keyboard/focus intact).
  - Tools `BlockPage` `.build-gap` no longer animates `height` layout reflow (uses GPU `transform`/`opacity` indicator) and block reorder settles smoothly.
- **Plan 005 (Hold-to-Discard `UnsavedBar`):**
  - `UnsavedBar` uses `ExitDiv` and exits smoothly downward (`translate(-50%, 8px)` + fade, `130ms var(--ease-out)`).
  - Pointer press on Discard fills a `clip-path: inset(0 100% 0 0) → inset(0 0 0 0)` danger layer over `1000ms linear`; early release snaps back in `180ms var(--ease-out)` without discarding; completing the hold fires `onDiscard()`.
  - Keyboard users (`Enter` / `Space`) have an accessible non-pointer discard confirmation path (e.g., 2-press confirm with fixed button width so the **Save** button never shifts sideways!).
  - Cancelling/blurring/unmounting cleanly clears all timers.
- **Plan 006 (GPU Overlay Panels & Consistent Left Sidebars):**
  - `VariablesPanel`, `CertificatesPanel`, and Flows `NodeSettings` render as **GPU-composited slide-over overlays** (`position: fixed/absolute`, `transform: translateX(100%) → 0` + `opacity`, `240ms var(--ease-drawer)` enter / `160ms var(--ease-out)` exit via `ExitDiv`), causing **zero horizontal reflow** of the main workspace.
  - Left sidebars in **all 4 modes** (Requests, Testing, Flows, Tools) animate collapse/expand consistently (`var(--dur-slow)` / `240ms var(--ease-drawer)`), disable transitions during `body.dragging-split`, and narrow-window `.requests-sidebar.overlay` + `.side-scrim` have matching exit animations via `ExitDiv`.
  - `CurlPanel` outer reveal and `FlowRowsView` step body expand/collapse animate smoothly without snapping.
- **Plan 007 (Sonner Toast Stack & Hover Pause):**
  - `ToastProvider` pauses the auto-dismiss timer on `pointerenter`, `focusin`, and `document.visibilityState === "hidden"`, resuming with only the **remaining** duration on leave/blur/visible (verified by unit test!).
  - Uses `motion/react` `AnimatePresence mode="popLayout"` (respecting `useReducedMotion()`) so exiting toasts leave layout immediately and remaining siblings glide smoothly without jumping, with downward exit on the entry axis (`var(--ease-out)`) and swipe-right/down dismissal with velocity threshold (`> 0.11`).
  - `onUndo`, `onExpire`, and `pagehide` flush semantics remain 100% intact.
- **Plan 008 (FirstRun, ImportDialog, ToolBlocks):**
  - `FirstRun` has smooth backdrop + non-uniform CSS stagger (`--delay` `0 / 50 / 90 / 130 / 160ms`, `260ms var(--ease-out)`, `fill-mode: both`, non-blocking clicks) and smooth exit (`ExitDiv`).
  - `ImportDialog` keeps ONE persistent `<Modal>` across all 4 wizard stages, tracks step direction (`forward`/`back`), transitions steps with directional `±12px` crossfade (`180ms var(--ease-out)`), and adds `150ms` border/tint/`scale(1.01)` cue on `.import-drop.over`.
  - `ToolBlocks` smoothly crossfades (`160ms var(--ease-out)` + subtle `2px` blur dissolve) from `.tool-skeleton` to rendered result and animates `ActionResult` arrival, while passing all `ToolBlocks.test.tsx` SSR tests.

## 5. QA Verdict Format

Every QA agent returns:
1. **Mechanical check output:** `typecheck`, `test`, `build` pass/fail + test count.
2. **Findings table:** `| Severity | File:Line | Issue | Required Fix |` (empty if clean).
3. **Verdict:** **`APPROVE`** (ready to mark implementation complete & merge) or **`BLOCK`** (list exact fixes required before re-check).
