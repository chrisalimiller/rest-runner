# 005 — Hold-to-discard UnsavedBar & symmetric exit

- **Status**: DONE
- **Commit**: `c1d6005` (depends on `001`)
- **Severity**: MEDIUM
- **Category**: Feedback / Asymmetric timing / Interruptibility / Spatial consistency
- **Estimated scope**: 2 files (`src/components/request/UnsavedBar.tsx`, new `src/components/request/unsavedBarMotion.css`)

## Problem

1. **Asymmetric pop-out:** `.unsaved-bar` (`src/layout.css:3740-3795`) enters with hardcoded `animation: unsaved-in 140ms ease-out`, then vanishes instantaneously with zero exit animation when the user clicks Save or Discard.
2. **Layout-jumping Discard confirmation:** `src/components/request/UnsavedBar.tsx:30-42` switches `"Discard"` → `"Discard changes?"` on first click, expanding the button width and pushing the adjacent **Save** button sideways right under the user's cursor.
3. **Missing Emil's asymmetric hold-to-confirm affordance:** Discarding unsaved request edits is an ideal fit for Emil Kowalski's `clip-path: inset()` hold-to-confirm pattern — deliberate linear progress while holding (`1.0s linear`) paired with a fast, snappy release (`180ms var(--ease-out)`), with zero width shift.

Current verbatim excerpt (`src/components/request/UnsavedBar.tsx:16-49`):
```tsx
export function UnsavedBar({ kind, onSave, onDiscard, shortcut }: Props) {
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(false), 4000);
    return () => clearTimeout(t);
  }, [confirming]);

  return (
    <div className="unsaved-bar" role="status">
      ...
      {kind === "changed" && (
        <button
          className={`secondary ${confirming ? "danger" : ""}`}
          onClick={() => {
            if (!confirming) return setConfirming(true);
            setConfirming(false);
            onDiscard();
          }}
          onBlur={() => setConfirming(false)}
        >
          {confirming ? "Discard changes?" : "Discard"}
        </button>
      )}
```

## Target

- **Symmetric `ExitDiv` exit:**
  - Replace the outer `<div className="unsaved-bar" role="status">` with `<ExitDiv className="unsaved-bar unsaved-bar-motion" role="status">`.
  - Override enter animation to use tokens (`160ms var(--ease-out)`) and add matching `[data-state="closing"]` exit downward (`translate(-50%, 8px)` + `opacity: 0`, `130ms var(--ease-out)`, `pointer-events: none`).
- **Asymmetric Hold-to-Discard (`clip-path: inset()`):**
  - Button width stays **100% constant** — the Save button never shifts by even 1px.
  - Inside the Discard button, render a base layer (`"Hold to discard"` or `"Discard"`, title `"Hold to discard changes"`) and an overlaid `.hold-fill` span styled with `background: var(--danger-bg); color: var(--text-on-accent);` clipped via `clip-path: inset(0 100% 0 0)`.
  - **On pointer down** (primary button only, capturing pointer or listening for `pointerup`/`pointerleave`/`pointercancel`):
    - Add `.holding` class: `.hold-fill` transitions `clip-path: inset(0 0 0 0)` with **`transition: clip-path 1000ms linear;`** (deliberate, steady fill while the user decides) and subtle `transform: scale(0.97)` press scale (`140ms var(--ease-out)`).
    - Start a `1000ms` timer that fires `onDiscard()` once the fill completes.
  - **On early release / pointer leave / cancel / blur / unmount:**
    - Immediately cancel the timer and remove `.holding`: `.hold-fill` snaps back to `clip-path: inset(0 100% 0 0)` with **`transition: clip-path 180ms var(--ease-out);`** (fast system response!).
  - **Short tap hint & full keyboard accessibility:**
    - If a user taps Discard briefly (pointerup before `1000ms`), show a subtle non-resizing inline cue or `aria-live` status (`"Hold to discard"`) and keep a clean keyboard path: pressing `Enter` or `Space` enters the 2-step keyboard confirm (`confirming` state with fixed width / danger tint and `aria-label="Press Enter again to discard changes"`, auto-resetting after `4s` or on blur) so keyboard-only users can discard reliably without holding a key.
