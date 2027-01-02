---
name: REST Runner
description: A quiet, precision-engineered desktop API workbench — GitHub Dark default with a crisp cool-slate light twin.
colors:
  bg: "#0d1117"
  bg-soft: "#161b22"
  bg-inset: "#010409"
  bg-input: "#090d13"
  bg-overlay: "#161b22"
  bg-hover: "#21262d"
  border: "#30363d"
  border-muted: "#21262d"
  border-strong: "#484f58"
  text: "#e6edf3"
  text-soft: "#c9d1d9"
  muted: "#8b949e"
  faint: "#7d8590"
  placeholder: "#768390"
  accent: "#2f81f7"
  accent-fg: "#4493f8"
  primary: "#238636"
  primary-hover: "#1f7a33"
  danger: "#f85149"
  danger-bg: "#da3633"
  ok: "#3fb950"
  warn: "#d29922"
  redirect: "#58a6ff"
  brand: "#bc8cff"
  brand-strong: "#8957e5"
  get: "#3fb950"
  post: "#d29922"
  put: "#58a6ff"
  patch: "#a371f7"
  delete: "#f85149"
  tab-underline: "#f78166"
  placeholder-fg: "#ffa657"
  bg-light: "#ffffff"
  bg-soft-light: "#f3f5f8"
  bg-inset-light: "#eef1f5"
  bg-hover-light: "#e6ebf1"
  border-light: "#cbd3de"
  border-muted-light: "#dde2ea"
  border-strong-light: "#aeb8c6"
  text-light: "#141920"
  text-soft-light: "#2e3744"
  muted-light: "#525d6c"
  faint-light: "#5b6675"
  placeholder-light: "#636c76"
  accent-light: "#1f5fd0"
  accent-fg-light: "#1a53b8"
  primary-light: "#1a7f37"
  ok-light: "#135b29"
  warn-light: "#6e4a00"
  redirect-light: "#0b5cc4"
  danger-light: "#bf1f2a"
  brand-light: "#6f3fc9"
  tab-underline-light: "#c4451c"
  placeholder-fg-light: "#8f4500"
typography:
  sans: "Red Hat Text Variable, -apple-system, Segoe UI, sans-serif"
  display: "Red Hat Display Variable, Red Hat Text Variable, sans-serif"
  mono: "JetBrains Mono Variable, ui-monospace, Menlo, Consolas, monospace"
  scale: "xs 11 / sm 12 / md 13 / lg 15 / xl 18 / display 22 (multiplied by --type-scale)"
rounded:
  xs: "4px"
  sm: "5px"
  md: "6px"
  lg: "8px"
  pill: "999px"
---

# REST Runner — Design System

## Direction: Precision Workbench

REST Runner is an **Operate** desktop tool built for hours of focused API work. Think Linear's restraint, optical alignment, and tactile clarity — not a noisy box-inside-box dashboard.

- **Quiet chrome, loud meaning.** Resting surfaces separate primarily through subtle tonal steps (`bg-inset` → `bg` → `bg-soft` → `bg-overlay`) and single-pixel `--border-muted` hairlines. Avoid nested bordered containers, heavy full-contrast dividers, and stacked cards.
- **One selection language.** Active rows, sidebar items, and modal nav entries use a quiet tonal surface shift (`bg-hover` or `bg` + subtle inset ring) and crisp primary ink — never thick one-sided accent stripes on rounded rows, and never competing colors across views (no purple Settings tab next to blue sidebar stripes).
- **Non-negotiable semantic color.** Every hue earns its pixel:
  - **Send Green (`--primary`)** — exclusively for actions that execute requests now (`Send`, `Look up`, `Run`, `Run suite`). Everything else is secondary/neutral.
  - **HTTP Methods** — `--get`, `--post`, `--put`, `--patch`, `--delete`, `--other`.
  - **Brand Purple (`--brand` / `--brand-strong`)** — brand mark, wordmark hyphen, pinned-tab ring, Start/Schedule nodes. Never swapped with `--patch`.
  - **Tab Underline Coral (`--tab-underline`)** — crisp 2px active tab indicator (sliding with `useSlidingUnderline`).
  - **Focus Blue (`--accent` / `--accent-fg`)** — single keyboard focus ring, links, active progress, and text selection.
- **Two themes from one token set.** GitHub Dark (`:root`) default and crisp white + cool-slate chrome light (`[data-theme="light"]`, mirrored in `prefers-color-scheme: light`). Every secondary/status pair passes WCAG AA (`>= 4.5:1`), and `prefers-contrast: more` raises secondary text to `>= 7:1` (`contrast.test.ts`).

## Typography & Density

- **Scale-only.** Use `--fs-xs/sm/md/lg/xl/display` (11/12/13/15/18/22px at Default) — never bare `px` font sizes in app CSS.
- **Density scaling.** `data-density` drives `--type-scale` and `--ui-scale`. Row/control heights use `calc(Npx * var(--ui-scale))`.
- **Roles.** Red Hat Display for titles/headings (`600`, tight `-0.01em` tracking); Red Hat Text for UI chrome and sentence-case labels (`500–600`, no uppercase except HTTP methods and `PROD` guards); JetBrains Mono for URLs, payloads, status codes, timings, variable names, and keycaps.
- **Tabular numerals.** Apply `font-variant-numeric: tabular-nums` / `font-feature-settings: "tnum" 1` on counts, timings, sizes, badges, and tables so live numbers never jitter.
- **Optical alignment.** Table headers (`th`) and input text below them (`td input`) must share identical horizontal padding so labels snap onto vertical datums. Status numbers and units (`13 ms`) sit tightly grouped, never drifting apart.
- **One clock.** Use `formatTime`, `formatDate`, `formatDateTime` in `src/lib/format.ts`.

