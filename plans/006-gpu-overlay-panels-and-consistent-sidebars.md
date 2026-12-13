# 006 — GPU-composited overlay panels & consistent left sidebars

- **Status**: TODO
- **Commit**: `c1d6005` (depends on `001`)
- **Severity**: MEDIUM
- **Category**: Performance / Spatial consistency / Cohesion
- **Estimated scope**: 1 new CSS file (`src/components/panelsSidebarMotion.css`) + 9 TSX files (`src/components/variables/VariablesPanel.tsx`, `src/components/CertificatesPanel.tsx`, `src/components/flows/NodeSettings.tsx`, `src/App.tsx`, `src/components/testing/TestingApp.tsx`, `src/components/flows/FlowsApp.tsx`, `src/components/tools/ToolsApp.tsx`, `src/components/request/CurlPanel.tsx`, `src/components/flows/FlowRowsView.tsx`)

## Problem

1. **Right inspector panels cause jarring 320px workspace jumps:**
   - `VariablesPanel` (`src/components/variables/VariablesPanel.tsx:267-290`), `CertificatesPanel` (`src/components/CertificatesPanel.tsx:55-68`), and Flows `NodeSettings` (`src/components/flows/NodeSettings.tsx:411-425`) mount/unmount instantaneously in the flex/grid layout, snapping the entire main workspace sideways. The user specifically requested **GPU-composited slide-over overlays** for these right panels.
2. **Inconsistent left sidebar animation across the 4 modes:**
   - Requests left sidebar (`.side-slot`, `src/App.tsx:1259-1266`, `src/motion.css:76-92`) animates collapse/expand over `280ms`, while Testing (`TestingApp.tsx:389-393`), Flows (`FlowsApp.tsx:594-602`), and Tools (`ToolsApp.tsx:532-537`) toggle `.nav-collapsed` (`--nav-w: 40px`) instantaneously with zero transition.
   - Narrow-window `.requests-sidebar.overlay` & `.side-scrim` (`src/App.tsx:1292-1296`) slide in (`220ms`) with **no exit animation** when closed.
3. **Abrupt secondary disclosures:**
   - `CurlPanel` (`src/components/request/CurlPanel.tsx:53-81`) animates its inner fold with `<Collapse>`, but the outer `.curl-panel` snaps into view with no motion.
   - `FlowRowsView` (`src/components/flows/FlowRowsView.tsx:40-57`) toggles `{open && step.child && <div className="rows-step-body">...</div>}` instantaneously instead of using `<Collapse>`.

## Target

