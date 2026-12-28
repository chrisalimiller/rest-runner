# Getting started

## Install the app

Download the installers from the repository's [latest release](https://github.com/chrisalimiller/rest-runner/releases/latest) (the Releases page on GitHub). They are:

- a `.dmg` for macOS 15 (Sequoia) or later that runs on both Apple Silicon and Intel Macs.
- an `.msi` and a setup `.exe` for Windows.

The builds are not signed with a paid certificate, so the first launch needs one extra step:

- **macOS:** right-click the app and choose **Open**. If macOS says the app is damaged, run `xattr -cr "/Applications/REST Runner.app"` once in Terminal.
- **Windows:** on the SmartScreen prompt, click **More info**, then **Run anyway**.

## First launch

A fresh install opens a welcome screen: import a workspace file a teammate exported, open the sample workspace, or start empty. See [First run](collections.md#first-run).

## Run it from source

You need Node 22 or newer and Rust (stable). On Windows also install the WebView2 runtime (already on Windows 11) and the Visual Studio C++ build tools. See the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

```sh
npm install
npm run tauri dev     # run the desktop app with hot reload
npm test              # unit tests
npm run typecheck     # TypeScript check
npm run tauri build   # build an installer for the current OS
```

Notes:

- `npm run dev` and `npm run build` first run `scripts/ensure-deps.mjs`, which runs `npm install` if any package listed in `package.json` is missing from `node_modules`. If you pull changes that add packages, you do not need to remember to install them yourself.
- `npm run dev` on its own starts the UI in a normal browser at `http://localhost:1430`. That is handy for layout work, but requests then go through the browser's `fetch`, so CORS rules apply and the native Save dialog is replaced by a normal file download. Use `npm run tauri dev` to get the real app.
- The JetBrains Mono font is bundled in `src/assets/fonts`, so the app works offline.

## A tour of the window

The app is one window with two pages, **Library** and **Runs**, a bar along the top and a status bar along the bottom.

| Part of the top bar | What it does |
| --- | --- |
| **Brand** | The rest-runner mark. |
| **Library**, **Runs** | The two pages (`Mod + 1` and `Mod + 2`). A red number on Runs counts the runs that failed since you last opened that page. |
| **Quick open** (centered) | A search box that opens with Ctrl/Cmd + K. See [Quick open](shortcuts.md). |
| **Environment switch** | A drop-down that shows the colour of the selected environment, with a search box, **None** and your environments. The pencil opens the environment editor. |

### The Library

The Library holds everything you save. The sidebar on the left lists it by [project](collections.md#projects): collections with their requests, then suites, flows and tools. A suite, a flow and a tool show how their last run ended, and a flow with a schedule shows when it runs next.

- **Filter the library** at the top narrows every kind at once, by name, method and URL.
- **+ New** at the bottom makes a request, a suite, a flow, a tool, a collection or a project. **Import** reads files from other apps and from REST Runner.
- Right-click a row, or use its **⋯** button, for its actions.
- Hide the sidebar with the button at the left of the status bar or `Mod + B`, and drag its edge to change its width. Both are remembered.

What you open gets a tab above the editor, whatever its kind, and one item has one tab. A single click opens a preview tab (its name is in italics) that the next one replaces; a double-click, or editing it, keeps it. Tabs come back when you start the app again. Closing a tab does not stop what runs in it. See [Tabs](requests.md#working-with-tabs).

- **A request** has the URL row with **Send** and a ⋯ menu, a row of tabs for Params, Auth, Headers, Body and Scripts, and the response at the right. Save as example, Add rows or a CSV and cURL are in the ⋯ menu next to Send, and a bar with **Save** appears over the bottom of the column whenever the request has unsaved changes. The request and response are flat panes divided by a 1px line: drag it to resize (your split is remembered; double-click it to reset; arrow keys move it when it has focus). Below 1000 px of room the panes stack and share the height.
- **A suite** has its cases, and the latest run at the right. See [Testing](testing.md).
- **A flow** shows its steps as Steps or on the Map, with the chosen step or the latest run at the right. See [Flows](flows.md).
- **A tool** has its page, where you use it and edit it, and its recent lookups. See [Tools](tools.md).

Below 1100 px of window width the sidebar floats over the editor instead of pushing it.

### Runs

Runs lists every send, CSV run, suite run, flow run and lookup of the last 30 days, with the running ones on top. Pick one to see why it failed and what changed since it last passed, then run it again, compare it, export it, pin it or delete it. A send can be opened as it was sent, in a request tab.

### The status bar

The bar along the bottom is the same on both pages. Hover a button for its name, shortcut and status.

| Button | What it does |
| --- | --- |
| **Sidebar** (Library only) | Shows or hides the library sidebar. |
| **Activity** (middle of the bar) | Names the CSV run, suite, flow or lookup that is running, or says how many are. Click it to open what is running, also when its tab was closed; with more than one it opens Runs. Otherwise it says "Nothing running". |
| **{x}** Variables | Opens the [Variables sidebar](requests.md#the-variables-sidebar). The badge counts placeholders in the open request that have no value. |
| **Lock** Certificates | Opens the Certificates panel: the certificate the open request uses (with **Send without a certificate**), and every imported certificate. A green dot means the open request uses a certificate; amber means one expires within 30 days. **Manage…** opens the full dialog. |

Both panels open the same way: beside the content (over its right edge in windows under 1100 px wide and beside a flow), with a ✕ button and Escape to close and the status bar button to toggle. Only one is open at a time, and each is remembered for the next start.

## Your first request

1. In the Library, press **+ New** and **Request** (or `Mod + T`) and type a URL such as `https://httpbin.org/get`. A URL with no `http://` or `https://` gets `http://` added.
2. Pick a method from the drop-down on the left of the URL bar.
3. Press **Send**, or press Enter in the URL box, or Ctrl/Cmd + Enter anywhere.
4. The response appears on the right with its status, time, size and body. If the request fails, the pane shows why. The default time limit is 5 minutes once the request leaves the queue. See [the response viewer](requests.md#the-response-viewer).
5. Press Ctrl/Cmd + S (or **Save**) to keep the request in a [collection](collections.md).

The request you are editing is remembered between launches, even if you never save it.

## Settings

The **gear button** in the top bar opens Settings, a dialog with a list on the left:

- **General:** **Appearance** (System, Light or Dark), **Display density** (Compact, Default, Comfortable or Larger: how large text and rows are; it applies to every page and dialog and is remembered. When the system asks for more contrast, the app also strengthens secondary text and outlines), **Confirm production requests** (asks before you send a request, run a batch, suite or test case, start a flow, or press an Action in a tool on an environment marked as production; scheduled runs never ask), **Rainbow brackets** (on by default; see [Rainbow brackets](requests.md#rainbow-brackets)), **Response size limit (bytes)** (see [Response size limits](requests.md#response-size-limits)), **Request time limit (seconds)** (5 minutes by default, or 0 to turn it off; see [Request time limit](requests.md#request-time-limit)) and a note on where secrets are stored.
  - **Saved runs** in General shows how much space saved runs and pinned runs use and lets you clear unpinned runs.
- **Keyboard shortcuts:** the list from [Quick open and keyboard shortcuts](shortcuts.md).
- **About & updates:** the installed version.

## Updating REST Runner

The beta does not update itself: install a newer beta build by hand. The rest of this section is about REST Runner.

REST Runner never checks for updates by itself. To update an installed copy, click the **gear button** in the top bar or press `Mod + ,`, which opens Settings (or choose **REST Runner › Check for Updates…** on macOS, or **Settings and about…** in Quick open), go to **About & updates** and press **Check for updates**. If there is a newer release you see its notes; **Download and install** installs it and restarts the app. If a batch, test run or flow is running, it asks before stopping it. Your saved data stays.

Updates only work in installed builds, not in `npm run tauri dev`. Versions before v0.3.0 have no updater: install v0.3.0 by hand once. On macOS 14 or older, stay on v0.3.10: the update check does not look at the macOS version, and later releases need macOS 15. Maintainers: see [releasing.md](releasing.md).

## Where to go next

- Send the request once for each row of a spreadsheet: [Rows](batch-runs.md).
- Add checks and run several requests in order: [Testing](testing.md).
- Chain cases, suites and saved requests with branches and retries: [Flows](flows.md).
- Turn saved requests into a lookup page: [Tools](tools.md).
- Pull a token out of one response and use it in the next request: [scripting](scripting.md#quick-example).
