# 004 — FLIP drag reorder & test case collapse

- **Status**: TODO
- **Commit**: `c1d6005` (depends on `001`)
- **Severity**: MEDIUM
- **Category**: Spatial consistency / Interruptibility / Performance
- **Estimated scope**: 1 new CSS file (`src/components/reorderMotion.css`) + 3 files (`src/components/testing/SuiteEditor.tsx`, `src/components/tools/BlockPage.tsx`, `src/components/tools/toolBuild.css`)

## Problem

1. **Disorienting instant teleport during Test Suite reorder:** In `src/components/testing/SuiteEditor.tsx:106-182`, dragging a case's handle (`.step-handle`) mutates `suite.cases` live on `pointermove`, so neighboring `.step` items teleport instantaneously across the dragged row with zero spatial continuity. `.step.lifted` (`src/layout.css:2417-2420`) only changes border/shadow with no elevation transition.
2. **Abrupt Test Case expand/collapse jump:** `src/components/testing/SuiteEditor.tsx:307-339` toggles `{open ? <CaseEditor ... /> : <CaseSummary ... />}` with a hard mount/unmount jump.
3. **Layout-reflowing drop gap in Tools Builder:** `src/components/tools/toolBuild.css:525-548` animates `height` (`12px` → `24px`) on `.build-gap.armed`, causing layout reflow during HTML5 drag-over, and blocks snap to their new position on drop with no settle.

Current verbatim excerpts:
```tsx
/* src/components/testing/SuiteEditor.tsx:113-120 */
const moveCaseTo = (id: string, to: number) => {
  const cur = propsRef.current.suite;
  const group = groupOf(cur.cases, id);
  const from = group.findIndex((s) => s.testCase.id === id);
  const target = group[Math.max(0, Math.min(group.length - 1, to))];
  if (from < 0 || !target) return;
  const next = moveItem(cur.cases, group[from].caseIndex, target.caseIndex);
  if (next !== cur.cases) propsRef.current.onChange({ ...cur, cases: next });
};
```
```css
/* src/components/tools/toolBuild.css:525-535 */
.build-gap {
  height: 12px;
  border-radius: var(--r-sm);
  transition: background var(--dur-fast) var(--ease-out), height var(--dur-fast) var(--ease-out);
}
.build-gap.armed {
  height: calc(24px * var(--ui-scale));
  border: 1px dashed var(--border);
  background: transparent;
}
```

## Target

- **SuiteEditor FLIP reorder (zero-reflow GPU WAAPI):**
  - Before `moveCaseTo` updates `suite.cases`, snapshot `getBoundingClientRect().top` for every `[data-case-id]` element inside `stepsRef.current` into a `Map<string, number>` ref.
  - In `useLayoutEffect` keyed on the ordered case IDs, compute `dy = prevTop - nextTop` for each row; if `Math.abs(dy) >= 1` and not `prefers-reduced-motion: reduce`, cancel any prior WAAPI animation on that row and run:
    ```ts
    el.animate(
      [{ transform: `translateY(${dy}px)` }, { transform: "translateY(0)" }],
      { duration: how === "keyboard" ? 120 : 200, easing: "cubic-bezier(0.23, 1, 0.32, 1)" }
    );
    ```
  - Smoothly elevate `.step.lifted .case-card` with `transform: scale(1.01)` and `transition: transform 160ms var(--ease-out), box-shadow 160ms var(--ease-out), border-color 160ms var(--ease-out)`.
  - Ensure `onMove` in `SuiteEditor.tsx` (up/down buttons inside `CaseEditor`) also snapshots positions so button-triggered moves animate smoothly too.
- **SuiteEditor case disclosure:**
  - Smoothly reveal `<CaseEditor>` when opening a test case (e.g., animate `.case-editor` entrance with WAAPI measured-height disclosure like `TreeChildren.tsx` — `180ms cubic-bezier(0.23, 1, 0.32, 1)`, skipping under `prefers-reduced-motion: reduce` — or a clean `motion/react` `initial={{ opacity: 0, y: -4 }}` + height transition that never breaks focus or `CaseEditor` scrolling). Keep `CaseSummary` ↔ `CaseEditor` interruptible on rapid clicks!
- **Tools `BlockPage` drop indicator & reorder settle:**
  - Keep `.build-gap` at a **fixed height** (or expand visually via a `::before` pseudo-element using `transform: scaleY(...)` + `opacity` over `140ms var(--ease-out)`) so hovering over gaps causes **zero height reflow** while clearly showing the armed/active drop slot.
  - Add the same lightweight WAAPI FLIP snapshot-and-translate (`200ms cubic-bezier(0.23, 1, 0.32, 1)`) on block reorder in `BlockPage.tsx` (both drag-drop and arrow-key stepping) so blocks glide into their new slot cleanly.
