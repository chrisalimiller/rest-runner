# 001 — Motion tokens, high-severity removals & GPU cleanup

- **Status**: DONE
- **Commit**: `c1d6005`
- **Severity**: HIGH
- **Category**: Purpose & frequency / Easing & duration / Performance / Cohesion & tokens
- **Estimated scope**: 6 files (`package.json`, `src/styles.css`, `src/motion.css`, `src/layout.css`, `src/components/shell/shell.css`, `src/components/shell/QuickOpen.tsx`)

## Problem

1. **Keyboard-initiated, 100+/day actions are animated:**
   - `src/motion.css:29-31` plays a `340ms` `translateY(12px)` rise (`rr-rise`) every time the user switches modes (`Ctrl/Cmd+1–4`), exceeding the `300ms` UI ceiling with no exit on the outgoing section.
   - `src/components/shell/QuickOpen.tsx:92` and `src/layout.css:3605-3613` animate the `Ctrl+K` command palette (`160ms` enter / `100ms` exit). Per Emil Kowalski's Raycast principle, keyboard-summoned command palettes must open and close instantaneously.
2. **All overlay exits use `var(--ease-in)`:**
   - `src/styles.css:89` defines `--ease-in: cubic-bezier(0.4, 0, 1, 1)` and applies it to closing modals (`styles.css:2468-2469`), sheets/switchers (`layout.css:3601-3606`), toasts and overflow menus (`shell.css:474-476`). `ease-in` starts sluggish right when the user dismisses UI.
3. **Tokens are incomplete and bypassed by literals:**
   - `src/styles.css:85-89` lacks `--ease-in-out` and `--ease-drawer`; `--ease-out` is `cubic-bezier(0.16, 1, 0.3, 1)` rather than Emil's crisp `cubic-bezier(0.23, 1, 0.32, 1)`. Several rules hardcode `0.12s ease-out`, `0.1s`, and `ease`.
4. **Layout-property animations & `scale(0)`:**
   - `src/styles.css:1625` starts the checkbox checkmark at `scale(0)`.
   - `src/motion.css:280-290` (`.send .runner`), `src/motion.css:305-307` (`.batch-track .runner`), and `src/motion.css:333-335` (`.tabs.slide.ul-ready::after`) animate `left` / `width` instead of GPU-composited `transform`, and `.batch-track .runner` (`200ms linear`) drifts out of sync with `.progress-fill` (`160ms`).
   - `.mono` (`src/styles.css:1207-1209`) lacks `font-variant-numeric: tabular-nums`, letting the live `ms` timer in `ResponsePane.tsx:135` jitter horizontally.
5. **Downstream spring/FLIP plans (`004`, `007`, `008`) need `motion` installed cleanly once in Stage 1.**

Current verbatim excerpts:
```css
/* src/styles.css:83-89 */
--dur-fast: 100ms;
--dur-base: 160ms;
--dur-slow: 280ms;
--ease-out: cubic-bezier(0.16, 1, 0.3, 1);
--ease-in: cubic-bezier(0.4, 0, 1, 1);

/* src/styles.css:1625-1626 */
transform: translate(-50%, -50%) rotate(45deg) scale(0);
transition: transform 0.12s ease-out;

/* src/motion.css:29-31 */
.root-sections.switched .root-section:not([hidden]) {
  animation: rr-rise 340ms var(--ease-out) backwards;
}
```
```tsx
/* src/components/shell/QuickOpen.tsx:90-95 */
const box = useRef<HTMLDivElement>(null);
const backdrop = useRef<HTMLDivElement>(null);
useExitTransition(backdrop);
```

## Target

- Install `motion` (`npm install motion`) so `motion/react` is available across the app.
- Update `src/styles.css` motion tokens:
  ```css
  --dur-fast: 100ms;
  --dur-base: 160ms;
  --dur-slow: 280ms;
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
  --ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);
  ```
- Mode switching (`Ctrl+1–4` / `.root-sections.switched`): **instant** (no `rr-rise` animation).
- `QuickOpen` (`Ctrl+K`): **instant** open and close (no `useExitTransition`, no `pop-drop-in`/`out` or backdrop fade animation).
- All overlay exits (`Modal`, `Sheet`, `TitleSwitcher`, `Toast`, `OverflowMenu`) use `var(--ease-out)` at `var(--dur-fast)` (`100ms`) — zero `var(--ease-in)` on UI.
- Checkbox checkmark starts from `scale(0.6)` + `opacity: 0` → `scale(1)` + `opacity: 1` (`var(--dur-fast) var(--ease-out)`).
- `.send .runner` and `.batch-track .runner` animate via `transform: translateX(...)` (GPU-only), with `.batch-track .runner` synced to `var(--dur-base) var(--ease-out)` matching `.progress-fill`.
- `.tabs.slide.ul-ready::after` uses `transform: translateX(var(--ul-x, 0px)) scaleX(var(--ul-w, 0))` (with `width: 1px; transform-origin: left;`) so underline motion is 100% compositor-only.
- `.mono` includes `font-variant-numeric: tabular-nums`.
- Gate base button `:hover` visual transitions in `src/styles.css` under `@media (hover: hover) and (pointer: fine)` where appropriate (preserving non-hover states).

## Repo conventions to follow

- Pure CSS custom properties in `src/styles.css`; centralized motion helpers in `src/motion.css`.
- Always provide `@media (prefers-reduced-motion: reduce)` fallbacks (gentler opacity fades, never stuck invisible).
- Exemplar: `src/motion.css:349-394`.

## Steps