- **Reduced motion:**
  - Under `@media (prefers-reduced-motion: reduce)`: bar enter/exit becomes opacity-only (`100ms linear`, keeping `transform: translateX(-50%)`); hold fill still communicates progress cleanly via `clip-path` or stepped opacity/border without bounce/scale.

## Repo conventions to follow

- `ExitDiv` (`src/components/ExitDiv.tsx`) for smooth unmount exits on `{dirty && <UnsavedBar ... />}`.
- Existing tokens (`--dur-fast`, `--dur-base`, `--ease-out`, `--danger-bg`, `--text-on-accent`).

## Steps

1. Create `src/components/request/unsavedBarMotion.css`:
   - `.unsaved-bar.unsaved-bar-motion`: enter `160ms var(--ease-out) both` (`unsaved-in`), exit `[data-state="closing"]` `130ms var(--ease-out) both` (`unsaved-out`: `to { opacity: 0; transform: translate(-50%, 8px); }`, `pointer-events: none`).
   - `.unsaved-discard`: `position: relative; overflow: hidden; user-select: none; min-width: 112px;` (fixed width so nothing shifts!).
   - `.unsaved-discard .hold-fill`: `position: absolute; inset: 0; display: inline-flex; align-items: center; justify-content: center; background: var(--danger-bg); color: var(--text-on-accent); pointer-events: none; clip-path: inset(0 100% 0 0); transition: clip-path 180ms var(--ease-out);`.
   - `.unsaved-discard.holding .hold-fill`: `clip-path: inset(0 0 0 0); transition: clip-path 1000ms linear;`.
   - `.unsaved-discard.kbd-confirm`: danger border/fill tint (`background: var(--danger-bg); color: var(--text-on-accent);`) with zero width change.
   - `@media (prefers-reduced-motion: reduce)` rules preserving `transform: translateX(-50%)` on `.unsaved-bar-motion`.
2. **`src/components/request/UnsavedBar.tsx`**:
   - Import `ExitDiv` from `"../ExitDiv"` and `"./unsavedBarMotion.css"`.
   - Implement clean pointer hold logic (`holding` state + `holdTimer` ref + `pointerId` / `onPointerDown` / `onPointerUp` / `onPointerLeave` / `onPointerCancel`), cleaning up timers on unmount and firing `onDiscard()` on completion.
   - Preserve keyboard accessibility (`onKeyDown` for `Enter`/`Space` triggering a fixed-width 2-step `kbdConfirm` state that resets after `4000ms` or on blur, while `onClick` ignores synthetic clicks following a completed/cancelled pointer hold).
   - Add clear `title="Hold to discard changes"` and screen-reader-friendly text.
3. Add a focused unit test (e.g., `src/components/request/UnsavedBar.test.ts` or helper logic test) verifying timer/hold-duration constants & cleanup behavior if helpful, while keeping Vitest `node` environment compatible (no DOM assumptions unless stubbed cleanly).

## Boundaries

- **Do NOT touch:** `src/layout.css`, `src/styles.css`, `src/motion.css`, `src/components/request/RequestEditor.tsx`, `src/App.tsx`.
- Do NOT remove or alter `onSave`, `shortcut`, or `kind === "new"` behavior.
- Do NOT install any packages.

## Verification

- **Mechanical:** `npm run typecheck`, `npm run test`, `npm run build` all pass.
- **Feel check:**
  - Holding **Discard** smoothly fills the danger overlay left-to-right over `1.0s linear`; releasing at 50% snaps it back in `180ms var(--ease-out)` without discarding; holding all the way discards cleanly.
  - The **Save** button never shifts left or right by a single pixel during any state.
  - Clicking **Save** or completing **Discard** smoothly slides `UnsavedBar` down and out (`130ms var(--ease-out)`) without blocking clicks underneath.
  - Keyboard Tab → Enter → Enter still discards cleanly without requiring a pointer.
  - Under `prefers-reduced-motion: reduce`, `UnsavedBar` stays centered (`translateX(-50%)`) and fades cleanly.
- **Done when:** Mechanical checks pass and a `gemini-4-hydrogen` QA agent issues `APPROVE` per `plans/QA-PLAN.md`.