## Layout, Elevation & Borders

- **Fixed shell.** Top bar (`44px * --ui-scale`), full-bleed Workspace, bottom Status bar (`40px * --ui-scale`), optional 320px right panel slot. Library tab strip is `38px * --ui-scale`. Inspector panes split cleanly on a `1px` hairline splitter (7px hit target, highlights on hover/focus) with aligned `34px` strip headers and `56px` URL/status bands.
- **Declare elevation once.**
  - **Resting surfaces:** tonal step or `1px` hairline (`--border-muted`), never a drop shadow.
  - **Floating overlays** (menus, popovers, dialogs, toasts, quick open): soft multi-layer offset shadow (`--shadow-sm/md/pop/lg`) plus a crisp `1px` ring (`--border`).
- **One radius scale (`--r-*`).** `xs` 4px (badges, kbd, swatches), `sm` 5px (rows, compact controls, tabs), `md` 6px (buttons, URL/status bars, popovers, flow nodes), `lg` 8px (dialogs, quick open, error boxes), `pill` 999px (chips, segmented pills, scrollbar thumbs).
- **Minimal scrollbars.** Thin (`6px`) rounded thumbs that stay quiet at rest and sharpen gently on hover.

## Focus, States & Interactions

- **One keyboard focus ring.** Use **either** `box-shadow: var(--focus-ring)` **or** `outline`, never both stacked on the same element. Mouse clicks (`:focus` without `:focus-visible`) on buttons/rows show no ring; text inputs shift cleanly to `--border-focus` with a subtle translucent halo (`<= 18%` alpha), not a heavy 2px solid slab.
- **Every interactive control is complete.** Default, hover, active press, focus-visible, disabled (`0.5` opacity), and loading/empty/error states.
- **Tactile press physics.** Buttons and primary triggers use crisp `140ms var(--ease-out)` transitions with a subtle `:active` press detent (`scale(0.97)` on buttons, `scale(0.98)` on large clickable cards). Hover never shifts neighbors or steals pointer targets.
- **Drawn icons only.** Author SVGs in `src/components/shell/Icons.tsx` — no emoji or Unicode symbols standing in for icons. Small controls keep at least a `24x24px` hit target via `::after` (WCAG 2.5.8).
- **Smooth, functional motion.**
  - `--dur-fast` `100ms` — hovers, exits, micro-swaps.
  - `--dur-base` `160ms` — routine state changes, sliding underlines, dialog/sheet entrances.
  - `--dur-slow` `280ms` — sidebar/panel reveals ceiling.
  - `--ease-out` `cubic-bezier(0.23, 1, 0.32, 1)` and `--ease-drawer` `cubic-bezier(0.32, 0.72, 0, 1)`. Zero bounce/elastic easing.
  - `prefers-reduced-motion: reduce`: drop spatial travel/scale, keep color/opacity feedback, slow spinners to `2.4s`, collapse overlay animations to `100ms` linear fades.
  - Overlays exit via `useExitTransition` (`data-state="closing"`).

## Key Component Rules

- **Top bar & chrome:** Keep controls quiet at rest (subtle tonal fills, minimal borders). Single `BETA` badge beside the wordmark in the top bar; keep the `Settings Beta` and `About REST Runner Beta` headings intact to satisfy the `beta-identity.check.ts` test contract (`verify/checks/beta-identity.check.ts:67`).
- **Buttons:** Secondary uses subtle tonal fill with translucent hairline (`--btn-border`), lifting smoothly on hover. Guarded production actions use transparent fill + `--guard` outline (or filled env color for request Send) with stable widths so labels never cause layout shift.
- **Tabs & segmented controls:** Underline tabs animate smoothly with `--tab-underline`. Segmented controls use quiet recessed tracks with a single crisp lifted active pill — never heavy inner grid borders.
- **Key/value & assertion tables:** Clean horizontal hairlines only, flush column datums (`th` aligns pixel-for-pixel with `td input`), quiet hover rows, no nested rounded frames.
- **Dialogs & Quick Open:** Flat tonal sections separated by subtle `--border-muted` rules and whitespace — avoid wrapping bordered scroll boxes inside bordered cards inside bordered modals. Quick Open highlights rows with crisp neutral tonal elevation and subtle keycap hints.
- **Flows & Tools:** Keep node palettes calm and scannable (quiet surface rows, semantic dot); give tool headers breathing room without redundant borders or double-thick focus rings.

## Guardrails

- Do not hard-code hex values in component stylesheets (only token blocks, `theme.ts`, and select caret SVG).
- Do not break `data-testid`, accessible names, `aria-*` roles, `contrast.test.ts`, the `Settings Beta` heading contract (`verify/checks/beta-identity.check.ts:67`), or `.unsaved-bar .kbd-hint` opacity rule.
- Do not put white text on dark `--accent` (`#2f81f7` is 3.75:1; use neutral fills or `--accent-fg` for text).
- Keep the CSS cascade single-source: remove duplicate legacy rules in `src/styles.css` rather than piling on higher-specificity overrides.
