# 007 — Sonner-grade Toast stack, hover pause & swipe dismiss

- **Status**: DONE
- **Commit**: `c1d6005` (depends on `001`)
- **Severity**: MEDIUM
- **Category**: Interruptibility / Spatial consistency / Cohesion
- **Estimated scope**: 3 files (`src/components/shell/Toast.tsx`, new `src/components/shell/toastMotion.css`, new unit test `src/components/shell/toastTimer.test.ts`)

## Problem

1. **Undo targets vanish under the cursor:** `src/components/shell/Toast.tsx:33-36` starts an unconditional `setTimeout(..., 8000)` with no pause on hover, focus, or hidden browser tab — violating Emil Kowalski's core Sonner edge-case discipline.
2. **Jumping toast stack:** When one toast in `.toast-region` (up to 4 stacked) dismisses, remaining toasts teleport vertically into its gap with no reflow transition, risking misclicks on adjacent Undo/Close buttons.
3. **Keyframe animation instead of interruptible transitions/springs:** `.toast` uses CSS `@keyframes toast-in`/`toast-out` (and previously exited with `--ease-in` and no matching downward travel axis).

Current verbatim excerpt (`src/components/shell/Toast.tsx:30-48`):
```tsx
function ToastView({ item, onDone }: { item: Item; onDone: (id: number, undone: boolean) => void }) {
  const el = useRef<HTMLDivElement>(null);
  useExitTransition(el);
  useEffect(() => {
    const t = setTimeout(() => onDone(item.id, false), item.ms ?? TOAST_MS);
    return () => clearTimeout(t);
  }, [item, onDone]);
  return (
    <div ref={el} data-state="open" className="toast" role="status">
      ...
    </div>
  );
}
```

## Target

