# 002 — Trigger-anchored popovers & warm hover cards

- **Status**: DONE
- **Commit**: `c1d6005` (depends on `001`)
- **Severity**: MEDIUM
- **Category**: Physicality & origin / Cohesion / Interruptibility
- **Estimated scope**: 1 new CSS file (`src/components/popoversMotion.css`) + 10 component files

## Problem

Six interactive popovers/menus snap open and closed with zero animation (`MethodSelect`, `EnvPicker`, `EarlierSendsSelect`, `CollectionTree` `.menu`, `StepPicker`, `VariableHoverCard`), while `RequestTabBar` popovers and `AddRequestFlyout` have enter-only animations with no exit. Existing `.overflow-popover` menus only translate `-4px` with no subtle scale or trigger-anchored `transform-origin`. Additionally, `VariableHoverCard` has no `data-instant` warm-hover transition skip when sliding directly from one `{{variable}}` token to another.

Current verbatim excerpts:
- `src/components/MethodSelect.tsx:97`: `{open && (<ul id={...} role="listbox" className="method-list" ...>)}`
- `src/components/shell/EnvPicker.tsx:156`: `{open && (<div className="env-picker-popover" onKeyDown={onKeyDown}>)}`
- `src/components/request/EarlierSendsSelect.tsx:95`: `{open && (<div id={...} role="listbox" className="earlier-list-popup" ...>)}`
- `src/components/CollectionTree.tsx:277`: `{menu && (<div ref={menuRef} className="menu" style={{ left: menuLeft + shift.x, top: menuTop + shift.y }} role="menu">)}`
- `src/components/flows/StepPicker.tsx:38`: `<div ref={box} className="step-picker" style={{ left, top, width: WIDTH }} role="dialog" ...>`
- `src/components/variables/VariablesContext.tsx:154`: `if (open) setCard({ name, rect, origin, focus: false });` (already skips open timer when warm, but doesn't flag `instant: true` for CSS)

## Target

- Create `src/components/popoversMotion.css` defining unified, trigger-anchored popover & hover-card keyframes/transitions using `var(--ease-out)` (`cubic-bezier(0.23, 1, 0.32, 1)`):
  - **Popovers & dropdowns (`150ms` enter, `100ms` exit):**
    - `@keyframes rr-pop-in`: `from { opacity: 0; transform: translateY(-4px) scale(0.96); }`
    - `@keyframes rr-pop-out`: `to { opacity: 0; transform: translateY(-4px) scale(0.96); }`
    - Above-anchored variant (`rr-pop-up-in/out`): `translateY(4px) scale(0.96)` with `transform-origin: bottom center` (or `bottom left`/`bottom right`).
    - Flyout variant (`AddRequestFlyout`): `translateX(-6px) scale(0.97)` enter `150ms var(--ease-out)` / exit `100ms var(--ease-out)`, `transform-origin: left center`.
  - **Trigger-anchored `transform-origin`:**
    - `.method-list`: `transform-origin: top left;`
    - `.env-picker-popover`: `transform-origin: top right;`
    - `.earlier-list-popup`: `transform-origin: top right;`
    - `.menu` (context menu): `transform-origin: top left;`
    - `.step-picker`: `transform-origin: top left;`
    - `.overflow-popover` / `.copy-popover` / `.rtab-all-pop`: `transform-origin: top right;` (override to `top left` for left-anchored context menus via `data-origin="top-left"`).
    - `.variable-card`: `transform-origin: top center;` (and `.variable-card.above { transform-origin: bottom center; }`), `125ms var(--ease-out)` enter / `100ms var(--ease-out)` exit from `scale(0.97)` + `opacity: 0`.
  - **Warm hover-card skip:** `.variable-card[data-instant="true"] { animation: none; }` so scrubbing across multiple `{{variables}}` switches instantaneously with zero re-entrance flicker.
  - **Reduced motion:** `@media (prefers-reduced-motion: reduce)` switches all enter/exit animations in `popoversMotion.css` to opacity-only `100ms linear` (no scale/translate).

## Repo conventions to follow

- Use `ExitDiv` (`src/components/ExitDiv.tsx`) or `useExitTransition(ref)` (`src/components/useExitTransition.ts`) so unmounting `{open && ...}` popovers leave an inert, non-blocking ghost clone during exit.
- Exemplar: `src/components/shell/OverflowMenu.tsx:83-105` and `src/components/CopyMenu.tsx:140`.

## Steps

1. Create `src/components/popoversMotion.css` with the keyframes, trigger-anchored `transform-origin` classes (`.rr-pop`, `.rr-pop-tl`, `.rr-pop-tr`, `.rr-pop-card`, `.rr-pop-flyout`), `[data-state="closing"] { pointer-events: none; ... }`, `[data-instant="true"]`, and `@media (prefers-reduced-motion: reduce)` overrides.
2. Import `popoversMotion.css` in each updated component below (or once in `ExitDiv.tsx` — importing in `src/components/ExitDiv.tsx` guarantees it loads everywhere `ExitDiv` is used with zero edits to `src/main.tsx`!).
3. **`src/components/MethodSelect.tsx`**: Attach `useExitTransition` via a ref on the `<ul className="method-list rr-pop rr-pop-tl" data-state="open">` (or extract a tiny `MethodList` child component so `useExitTransition` mounts/unmounts cleanly with `{open && ...}`). Keep `role="listbox"` intact.
4. **`src/components/shell/EnvPicker.tsx`**: Replace `<div className="env-picker-popover" ...>` with `<ExitDiv className="env-picker-popover rr-pop rr-pop-tr" ...>`.
5. **`src/components/request/EarlierSendsSelect.tsx`**: Replace `<div id={`${id}-list`} role="listbox" className="earlier-list-popup" ...>` with `<ExitDiv id={`${id}-list`} role="listbox" className="earlier-list-popup rr-pop rr-pop-tr" ...>`.
6. **`src/components/CollectionTree.tsx`**: Wrap the `{menu && ...}` menu element using `useExitTransition(menuRef)` (extract a tiny inner `<TreeMenu>` component or attach `data-state="open"` + `className="menu rr-pop rr-pop-tl"` so `useExitTransition` fires cleanly on close, and keep the existing `useLayoutEffect` position clamp working without breaking `menuRef`).
7. **`src/components/flows/StepPicker.tsx`**: Add `useExitTransition(box)` and `data-state="open"` + `className="step-picker rr-pop rr-pop-tl"` on the root `<div ref={box}>`.
8. **`src/components/request/RequestTabBar.tsx`**: Switch both `PopoverMenu` (`line 265`) and `rtab-all-pop` (`line 368`) from plain `<div>` to `<ExitDiv>` with appropriate `rr-pop-tl` / `rr-pop-tr` origin classes.
9. **`src/components/tools/AddRequestFlyout.tsx`**: Add `useExitTransition(box)` and `data-state="open"` + `rr-pop-flyout` class so the flyout has a matching `100ms` exit transition.
10. **`src/components/shell/OverflowMenu.tsx`**: Add `rr-pop rr-pop-tr` to its `<ExitDiv className="overflow-popover ...">` so it scales subtly from the trigger instead of translating from center.
11. **`src/components/variables/VariablesContext.tsx` & `src/components/variables/VariableHoverCard.tsx`**:
    - Add `instant?: boolean` to the `card` state in `VariablesContext.tsx`. Set `instant: true` when `if (open)` is already truthy (`line 154`), and `instant: false` on fresh open after `OPEN_MS` or `hoverOpen`.
    - In `VariableHoverCard.tsx`, attach `useExitTransition(ref)`, set `data-state="open"`, `data-instant={target.instant ? "true" : undefined}`, and add `rr-pop-card` class. Verify `useExitTransition` only runs on final unmount (not when switching between two variables while the card stays mounted — because `VariableHoverCard` stays mounted while `card` is non-null, `useExitTransition` naturally only plays on close!).

## Boundaries

- **Do NOT touch:** `src/styles.css`, `src/layout.css`, `src/motion.css`, `src/main.tsx`, `src/Root.tsx`, `src/components/shell/Toast.tsx`, `src/components/shell/QuickOpen.tsx`, `src/components/CopyMenu.tsx`.
- Do NOT add animations to keyboard list navigation inside `MethodSelect`, `EnvPicker`, `EarlierSendsSelect`, or `StepPicker`.
- Do NOT install any packages.

## Verification

- **Mechanical:** `npm run typecheck`, `npm run test`, `npm run build` all pass.
- **Feel check:**
  - Opening `MethodSelect`, `EnvPicker`, `EarlierSendsSelect`, `CollectionTree` context menu, `StepPicker`, and `RequestTabBar` popovers visibly grows from the trigger edge (`scale(0.96) → 1`, `150ms`) and collapses back (`100ms`) on close without blocking clicks underneath.
  - Hovering across two adjacent `{{variables}}` opens the first smoothly (`125ms`) and snaps the second immediately (`data-instant="true"`, `0ms`).
  - Rapidly toggling any popover 5× never leaves stale ghost elements or stuck states.
  - Under `prefers-reduced-motion: reduce`, all popovers fade cleanly with no scale/translate.
- **Done when:** Mechanical checks pass and a `gemini-4-hydrogen` QA agent issues `APPROVE` per `plans/QA-PLAN.md`.