- Create `src/components/panelsSidebarMotion.css` (imported by the components below):
  1. **GPU-composited slide-over right panels (`VariablesPanel`, `CertificatesPanel`, Flows `NodeSettings`):**
     - Render `.variables-panel.rr-overlay-panel` and `.certs-panel.rr-overlay-panel` as `position: fixed; top: var(--topbar-h, 40px); bottom: var(--statusbar-h, 28px); right: 0; z-index: 65; width: 320px; max-width: calc(100vw - 24px); box-shadow: -12px 0 32px var(--shadow-pop);` (measure or inspect exact topbar/statusbar heights — even cleaner: position `.app-body { position: relative; }` and place `.side-panel-slot` or the portaled `<aside>` as `position: absolute; top: 0; bottom: 0; right: 0; z-index: 65;` inside `.app-body` so it automatically respects TopBar and StatusBar at every UI scale and density!).
     - Render Flows `NodeSettings` (`.flow-panel.rr-overlay-panel`) as `position: absolute; top: 0; bottom: 0; right: 0; z-index: 35; width: var(--panel-w, 420px); max-width: calc(100% - 48px); box-shadow: -12px 0 32px var(--shadow-pop);` inside `.flows-layout` (which already has `position: relative;`!) and ensure `.flows-layout` grid gives the canvas full width (`grid-template-columns: var(--nav-w, 240px) minmax(0, 1fr);`) when `NodeSettings` is an overlay — double-check `FlowsApp.tsx` so any resize handle for `--panel-w` still aligns with the left edge of the overlay panel and the flow canvas never jumps when clicking a node!
     - Enter/exit animations on all 3 right panels via `useExitTransition(ref)` + `data-state="open"`:
       - Enter: `@keyframes rr-panel-right-in { from { opacity: 0; transform: translateX(100%); } }` — `240ms var(--ease-drawer) both`.
       - Exit (`[data-state="closing"]`): `@keyframes rr-panel-right-out { to { opacity: 0; transform: translateX(100%); } }` — `160ms var(--ease-out) both`, `pointer-events: none`.
     - Zero horizontal layout reflow on open or close!
  2. **Consistent animated left sidebars across all 4 modes:**
     - Animate `.runbook`, `.flows-layout`, and `.tools-layout` `grid-template-columns` transition cleanly (`transition: grid-template-columns var(--dur-slow) var(--ease-drawer);`) — note modern Chromium/WebKit (Tauri WebView2 / Safari) natively interpolates `grid-template-columns` between two explicit pixel values (`240px` ↔ `40px`)!
     - Crucially: set `--nav-w: 40px` explicitly on `.nav-collapsed` (already done!) AND ensure `body.dragging-split .runbook, body.dragging-split .flows-layout, body.dragging-split .tools-layout { transition: none; }` so dragging the resize handle stays 1:1 with zero lag!
     - Also switch `.side-slot` (Requests sidebar) timing in `panelsSidebarMotion.css` to `var(--dur-slow) var(--ease-drawer)` so all 4 modes share the exact same crisp drawer curve (`280ms cubic-bezier(0.32, 0.72, 0, 1)`).
     - Add matching `ExitDiv` / `useExitTransition` exit animations to narrow-window `.requests-sidebar.overlay` (`translateX(-24px)` + `opacity: 0`, `160ms var(--ease-out)`) and `.side-scrim` (`opacity: 0`, `160ms var(--ease-out)`).
  3. **Secondary disclosures (`CurlPanel` & `FlowRowsView`):**
     - `CurlPanel`: wrap outer `.curl-panel` with `useExitTransition` (or subtle enter `160ms var(--ease-out)` `translateY(-4px)` + opacity + `120ms` exit) so opening/closing cURL from the toolbar feels as polished as its inner `<Collapse>`.
     - `FlowRowsView`: wrap `rows-step-body` in `<Collapse open={open}>` (matching `FlowRunPanel.tsx:70`), keeping `step.child` guarded so empty rows stay lightweight, with smooth chevron/content reveal.
  4. **Reduced motion:** `@media (prefers-reduced-motion: reduce)` turns all right-panel slides into `120ms` opacity fades, disables sidebar `grid-template-columns` transitions, and disables `CurlPanel` travel.

## Repo conventions to follow

- `useExitTransition` (`src/components/useExitTransition.ts`) & `ExitDiv` (`src/components/ExitDiv.tsx`).
- `<Collapse>` (`src/components/Collapse.tsx`), exemplar `src/components/flows/FlowRunPanel.tsx:70`.
- `body.dragging-split` disables sidebar transitions during pointer resize (`src/layout.css:4189`).

## Steps