1. Run `npm install motion` to add `motion` to `package.json` and `package-lock.json`.
2. **`src/styles.css`**:
   - Update lines `83-89`: set `--ease-out: cubic-bezier(0.23, 1, 0.32, 1);`, add `--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);` and `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);`, remove `--ease-in`.
   - Line `1207-1209` (`.mono`): add `font-variant-numeric: tabular-nums;`.
   - Lines `1615-1639` (`input[type="checkbox"]::after`): replace `scale(0)` with `opacity: 0; transform: translate(-50%, -50%) rotate(45deg) scale(0.6);` and `transition: transform var(--dur-fast) var(--ease-out), opacity var(--dur-fast) var(--ease-out);`; on `:checked::after` and `:indeterminate::after` add `opacity: 1;`.
   - Line `2216` (tree chevron): replace `0.1s` with `var(--dur-fast) var(--ease-out)`.
   - Lines `2468-2469` (modal closing): replace `var(--ease-in, ...)` with `var(--ease-out, cubic-bezier(0.23, 1, 0.32, 1))`.
   - Wrap hover-only styles on `.secondary:hover`, `.primary-outline:hover`, `.send:hover`, `.icon-btn:hover` in `@media (hover: hover) and (pointer: fine)` so touch devices don't stick hover states.
3. **`src/motion.css`**:
   - Remove `.root-sections.switched .root-section:not([hidden])` (`lines 29-31`) and any now-unused `@keyframes rr-rise` (verify no other selector uses `rr-rise`; keep `rr-fade`). Also update the reduced-motion block (`lines 349-394`) accordingly.
   - Refactor `.send .runner` (`lines 268-291`): keep `left: 0;` fixed and animate `transform: translateX(...)` (e.g., idle `translateX(-16px)`, running `translateX(calc(var(--send-w, 84px) * 0.72))` or container-based `inset: 0` rail using `translateX(75%)` on a full-width track wrapper; verify `SendButton.tsx` markup so the runner travels accurately across the button without `left` animation, and use `var(--ease-out)` on `.send.finish .runner`).
   - Refactor `.batch-track .runner` (`lines 299-312`): keep `left: 0; width: 100%;` or animate `transform: translateX(calc(var(--p, 0) * ...))` — inspect `BatchPane.tsx:496-503` and `motion.css:299-312` carefully so the runner tracks `--p` (0..1) cleanly via `transform` with `transition: transform var(--dur-base) var(--ease-out), opacity var(--dur-base) var(--ease-out);` (matching `.progress-fill`).
   - Refactor `.tabs.slide::after` (`lines 320-344`): set `width: 1px; transform-origin: left; transform: translateX(var(--ul-x, 0px)) scaleX(var(--ul-w, 0));` — check `useTabMotion.ts` to verify whether `--ul-w` includes `"px"`! If `--ul-w` is `"42px"`, update `useTabMotion.ts` to set a unitless `--ul-scale` (number) alongside `--ul-x` (`px`) so `scaleX(var(--ul-scale, 0))` works without invalid CSS units, and transition ONLY `transform var(--dur-base) var(--ease-out)`.
4. **`src/layout.css`**:
   - Lines `1697-1704`: replace literal `ease` on `.status-tile` / `.hero-code` transitions with `var(--ease-out)`.
   - Lines `3601-3606`: replace `var(--ease-in, ...)` with `var(--ease-out, cubic-bezier(0.23, 1, 0.32, 1))` on `.sheet-backdrop`, `.sheet`, `.switcher-popover`.
   - Lines `3605-3614`: remove `.quick-open` and `.quick-open-backdrop` entrance/exit animation rules (also override `.quick-open-backdrop { animation: none; }` so it does not inherit `.modal-backdrop`'s fade animation).
5. **`src/components/shell/QuickOpen.tsx`**:
   - Remove `useExitTransition(backdrop)` (and unused import) and `data-state="open"` so `Ctrl+K` opens and closes instantaneously.
6. **`src/components/shell/shell.css`**:
   - Lines `474-476`: replace `var(--ease-in, ...)` with `var(--ease-out, cubic-bezier(0.23, 1, 0.32, 1))` on `.toast[data-state="closing"]` and `.overflow-popover[data-state="closing"]`.

## Boundaries

- **Do NOT touch:** `MethodSelect`, `EnvPicker`, `EarlierSendsSelect`, `CollectionTree`, `StepPicker`, `VariableHoverCard`, `CopyMenu`, `UnsavedBar`, `SuiteEditor`, `BlockPage`, `VariablesPanel`, `CertificatesPanel`, `NodeSettings`, `Toast.tsx`, `FirstRun.tsx`, `ImportDialog.tsx`, `ToolBlocks.tsx`. Those belong to Plans `002`–`008`.
- Do NOT break `useTabMotion.ts` callers (`RequestDetails.tsx`, `ResponsePane.tsx`).
- Do NOT break existing `useExitTransition.test.ts` or `treeMotion.test.ts`.

## Verification

- **Mechanical:**
  - `npm run typecheck` → exit 0
  - `npm run test` → all 119+ test files pass
  - `npm run build` → clean build
- **Feel check:**
  - `Ctrl+K` opens and closes on the next frame with zero lag.
  - `Ctrl+1–4` switches between Requests, Testing, Flows, and Tools instantaneously without a 340ms jump.
  - Closing any modal or overflow menu snaps out smoothly with `ease-out` (no sluggish start).
  - Switching request/response tabs slides the underline smoothly on GPU `transform` with no width repaint.
  - Checkbox tick scales smoothly from `0.6` + fade rather than popping from `0`.
  - Under `prefers-reduced-motion: reduce`, no element is stuck hidden.
- **Done when:** All mechanical checks pass and a `gemini-4-hydrogen` QA agent issues `APPROVE` per `plans/QA-PLAN.md`.
