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

The app is one window with a bar along the top and a status bar along the bottom (the [status bar](#the-status-bar)).

| Part of the top bar | What it does |
| --- | --- |
| **Brand** | The rest-runner mark. |
| **Request path** (Requests mode, above the URL bar) | Shows where the open request is saved and whether it has unsaved changes. Click a collection or folder to open the sidebar there. Double-click the name, or press `F2`, to rename it. |
| **Suite name** (Testing mode), **Flow name** (Flows mode) | The open suite or flow. Click it to switch to another one without opening the list on the left. |
| **Quick open** (centered) | A search box that opens with Ctrl/Cmd + K. See [Quick open](shortcuts.md). |
| **Environment switch** | A drop-down that shows the colour of the selected environment, with a search box, **None** and your environments. The pencil opens the environment editor (Requests mode only). |

### The status bar

The bar along the bottom holds the four sections, a slot for what is running or has just failed in another section, and two tools. Hover a button for its name, shortcut and status.

| Button | What it does |
| --- | --- |
| **Requests**, **Testing**, **Flows**, **Tools** | Switch section. The open one has a purple icon and a purple line on its top edge. Press `Mod + 1` to `Mod + 4`; with focus in this group the arrow keys move between them. Below 1000 px wide only the open section keeps its name. Testing shows `N✕` after a run with failed cases until you open Testing, and a blue dot while a suite runs. Flows shows a green dot while a flow runs, and `✕` after a failed run until you open Flows. Tools shows an accent dot while a lookup runs, and `✕` when a lookup that finished while you were elsewhere had calls with an error until you open Tools. |
| **Activity** (middle of the bar) | Says "Testing running" (or Flows, Tools, or two of them) while work continues in a section you are not looking at, or "✕ Testing: 3 failed" after a run that failed until you open that section. Click what is running to open it, also when its tab was closed. Otherwise it says "Nothing running". |
| **{x}** Variables (Requests only) | Opens the [Variables sidebar](requests.md#placeholders-and-variables). The badge counts placeholders in the open request that have no value. |
| **Lock** Certificates | Opens the Certificates panel: the certificate this request uses (with **Send without a certificate**), and every imported certificate. A green dot means the open request uses a certificate; amber means one expires within 30 days. **Manage…** opens the full dialog. |

Both panels open the same way: beside the content (over its right edge in windows under 1100 px wide and in Flows), with a ✕ button and Escape to close and the status bar button to toggle. Only one is open at a time, and each is remembered for the next start.

**Requests mode** has three parts. On the left is the collections sidebar (collections, requests and history; hide it with the **Collections** button at the left of the status bar or `Mod + B`). In the middle is the request: the URL row with **Send** and a ⋯ menu, a row of tabs for Params, Auth, Headers, Body and Scripts, and the open tab below; Save as example, Run with CSV and cURL are in the ⋯ menu next to Send, and a bar with **Save** appears over the bottom of the column whenever the request has unsaved changes. On the right is the response, with a status band that lines up with the URL row, and tabs for Body, Headers, Sent request and Scripts. The request and response are flat panes divided by a 1px line: drag it to resize (your split is remembered; double-click it to reset; arrow keys move it when it has focus). Below 1000 px of room the panes stack and share the height, and below 1100 px of window width the sidebar floats over them instead of pushing them. The top bar always stays on one row: when space runs short it drops the request's folder path, then turns Quick open into a search icon with its shortcut hint, then narrows the environment switch. The status bar never moves.

In Testing and Flows the list on the left (suites and runs, flows and runs) can be hidden with the **«** button to give the middle more room; whether it is hidden is remembered. The suite or flow name in the top bar switches between items either way.

**Testing mode** has suites and test runs on the left, the open suite in the middle, and the latest run on the right. See [Testing](testing.md).

**Flows mode** has flows and flow runs on the left, the flow's canvas in the middle, and the selected step's settings (or the latest run) on the right. See [Flows](flows.md).

**Tools mode** has your tools and a tool's recent lookups on the left and the tool's page in the middle, in Use or Build mode. A tool's page can be laid out as a dashboard of sections and tabs. See [Tools](tools.md) and its [Layout](tools.md#layout).

## Your first request

1. In Requests mode, type a URL such as `https://httpbin.org/get`. A URL with no `http://` or `https://` gets `http://` added.
2. Pick a method from the drop-down on the left of the URL bar.
3. Press **Send**, or press Enter in the URL box, or Ctrl/Cmd + Enter anywhere.
4. The response appears on the right with its status, time, size and body. If the request fails, the pane shows why. The default time limit is 5 minutes once the request leaves the queue. See [the response viewer](requests.md#the-response-viewer).
5. Press Ctrl/Cmd + S (or **Save**) to keep the request in a [collection](collections.md).

The request you are editing is remembered between launches, even if you never save it.

## Settings

The **info button** in the top bar opens Settings, a dialog with a list on the left:

- **General:** **Appearance** (System, Light or Dark), **Display density** (Compact, Default, Comfortable or Larger: how large text and rows are; it applies to every section and dialog and is remembered. When the system asks for more contrast, the app also strengthens secondary text and outlines), **Confirm production requests** (asks before you send a request, run a batch, suite or test case, start a flow, or press an Action in Tools on an environment marked as production; scheduled runs never ask), **Rainbow brackets** (on by default; see [Rainbow brackets](requests.md#rainbow-brackets)), **Response size limit (bytes)** (see [Response size limits](requests.md#response-size-limits)), **Request time limit (seconds)** (5 minutes by default, or 0 to turn it off; see [Request time limit](requests.md#request-time-limit)) and a note on where secrets are stored.
- **Keyboard shortcuts:** the list from [Quick open and keyboard shortcuts](shortcuts.md).
- **About & updates:** the installed version.

## Updating REST Runner

The beta does not update itself: install a newer beta build by hand. The rest of this section is about REST Runner.

REST Runner never checks for updates by itself. To update an installed copy, click the **gear button** in the top bar or press `Mod + ,`, which opens Settings (or choose **REST Runner › Check for Updates…** on macOS, or **Settings and about…** in Quick open), go to **About & updates** and press **Check for updates**. If there is a newer release you see its notes; **Download and install** installs it and restarts the app. If a batch, test run or flow is running, it asks before stopping it. Your saved data stays.

Updates only work in installed builds, not in `npm run tauri dev`. Versions before v0.3.0 have no updater: install v0.3.0 by hand once. On macOS 14 or older, stay on v0.3.10: the update check does not look at the macOS version, and later releases need macOS 15. Maintainers: see [releasing.md](releasing.md).

## Where to go next

- Batch the request over a spreadsheet: [CSV batch runs](batch-runs.md).
- Add checks and run several requests in order: [Testing](testing.md).
- Chain cases, suites and saved requests with branches and retries: [Flows](flows.md).
- Turn saved requests into a lookup page: [Tools](tools.md).
- Pull a token out of one response and use it in the next request: [scripting](scripting.md#quick-example).