- **Reduced motion:** Skip all FLIP/translateY/scale animations when `window.matchMedia("(prefers-reduced-motion: reduce)").matches` is true (keep border/accent drop indicators intact).

## Repo conventions to follow

- WAAPI with reduced-motion guard: exemplar `src/components/TreeChildren.tsx:13-70`.
- Remember Vitest runs in `node` environment (`ToolBuild.test.tsx` renders `BlockPage` via `renderToStaticMarkup`), so guard all `window`/`matchMedia` calls inside event handlers or `useLayoutEffect`/`useEffect`, NEVER during render!

## Steps

1. Create `src/components/reorderMotion.css` containing:
   - `.step .case-card` smooth elevation transition (`transform 160ms var(--ease-out), box-shadow 160ms var(--ease-out), border-color 160ms var(--ease-out)`) and `.step.lifted .case-card { transform: scale(1.01); }`.
   - `.case-editor-enter` subtle opacity + gentle `translateY(-4px)` entrance (`160ms var(--ease-out)`) paired with measured height or crisp disclosure.
   - `@media (prefers-reduced-motion: reduce)` overrides (remove `scale(1.01)` and travel).
2. **`src/components/testing/SuiteEditor.tsx`**:
   - Import `"../reorderMotion.css"`.
   - Add a `rectsRef = useRef<Map<string, number>>(new Map())` and a `captureRects()` helper that reads `[data-case-id]` tops inside `stepsRef.current`.
   - Call `captureRects()` immediately before calling `onChange` inside `moveCaseTo` and `move` (and before Escape-cancel restore).
   - Add a `useLayoutEffect` depending on the joined `suite.cases.map((c) => c.id).join(",")` that computes `dy` against `rectsRef.current`, cancels any active animations (`el.getAnimations().forEach(a => a.cancel())`), and runs WAAPI `translateY(dy) → translateY(0)` (`200ms` for pointer, `120ms` for keyboard, `cubic-bezier(0.23, 1, 0.32, 1)`), clearing `rectsRef.current` afterward.
   - Add smooth measured-height disclosure (using WAAPI `height` + `opacity` on the `.step-body` wrapper when `openCaseId` changes, `180ms cubic-bezier(0.23, 1, 0.32, 1)`, cancelling cleanly if another case is clicked mid-transition, skipped under reduced motion).
3. **`src/components/tools/toolBuild.css` & `src/components/tools/BlockPage.tsx`**:
   - In `toolBuild.css:525-548`: remove `height` from `.build-gap`'s `transition` property; keep a constant compact layout slot (e.g., `height: calc(16px * var(--ui-scale))`) and animate a centered indicator bar/highlight (`::before` or `.build-gap-inner`) with `transform: scaleY(...)` + `opacity` + `background-color` (`var(--dur-fast) var(--ease-out)`), eliminating frame-by-frame height reflow while preserving clear `.armed` and `.active` drop affordance and `.build-gap-label` legibility.
   - In `BlockPage.tsx`: add the same safe WAAPI FLIP `translateX`/`translateY` (`200ms cubic-bezier(0.23, 1, 0.32, 1)`) keyed on block layout positions whenever blocks reorder via drag-drop or keyboard step (`onStep`), guarded safely for SSR (`typeof window !== "undefined"` inside effects only).

## Boundaries

- **Do NOT touch:** `src/styles.css`, `src/layout.css`, `src/motion.css`, `src/main.tsx`, `src/components/testing/TestingApp.tsx`, `src/components/tools/ToolBlocks.tsx`, `src/components/tools/tools.css`.
- Do NOT break `ToolBuild.test.tsx` or any `src/lib/testing/*.test.ts` / `src/lib/tools/*.test.ts` tests.
- Do NOT install any packages.

## Verification

- **Mechanical:** `npm run typecheck`, `npm run test`, `npm run build` all pass.
- **Feel check:**
  - Dragging a test case up/down in `SuiteEditor` smoothly glides displaced siblings out of the way (`200ms`) with subtle `scale(1.01)` lift on the active card; rapid dragging never glitches or leaves stuck transforms.
  - Clicking a collapsed test case smoothly opens `<CaseEditor>` without an abrupt teleport, and rapidly switching between cases interrupts cleanly.
  - Dragging a block in Tools `BlockPage` highlights drop gaps with zero vertical height-reflow jitter and glides reordered blocks into place.
  - Under `prefers-reduced-motion: reduce`, reordering and expanding remain instant and legible.
- **Done when:** Mechanical checks pass and a `gemini-4-hydrogen` QA agent issues `APPROVE` per `plans/QA-PLAN.md`.
