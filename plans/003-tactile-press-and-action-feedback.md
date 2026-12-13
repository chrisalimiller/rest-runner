# 003 — Tactile press & inline action feedback

- **Status**: TODO
- **Commit**: `c1d6005` (depends on `001`)
- **Severity**: MEDIUM
- **Category**: Physicality & origin / Feedback / Cohesion
- **Estimated scope**: 1 new CSS file (`src/components/feedbackMotion.css`) + 4 TSX files (`src/Root.tsx`, `src/components/CopyMenu.tsx`, `src/components/request/RequestEditor.tsx`, `src/components/BatchPane.tsx`)

## Problem

1. **Missing tactile press feedback:** Across the entire app, only `.url-row .send:active` (`src/motion.css:212-214`, `scale(0.98)` at `60ms`) has `:active` feedback. Toolbar buttons (`.secondary`, `.primary-outline`, `.send`, `.icon-btn`, `.copy-split-main`, `.copy-split-caret`, `.env-picker-btn`, `.method-trigger`) feel lifeless on click.
2. **Silent & redundant action confirmations:**
   - Clicking **Format** in `src/components/request/RequestEditor.tsx:351-380` replaces JSON/GraphQL text with zero visual confirmation.
   - Clicking **Copy** in `src/components/CopyMenu.tsx:73-135` snaps the icon/label abruptly AND fires a redundant toast notification.
3. **Inconsistent Run/Stop button in Batch mode:**
   - `src/components/BatchPane.tsx:453-461` conditionally mounts/unmounts two separate `<button>` elements for Run vs. Stop, whereas `SendButton.tsx` smoothly crossfades labels with an `8px` vertical shift (`160ms var(--ease-out)`).

Current verbatim excerpts:
```tsx
/* src/components/CopyMenu.tsx:113-124 */
<button type="button" className={`copy-split-main ${copied ? "copied" : ""}`} ...>
  {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
  <span>{copied ? "Copied" : "Copy"}</span>
</button>

/* src/components/BatchPane.tsx:453-461 */
{running ? (
  <button className="send cancel" onClick={stop}>Stop</button>
) : (
  <button className="send" onClick={() => void start()} disabled={...}>
    {chosen.length === 0 ? "Select rows to run" : `Run ${chosen.length} ${chosen.length === 1 ? "request" : "requests"}`}
  </button>
)}
```

## Target

- Create `src/components/feedbackMotion.css` (imported once in `src/Root.tsx`):
  - **Tactile press scale:** On interactive pressable controls (`.secondary`, `.primary-outline`, `.send`, `.icon-btn`, `.copy-split-main`, `.copy-split-caret`, `.env-picker-btn`, `.method-trigger`, `.earlier-trigger`, `.url-row .send`), apply `transition: transform 140ms var(--ease-out)` (preserving existing background/border/color transitions cleanly!) and `:active:not(:disabled) { transform: scale(0.97); }`.
  - **Icon swap crossfade (`.icon-swap`):** Overlapping two stacked icon spans (`grid-area: 1 / 1`) transitioning `opacity` and `transform: scale(0.88 → 1)` over `150ms var(--ease-out)` when switching Copy → Check (or Format → Check).
  - **Batch Run/Stop crossfade (`.batch-send`):** Mirror `SendButton`'s stacked label transition (`translateY(±8px)` + `opacity`, `var(--dur-base) var(--ease-out)`) inside one persistent `<button>` so `running` flips smoothly without remounting or losing focus.
  - **Reduced motion:** `@media (prefers-reduced-motion: reduce)` disables press `scale`, vertical label travel, and icon scale, keeping crisp `opacity` / color confirmation.

## Repo conventions to follow

- Inline SVG icons from `src/components/shell/Icons.tsx` (`CheckIcon`, `CopyIcon`).
- Exemplar for stacked label crossfade: `src/components/request/SendButton.tsx` and `src/motion.css:225-250`.

## Steps