- Use `motion/react` (`AnimatePresence mode="popLayout"`, `motion.div`, `useReducedMotion`) installed in Plan `001` to upgrade `Toast.tsx` with Sonner-grade mechanics:
  - **Pause-on-hover / focus / hidden tab (with remaining-time resume):**
    - Extract a clean, pure testable timer helper (or hook + controller) that tracks `remainingMs` (initially `item.ms ?? TOAST_MS`) and `startedAt`:
      - Pausing on `onPointerEnter`, `onFocus`, or `document.visibilityState === "hidden"` clears the active timeout and subtracts elapsed time from `remainingMs`.
      - Resuming on `onPointerLeave` (when not focused & tab visible), `onBlur` (when pointer outside & tab visible), or `visibilitychange` back to `"visible"` restarts the timer with only the remaining ms (minimum `250ms` grace so a toast doesn't instantly vanish the millisecond the cursor leaves).
    - Pause applies per-toast or across the whole `.toast-region` stack while hovering any toast (pausing the whole stack while hovering `.toast-region` is even better, just like Sonner — prevents another toast from collapsing the stack while the user aims at Undo!).
  - **Smooth non-jumping stack reflow (`AnimatePresence mode="popLayout"`):**
    - Render toasts inside `<AnimatePresence mode="popLayout" initial={false}>`.
    - Each toast is a `<motion.div layout="position" ...>` with:
      - Enter: `initial={{ opacity: 0, y: reduce ? 0 : 12, scale: reduce ? 1 : 0.96 }}` → `animate={{ opacity: 1, y: 0, scale: 1 }}`, `transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}`.
      - Exit (same axis, faster than enter): `exit={{ opacity: 0, y: reduce ? 0 : 8, scale: reduce ? 1 : 0.97 }}`, `transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}` (with `pointerEvents: "none"` on exit!).
      - Layout reflow transition: `{ layout: { duration: reduce ? 0 : 0.2, ease: [0.23, 1, 0.32, 1] } }`.
  - **Swipe-to-dismiss gesture (rightward drag with velocity threshold):**
    - Enable `drag={reduce ? false : "x"}`, `dragConstraints={{ left: 0, right: 0 }}`, `dragElastic={{ left: 0.08, right: 0.6 }}` (rising friction to the left, elastic drag to the right!).
    - In `onDragEnd(_, info)`: dismiss if `info.offset.x > 80 || info.velocity.x > 110` (matching Emil's velocity threshold `0.11 px/ms = 110 px/s`!), otherwise spring back smoothly (`{ type: "spring", duration: 0.35, bounce: 0.15 }`).
  - **Preserve 100% of existing semantics:**
    - `TOAST_MS = 8000`, max 4 toasts (`[...list.slice(-3), item]`), `onUndo`, `onExpire`, `pagehide` flush, `role="status"`, `aria-live="polite"`.
    - Note: if a 5th toast evicts the oldest via `list.slice(-3)`, ensure `onExpire` behavior matches existing behavior without double-firing.
  - **Override old CSS `@keyframes` in `toastMotion.css`:** Set `.toast { animation: none; }` in `src/components/shell/toastMotion.css` so CSS keyframes don't double-animate alongside `motion.div`.

## Repo conventions to follow

- Vitest unit test in `node` environment (`*.test.ts`). Exemplar: `src/components/useExitTransition.test.ts`.
- Keep `Toast.tsx` exports (`TOAST_MS`, `ToastOptions`, `useToast`, `ToastProvider`) 100% backward-compatible.

## Steps

1. Create `src/components/shell/toastMotion.css`:
   - `.toast-region .toast { animation: none; touch-action: pan-y; user-select: none; }` (disables legacy CSS `@keyframes toast-in`/`toast-out` from `shell.css` cleanly without touching `shell.css`!).
   - `.toast-region .toast[data-exiting="true"] { pointer-events: none; }`.
2. **`src/components/shell/Toast.tsx`**:
   - Import `"./toastMotion.css"` and `AnimatePresence`, `motion`, `useReducedMotion` from `"motion/react"`.
   - Remove `useExitTransition` usage from `ToastView` (now driven by `AnimatePresence mode="popLayout"`).
   - Implement a small, clean exported helper (e.g., `createToastTimer` or `nextRemainingMs(remaining, elapsed, minGrace = 250)`) for pause/resume math so it is cleanly unit-testable.
   - Track `paused` state on `ToastProvider` (true while pointer is inside `.toast-region`, focus is inside `.toast-region`, or `document.visibilityState === "hidden"`), passing `paused` down to each `ToastView` so every toast in the stack freezes cleanly while the user hovers/reads/aims at Undo, and resumes with remaining time when unpaused.
   - Wrap toast items in `<AnimatePresence mode="popLayout" initial={false}>` using `motion.div` with `layout="position"`, GPU enter/exit on the vertical axis (`cubic-bezier(0.23, 1, 0.32, 1)`), rightward drag-to-dismiss (`offset.x > 80 || velocity.x > 110`), and full `useReducedMotion()` support.
   - Ensure `done(id, undone)` stays idempotent (`live.current.get(id)` guard) so rapid Undo + swipe + timer can never double-fire `onUndo`/`onExpire`.
3. Create `src/components/shell/toastTimer.test.ts` testing pause/resume remaining-time calculation, minimum grace clamp, and hidden-tab pause behavior under `vitest run`.

## Boundaries

- **Do NOT touch:** `src/components/shell/shell.css`, `src/styles.css`, `src/layout.css`, `src/motion.css`, `src/main.tsx`.
- Do NOT break any callers of `useToast()`.
- Do NOT install any packages (`motion` is installed in Plan `001`).

## Verification

- **Mechanical:** `npm run typecheck`, `npm run test` (including new `toastTimer.test.ts`), `npm run build` all pass.
- **Feel check:**
  - Triggering 3 toasts and dismissing the top/middle one glides the remaining toasts smoothly into place (`200ms`) with zero vertical jump.
  - Hovering over a toast stack pauses countdown indefinitely; moving the cursor away resumes only the remaining duration.
  - Dragging a toast rightward past `80px` or flicking fast dismisses it cleanly; short drags spring back smoothly; dragging left hits gentle boundary friction.
  - Under `prefers-reduced-motion: reduce`, toasts fade gently in/out with zero vertical slide, zero layout glide, and drag disabled.
- **Done when:** Mechanical checks pass and a `gemini-4-hydrogen` QA agent issues `APPROVE` per `plans/QA-PLAN.md`.
