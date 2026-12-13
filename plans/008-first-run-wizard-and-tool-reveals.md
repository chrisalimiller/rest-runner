# 008 — FirstRun stagger, ImportDialog wizard & ToolBlocks reveal

- **Status**: TODO
- **Commit**: `c1d6005` (depends on `001`)
- **Severity**: LOW
- **Category**: Choreography / Rare-tier delight / Preventing jarring changes
- **Estimated scope**: 1 new CSS file (`src/components/revealsMotion.css`) + 5 files (`src/components/shell/FirstRun.tsx`, `src/components/ImportDialog.tsx`, `src/components/importDialog.css`, `src/components/tools/ToolBlocks.tsx`, `src/components/tools/tools.css`)

## Problem

1. **`FirstRun` renders flat:** `src/components/shell/FirstRun.tsx:25-75` is a rare, once-per-install moment (Emil's *delight budget*), yet it pops in and vanishes with zero backdrop transition, zero stagger across its 3 workspace choices, and no exit animation.
2. **`ImportDialog` hard-cuts between wizard stages:** `src/components/ImportDialog.tsx:164, 258, 364` returns a separate `<Modal>` for each of the 4 stages (`add` → `review` → `resolve` → `done`), causing abrupt content cuts with no forward/backward spatial direction. Its `.import-drop.over` state (`src/components/importDialog.css:106-109`) also snaps border/background with zero transition.
3. **`ToolBlocks` snaps from skeleton to results:** `src/components/tools/ToolBlocks.tsx:334, 372-400` swaps the pulsing `.tool-skeleton` directly for dense live data and mounts `<ActionResult>` instantaneously with no arrival fade.

Current verbatim excerpts:
```tsx
/* src/components/shell/FirstRun.tsx:31-42 */
<div className="first-run" role="dialog" aria-modal="true" aria-labelledby="first-run-title">
  <div className="first-run-card" ref={card}>
    <h1 id="first-run-title">Welcome to REST Runner</h1>
    <p className="muted">...</p>
    <div className="first-run-choices">...</div>
```
```css
/* src/components/importDialog.css:95-109 */
.import-drop {
  border: 1.5px dashed var(--border);
  border-radius: var(--r-md);
  ...
}
.import-drop.over {
  border-color: var(--accent);
  background: var(--bg-inset);
}
```

## Target

- Create `src/components/revealsMotion.css`:
  1. **`FirstRun` rare-tier entrance & smooth exit:**
     - Wrap `.first-run` root with `useExitTransition` + `data-state="open"` so dismissing FirstRun fades out smoothly (`160ms var(--ease-out)`).
     - Apply Emil's **non-uniform CSS stagger** (one entrance per container, shrinking gaps, `animation-fill-mode: both`, never blocking clicks):
       - Heading `h1`: `--delay: 0ms` (lead, `translateY(10px)`)
       - Subcopy `p.muted`: `--delay: 50ms` (support, `translateY(6px)`)
       - Choice cards 1, 2, 3: `--delay: 90ms`, `130ms`, `160ms` (total stagger spread `160ms`, well under `300ms`; `260ms var(--ease-out)`, `translateY(8px)`).
     - Choice cards get crisp hover border/background transition (`140ms var(--ease-out)`, gated with `@media (hover: hover) and (pointer: fine)`) and `:active { transform: scale(0.98); }`.
  2. **`ImportDialog` persistent `<Modal>` + directional step crossfade + drag-over cue:**
     - Refactor `ImportDialog.tsx` so all 4 stages render inside **one persistent `<Modal label="Import" onClose={onClose} className="dlg-modal import-modal">`**, eliminating modal remount flicker.
     - Track `[stepIndex, direction]` (`direction = 1` forward, `-1` backward) when transitioning between `add` (0), `review` (1), `resolve` (2), and `done` (3).
     - Animate the `.dlg-main` stage panel with `motion/react` `<AnimatePresence mode="popLayout" initial={false} custom={direction}>` (or `mode="wait"` only if heights/scrolls clash; prefer subtle directional crossfade `x: dir * 12`, `opacity: 0`, `180ms cubic-bezier(0.23, 1, 0.32, 1)`, respecting `useReducedMotion()`).
     - In `src/components/importDialog.css`: transition `.import-drop` (`border-color 150ms var(--ease-out), background-color 150ms var(--ease-out), transform 150ms var(--ease-out)`) and add subtle `transform: scale(1.01)` on `.import-drop.over` to telegraph drop receptiveness, plus smooth `.imp-step-mark` checkmark color transition (`160ms var(--ease-out)`).
  3. **`ToolBlocks` skeleton → result & `ActionResult` reveal (100% SSR-safe!):**
     - **Important:** `ToolBlocks.test.tsx` renders `ToolBlocks` via `renderToStaticMarkup` in Node. Keep `ToolBlocks` animations **pure CSS** so SSR tests remain fast, deterministic, and zero-hydration-warning!
     - Add `.tool-block-content` CSS entrance (`@keyframes rr-block-reveal { from { opacity: 0; filter: blur(2px); } to { opacity: 1; filter: blur(0); } }`, `160ms var(--ease-out) both`) applied when a block transitions into a settled data/error state (keyed cleanly on settled content vs skeleton so it plays when data arrives, not on unrelated re-renders, and keep blur `≤ 2px` per Emil's performance cap).
     - Add `.tool-action-result` arrival cue (`opacity: 0; transform: translateY(4px)` → `none`, `160ms var(--ease-out) both`).
  4. **Reduced motion:**
     - Under `@media (prefers-reduced-motion: reduce)`: `FirstRun` drops all `--delay` and `translateY` (clean `150ms` opacity fade); `ImportDialog` drops horizontal `x` travel and drop-zone scale (opacity crossfade only); `ToolBlocks` drops `blur(2px)` and `translateY` (clean `120ms` opacity fade).

## Repo conventions to follow

- Non-uniform CSS stagger with `--delay` + `fill-mode: both`: `choreograph/RECIPES.md` Recipe 1.
- Direction-aware `AnimatePresence` passing `custom={direction}` to BOTH `AnimatePresence` and the `motion.div` child: `choreograph/RECIPES.md` Recipe 5.
- `ToolBlocks.test.tsx` uses `renderToStaticMarkup` — keep markup semantics (`role="status"`, `role="alert"`, class names) intact.

## Steps

1. Create `src/components/revealsMotion.css` containing:
   - `.first-run.rr-first-run` enter/exit (`160ms var(--ease-out)`), `.rr-stagger-item` using `@keyframes rr-stagger-in` with `animation-delay: var(--delay, 0ms)` and `animation-fill-mode: both`, plus gated hover & press states on `.first-run-choice`.
   - `.tool-block-reveal` (`rr-block-reveal 160ms var(--ease-out) both` with `blur(2px)`) and `.tool-action-result.rr-action-reveal` (`160ms var(--ease-out) both`, `translateY(4px)`).
   - `@media (prefers-reduced-motion: reduce)` overrides for every selector.
2. **`src/components/shell/FirstRun.tsx`**:
   - Import `useExitTransition` from `"../useExitTransition"` and `"../revealsMotion.css"`.
   - Add a `rootRef` with `useExitTransition(rootRef)`, set `data-state="open"` and `className="first-run rr-first-run"` on the root dialog div.
   - Add `rr-stagger-item` and inline `--delay` (`0ms`, `50ms`, `90ms`, `130ms`, `160ms`) on `h1`, `p.muted`, and the 3 `.first-run-choice` buttons. Ensure clicks work immediately even while the entrance is playing.
3. **`src/components/ImportDialog.tsx` & `src/components/importDialog.css`**:
   - Read the full `ImportDialog.tsx` stage rendering (`lines 140-480`) carefully first.
   - Consolidate the 3 separate `<Modal>` returns (`done`, `stage === "add"`, and `review`/`resolve`) into ONE persistent `<Modal>` whose header title, sidebar stepper, and animated `.dlg-main` body update smoothly per stage.
   - Track `prevStep` via ref/state to compute `direction` (`+1` forward, `-1` back) and wrap the stage body in `<AnimatePresence mode="popLayout" initial={false} custom={direction}>` + `<motion.div key={stepKey} custom={direction} ...>` respecting `useReducedMotion()`.
   - In `src/components/importDialog.css`, add `150ms var(--ease-out)` transitions on `.import-drop` (with `transform: scale(1.01)` on `.over`, gated cleanly under reduced motion) and `.imp-step-mark` (`background-color`, `border-color`, `color` `160ms var(--ease-out)`).
4. **`src/components/tools/ToolBlocks.tsx` & `src/components/tools/tools.css`**:
   - Import `"../revealsMotion.css"` in `ToolBlocks.tsx`.
   - Add `rr-action-reveal` to `.tool-action-result` (`line 334`) and wrap settled data output in `BlockBody` (`view.kind === "ok"` / error views after skeleton) with a lightweight `.tool-block-reveal` class (preserving all existing class names and ARIA attributes expected by `ToolBlocks.test.tsx`).

## Boundaries

- **Do NOT touch:** `src/styles.css`, `src/layout.css`, `src/motion.css`, `src/main.tsx`, `src/Root.tsx`, `src/components/tools/ToolsApp.tsx`, `src/components/tools/BlockPage.tsx`, `src/components/tools/toolBuild.css`, `.tools-layout` in `src/components/tools/tools.css`.
- Do NOT break `ToolBlocks.test.tsx`, `ToolUse.test.tsx`, or any workspace import tests.
- Do NOT install any packages (`motion` is installed in Plan `001`).

## Verification

- **Mechanical:** `npm run typecheck`, `npm run test` (especially `ToolBlocks.test.tsx`), `npm run build` all pass.
- **Feel check:**
  - Opening `FirstRun` presents a crisp, staggered welcome wave (`≤160ms` spread) that never blocks clicks and fades out cleanly on choice.
  - Advancing and going back in `ImportDialog` keeps the modal frame steady while content shifts directionally (`±12px`, `180ms`); dragging a file over `.import-drop` smoothly highlights and subtly lifts (`scale(1.01)`).
  - Running a Tool lookup crossfades smoothly from pulsing skeleton to rendered data (`160ms`, `2px` blur dissolve) and fades in `ActionResult`.
  - Under `prefers-reduced-motion: reduce`, all staggers, blurs, scales, and slides collapse to clean opacity fades.
- **Done when:** Mechanical checks pass and a `gemini-4-hydrogen` QA agent issues `APPROVE` per `plans/QA-PLAN.md`.