1. Create `src/components/panelsSidebarMotion.css` with:
   - `.app-body { position: relative; }` and `.side-panel-slot { position: absolute; top: 0; right: 0; bottom: 0; z-index: 65; pointer-events: none; }` (with `.side-panel-slot > * { pointer-events: auto; }`), so `VariablesPanel` and `CertificatesPanel` sit cleanly as GPU-composited overlays with zero workspace reflow.
   - `.rr-overlay-panel` enter (`rr-panel-right-in 240ms var(--ease-drawer) both`) and `[data-state="closing"]` exit (`rr-panel-right-out 160ms var(--ease-out) both; pointer-events: none;`), plus elevation shadow.
   - Flows `.flows-layout` overlay rules for `.flow-panel.rr-overlay-panel` (inspect `FlowsApp.tsx` carefully first to see how `with-report`, `FlowRunPanel`, and `NodeSettings` share the right column — ONLY convert `NodeSettings` to an overlay if it doesn't collide with `FlowRunPanel` or `FlowRunReport`, or convert the `.flow-panel` right drawer cleanly and keep the resize handle aligned!).
   - Consistent left-sidebar transition rules across `.runbook`, `.flows-layout`, `.tools-layout`, `.side-slot`, and `.sb-sidebar` using `var(--dur-slow) var(--ease-drawer)`, with `body.dragging-split` disabling transitions.
   - Narrow overlay sidebar & scrim exit keyframes (`rr-slide-out 160ms var(--ease-out) both`, `rr-fade-out 160ms var(--ease-out) both`).
   - `.curl-panel.rr-curl-reveal` enter/exit (`160ms` / `120ms` `var(--ease-out)`).
   - `@media (prefers-reduced-motion: reduce)` rules for every selector above.
2. **`src/components/variables/VariablesPanel.tsx`**: Import `"../panelsSidebarMotion.css"`, attach `useExitTransition(ref)`, add `data-state="open"` and `rr-overlay-panel` class on `<aside>`.
3. **`src/components/CertificatesPanel.tsx`**: Import `"./panelsSidebarMotion.css"`, attach `useExitTransition(ref)`, add `data-state="open"` and `rr-overlay-panel` class on `<aside>`.
4. **`src/components/flows/NodeSettings.tsx` & `src/components/flows/FlowsApp.tsx`**:
   - Read `FlowsApp.tsx` around where `<NodeSettings>` and `<FlowRunPanel>` and the panel resize handle are rendered before editing.
   - Attach `useExitTransition` to `NodeSettings`'s `<aside className="flow-panel rr-overlay-panel" data-state="open">`.
   - Ensure the Flows canvas stays full width (no horizontal jump when selecting/deselecting a node) and that closing `NodeSettings` plays its smooth GPU slide-out without blocking canvas clicks.
   - Import `"../panelsSidebarMotion.css"` in `FlowsApp.tsx`.
5. **`src/App.tsx`**:
   - Import `"./components/panelsSidebarMotion.css"`.
   - Wrap narrow-window `.requests-sidebar.overlay` (via ref + `useExitTransition`) and `.side-scrim` (via `<ExitDiv className="side-scrim" ... />`) so closing the overlay sidebar animates both sidebar and scrim out cleanly.
6. **`src/components/testing/TestingApp.tsx` & `src/components/tools/ToolsApp.tsx`**:
   - Import `"../panelsSidebarMotion.css"` so the consistent animated left-sidebar grid transition applies in Testing and Tools (and verify `nav-resize` handle tracks smoothly without transition lag while dragging via `body.dragging-split`).
   - Note: check if `TestingSidebar`, `FlowsSidebar`, or `ToolsSidebar` has a visual jump on inner content when collapsing to `40px`; add subtle `overflow: hidden` / opacity fade on collapsing nav labels if needed so text doesn't clip awkwardly mid-transition.
7. **`src/components/request/CurlPanel.tsx`**:
   - Import `"../panelsSidebarMotion.css"`, add a ref + `useExitTransition(ref)` + `data-state="open"` + `rr-curl-reveal` on the root `.curl-panel` div.
8. **`src/components/flows/FlowRowsView.tsx`**:
   - Import `Collapse` from `"../Collapse"` and wrap `rows-step-body` inside `<Collapse open={open}>` (only rendering the inner `<Collapse>` when `step.child` exists).

## Boundaries

- **Do NOT touch:** `src/styles.css`, `src/layout.css`, `src/motion.css`, `src/main.tsx`, `src/Root.tsx`, `src/components/testing/SuiteEditor.tsx`, `src/components/request/RequestEditor.tsx`, `src/components/tools/ToolBlocks.tsx`, `src/components/tools/tools.css`.
- Do NOT break `ToolsSidebar.test.tsx` or `ToolUse.test.tsx` (guard any DOM APIs inside effects).
- Do NOT install any packages.

## Verification

- **Mechanical:** `npm run typecheck`, `npm run test`, `npm run build` all pass.
- **Feel check:**
  - Opening/closing `VariablesPanel`, `CertificatesPanel`, and Flows `NodeSettings` slides smoothly over the right edge (`240ms` in / `160ms` out) with **zero horizontal reflow** of the editor or flow canvas.
  - Collapsing/expanding the left sidebar in Requests, Testing, Flows, and Tools all animate smoothly at `280ms var(--ease-drawer)`; dragging the sidebar resize handle stays instant (`body.dragging-split`).
  - Narrow-window overlay sidebar and scrim animate smoothly on both open and close.
  - Opening/closing `CurlPanel` and expanding steps in `FlowRowsView` disclose smoothly.
  - Under `prefers-reduced-motion: reduce`, overlays fade cleanly with no horizontal travel and sidebars toggle cleanly.
- **Done when:** Mechanical checks pass and a `gemini-4-hydrogen` QA agent issues `APPROVE` per `plans/QA-PLAN.md`.