1. Create `src/components/feedbackMotion.css` containing:
   - Tactile `:active:not(:disabled)` `scale(0.97)` rules with `140ms var(--ease-out)` (making sure not to clobber existing `background-color`/`border-color`/`color`/`box-shadow` transitions on `.secondary`, `.primary-outline`, `.send`, `.url-row .send`).
   - `.icon-swap` / `.icon-swap-item` (`display: inline-grid; place-items: center;` with `opacity` + `scale(0.88)` → `1` over `150ms var(--ease-out)`).
   - `.format-btn` confirmation styles (fixed min-width or inline checkmark `.icon-swap` + subtle `color: var(--ok)` tint while confirmed so neighboring controls never shift).
   - `.batch-send` stacked `.batch-send-a` / `.batch-send-b` label crossfade (`var(--dur-base) var(--ease-out)`).
   - `@media (prefers-reduced-motion: reduce)` overrides.
2. **`src/Root.tsx`**: Add `import "./components/feedbackMotion.css";` near the top imports.
3. **`src/components/CopyMenu.tsx`**:
   - Read lines `60-115` to locate where the primary copy action triggers `toast.show(...)` and sets `copied`.
   - Remove the redundant `toast.show` on the primary Copy click (keep toast if an option from the dropdown menu triggers a copy that doesn't show inline, or show the inline `"Copied"` state for dropdown selections too so feedback is unified and never doubled).
   - Render both `<CopyIcon size={12} />` and `<CheckIcon size={12} />` inside an `.icon-swap` wrapper with `data-active={copied ? "b" : "a"}` so the icon crossfades smoothly instead of snapping. Keep `aria-label` and `Copy`/`Copied` label intact (set a `min-width` on `.copy-split-main` so `"Copy"` ↔ `"Copied"` doesn't jitter neighboring toolbar items).
4. **`src/components/request/RequestEditor.tsx`**:
   - Add a small `formatted` boolean state with a `1400ms` reset timer (cleaned up on unmount / bodyMode change) for the JSON and GraphQL **Format** buttons (`lines 351-380`).
   - When formatting produces a change (or succeeds cleanly), briefly show a smooth inline checkmark + `"Formatted"` state (`.format-btn.ok`) using `.icon-swap`, keeping layout stable and immediately interruptible if clicked again.
5. **`src/components/BatchPane.tsx`**:
   - Replace the conditional two-button swap (`lines 453-461`) with a single persistent `<button type="button" className={`send batch-send ${running ? "cancel running" : ""}`} ...>` whose inner `.batch-send-a` (Run label) and `.batch-send-b` ("Stop") crossfade smoothly via `160ms var(--ease-out)` while preserving exact `disabled` and `onClick` semantics (`running ? stop() : void start()`).

## Boundaries

- **Do NOT touch:** `src/styles.css`, `src/layout.css`, `src/motion.css`, `src/main.tsx`, `src/components/request/SendButton.tsx`, `src/components/request/CurlPanel.tsx`, `src/components/request/UnsavedBar.tsx`.
- Do NOT add press scale to tree rows, tab items, or keyboard list items.
- Do NOT install any packages.

## Verification

- **Mechanical:** `npm run typecheck`, `npm run test`, `npm run build` all pass.
- **Feel check:**
  - Clicking toolbar buttons gives a crisp, subtle `scale(0.97)` press response (`140ms`) with zero layout shift.
  - Clicking **Copy** smoothly crossfades Copy → Check without resizing the button or spamming a duplicate toast.
  - Clicking **Format** on valid JSON/GraphQL acknowledges with a smooth `150ms` inline checkmark confirmation.
  - Clicking **Run** / **Stop** in Batch mode smoothly crossfades inside one button without losing keyboard focus.
  - Under `prefers-reduced-motion: reduce`, scale/translate are dropped while opacity/color feedback remains clear.
- **Done when:** Mechanical checks pass and a `gemini-4-hydrogen` QA agent issues `APPROVE` per `plans/QA-PLAN.md`.
