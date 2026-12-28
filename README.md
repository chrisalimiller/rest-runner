<p align="center"><img src="brand/app-icon.png" alt="" width="88"></p>
<h1 align="center">REST Runner</h1>

> **This branch is REST Runner Beta.** It installs beside REST Runner with its own data and keychain entries. It never checks for updates: beta builds are installed by hand (`npm run tauri build`).
<p align="center">Send a request. Send it for every row of a CSV. Test it. Chain it.<br>A lightweight, local desktop app for macOS and Windows.</p>

<p align="center">
  <a href="#get-it">Get it</a> Â·
  <a href="docs/README.md">User guide</a> Â·
  <a href="docs/getting-started.md">Getting started</a> Â·
  <a href="docs/shortcuts.md">Shortcuts</a>
</p>

<p align="center"><img src="docs/images/requests.png" alt="The Library: the sidebar with requests, a suite, a flow and a tool on the left, the open tabs above the request editor, and the response with colored brackets on the right" width="860"></p>

## One app, four jobs

The window has two pages, switched at the top or with `Ctrl/Cmd + 1` and `2`. The **Library** holds your requests, suites, flows and tools in one sidebar, grouped in projects, and opens each in a tab. **Runs** lists everything that was sent or run, with why it failed and what changed since it last passed. Anything that is running keeps going while you look at something else.

### Requests
Build a request with params, auth, headers, a body and optional scripts (one row of tabs under the URL), with `{{placeholders}}`, and read the response next to it, including the exact request that was sent. The response is Pretty or Raw, with a Beautify button for Raw. A Save bar appears when a request has unsaved changes. Keep requests in collections and folders, open several as tabs, import a cURL command, or collections and environments from Postman, Insomnia, Bruno or a .env file.

See where a saved request is used and open its suite case, flow step or tool call from there. Use **Use this request inâ€¦** to add another link.

### Rows: one request, many values
Write the request once with `{{column}}` placeholders, then drop a CSV, paste from a spreadsheet or type the rows. They stay with the request, and results stream in beside them. Failed rows open by themselves, and a click on a value makes it a column. Export an HTML or CSV report, or a Python/Bash script to run it without the app.


<p align="center"><img src="docs/images/batch.png" alt="A request with twelve rows: eleven passed, and the one that failed is open with its answer" width="760"></p>

### Test suites
Ordered test cases with no-code assertions (status, time, headers, JSON paths) and optional JavaScript scripts using the `rr` API. A case can have its own request or link to a saved one and override individual parts. A suite can run once per CSV row. See [docs/testing.md](docs/testing.md).

<p align="center"><img src="docs/images/testing.png" alt="A suite with assertions and the results of its last run" width="760"></p>

### Flows
Chain cases, suites and saved requests with branches, loops, retries and schedules, as a list of steps or on the Map. See [docs/flows.md](docs/flows.md).

<p align="center"><img src="docs/images/flows.png" alt="A flow in Steps showing one request passing a kept value to the next step, with the selected step's result on the right" width="760"></p>

### Tools
Turn saved requests into small lookup pages. Type an ID, press **Look up**, and see the answers of several requests side by side. Press **Edit** to add blocks and fields using live answers on the same page.

- **Response views.** Tables (sortable, filterable, with expandable rows), fields, numbers, status badges, line, bar and area charts, text and images. CSV and XML responses read as data, and a call can follow API pagination.
- **Dashboard layout.** Size blocks on a 12-column grid and group them into collapsible sections or tabs.
- **Interactive inputs.** Number, date, date range, switch and dropdown inputs (a dropdown can be filled from another request), plus derived values such as "7 days ago". Pick a row from a list to drive the requests that follow.
- **Refresh and trends.** Refresh a page on a timer, keep the history of a number to see its trend and chart it, and get an alert when a warning or critical colour rule starts to match.
- **Action buttons.** Action buttons run write requests only when clicked, with a confirm on production-marked environments.
- **Share tools.** Save a lookup as an HTML page, or export tools as a file that lists the variables they need (never their secret values) and can carry sample answers.

See [docs/tools.md](docs/tools.md).

<p align="center"><img src="docs/images/tools.png" alt="A tool: a lookup page with an answer on it" width="760"></p>

### GraphQL
A GraphQL body type with Query and Variables boxes, `{{placeholders}}` and CSV columns, and failures reported when a 200 response carries `errors`. It imports from Postman, Bruno, Insomnia and cURL, and exports to the Python and Bash scripts. Subscriptions, GET queries and schema introspection are not supported. See [docs/graphql.md](docs/graphql.md).

## Local by design

- No account, no sync, no telemetry banners. Your data lives on your computer.
- Requests are sent from the Rust side, so browser CORS rules do not apply.
- Secret variables are kept in the macOS Keychain or Windows Credential Manager and masked on screen and in reports.
- Works offline; fonts are bundled.
- Environments can be coloured; Prod-style ones turn Send red, and an environment marked as production asks before a send, a send of rows, test suite, case, flow, or tool action you start by hand (switch this off in Settings, opened from the gear button in the top bar).

## Get it

Download the installers from the [latest release](https://github.com/chrisalimiller/rest-runner/releases/latest): a `.dmg` for macOS 15 or later (Apple Silicon and Intel) and a setup `.exe` or an `.msi` for Windows.

Builds are not signed with a paid certificate yet:

- **macOS:** right-click the app and choose **Open**. If macOS says it is damaged, run `xattr -cr "/Applications/REST Runner.app"` once.
- **Windows:** on the SmartScreen prompt, click **More info**, then **Run anyway**.

### Updating REST Runner

The beta does not update itself: install a newer beta build by hand. The rest of this section is about REST Runner.

In REST Runner 0.3.10, open Settings using the info button in the top bar. In **About & updates**, press **Check for updates**. **Download and install** installs the newer release and restarts the app with your saved data. Updates work in installed builds only, and versions before v0.3.0 need one manual install first. Details: [Updating](docs/getting-started.md#updating-rest-runner).

## Build from source

```sh
npm install
npm run tauri dev     # run with hot reload
npm test              # unit tests
npm run tauri build   # installer for the current OS
```

Needs Node 22+ and Rust (stable). On Windows also install the WebView2 runtime (already on Windows 11) and the Visual Studio C++ build tools; see the [Tauri prerequisites](https://tauri.app/start/prerequisites/). `npm run dev` runs the UI alone in a browser, which is handy for layout work, but requests there go through the browser, so CORS rules apply. Built with Tauri 2, React and TypeScript. Maintainers: [docs/releasing.md](docs/releasing.md).

### Project layout

```
src/                 React UI
  components/        Editors and panes
  lib/               Request building, templates, sending (no UI code)
src-tauri/           Rust shell, app config, icons, permissions
brand/               Logo and app icon sources (see BRAND.md)
docs/                User guide (start at docs/README.md)
.github/workflows/   Test and build pipeline
```

## License

[MIT](LICENSE) Â© 2026 Chris Miller
