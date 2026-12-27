# Where your data is stored

**This is the beta.** REST Runner Beta is a separate app with its own identifier, data folder and keychain service, so it cannot read or change what REST Runner keeps. To bring your work over, use **Export workspace…** in REST Runner and **Import…** here. Past runs do not come along.

Everything stays on your computer. REST Runner has no account, no server and no sync. The only network traffic is the requests you send.

## What is saved, and where

The app is a desktop window around a web view, and it keeps its data in that web view's storage for the app (identifier `com.chrisalimiller.restrunner.beta`).

**Local storage** (small items):

| Key | Contents |
| --- | --- |
| `rest-runner.tabs` | The open tabs: which request, suite, flow or tool each shows, the working copy of a request, which are pinned or preview, and the active tab (`{ v: 2, activeId, tabs, closed }`). `closed` holds the last 10 closed tabs that had unsaved changes. Responses and other closed tabs are not kept |
| `rest-runner.draft` | Old: the single request being edited before tabs existed. It is read once, only when `rest-runner.tabs` is missing, to become the first tab, and is never written again |
| `rest-runner.history` | Old: the last 50 sends. They are moved to the saved runs in IndexedDB at the first start, and the key is removed once all of them are there |
| `rest-runner.projects` | [Projects](collections.md#projects): their names and order. Each collection, suite, flow and tool carries the id of its project |
| `rest-runner.collections` | Collections, folders, requests and examples |
| `rest-runner.saved` | The old flat list of saved requests, read once to move them into collections, then left alone as a backup |
| `rest-runner.expanded`, `rest-runner.closed-projects` | Which collections and folders are expanded, and which projects are closed |
| `rest-runner.environments` | Environments and their variables. Values of variables marked secret are not kept here: they live in the operating system keychain (blank in this key), and older plain-text values are moved there on launch ([details](#secret-variables-and-the-system-keychain)) |
| `rest-runner.active-environment` | The environment selected for the whole app |
| `rest-runner.script-vars` | [Script variables](scripting.md#variable-scoping) set by request scripts |
| `rest-runner.batch-options` | How rows were sent last, for the next sheet |
| `rest-runner.request-details`, `rest-runner.case-request-details`, `rest-runner.split` | The selected request tab (Params, Auth, Headers, Body or Scripts), and the column split |
| `rest-runner.page` | Whether the Library or Runs was open |
| `rest-runner.runs-seen` | When Runs was last opened, for the number of failed runs beside it |
| `rest-runner.test-suites` | Test suites, including their saved CSV data |
| `rest-runner.tools` | [Tools](tools.md): their inputs, calls, blocks and settings |
| `rest-runner.section`, `rest-runner.test-open-suite`, `rest-runner.flow-open`, `rest-runner.tool-open`, `rest-runner.tools-mode` | Old: what was open in the version with four sections. Each becomes a tab at the first start, and the keys are removed |
| `rest-runner.tools-collapsed-sections`, `rest-runner.tools-active-tab` | Per tool, which [sections](tools.md#layout) you collapsed and which tab is active in Use mode. Kept apart from the tool, so they are not in an export |
| `rest-runner.flows` | [Flows](flows.md): their steps, wires, sticky notes and settings |
| `rest-runner.schedule-environments-saved` | Set once schedules saved by an older version have their environment written on them |
| `rest-runner.flow-schedules` | For each [Schedule](flows.md#schedules) step: the last time it came due, the last run, and the last skipped run with its reason |
| `rest-runner.certificates` | The certificate list: each entry's name, the hosts it applies to, whether it is on, and the details shown for its client certificate and CA. Never the certificate or key files (kept in the app's data folder) or a passphrase (kept in the system keychain); only these fields are written |
| `rest-runner.rainbow-brackets` | The **Rainbow brackets** switch in Settings (on unless you turn it off) |
| `rest-runner.density` | The **Display density** choice in Settings (Compact, Default, Comfortable or Larger; Default if never set) |
| `rest-runner.onboarded` | That the welcome screen was dismissed, so it is not shown again |
| `rest-runner.variables-panel` | Whether the Variables sidebar is open, and its filter |
| `rest-runner.certs-panel` | Whether the Certificates side panel is open |
| `rest-runner.curl-open`, `rest-runner.curl-shell` | Whether the curl command is shown under the request, and its shell (Bash or Windows cmd) |
| `rest-runner.script-export-language` | The language last picked in **Export script…** (Python or Bash) |
| `rest-runner.library-sidebar-collapsed`, `rest-runner.library-sidebar-width` | Whether the library sidebar is hidden, and its width |

**IndexedDB** (larger items):

| Database | Contents | Limit |
| --- | --- | --- |
| `rest-runner-runs` | Every saved run: single sends (the history), runs of rows, test runs, flow runs and tool lookups (none for a tool with Keep recent lookups off) | 30 days, and about 1 GB in total; response bodies cut at 1 MB, those of single sends at 32 KB |
| `rest-runner-sheets` | The [rows of requests](batch-runs.md), without known secrets and without the columns that are not saved. The rows of a deleted request are kept for 30 days, so that an Undo or a restored file finds them | None |
| `rest-runner-tool-metrics` | The numbers a [tool](tools.md#trends-and-alerts) keeps for fields with **Keep history**: one small record per value per lookup or refresh (tool, which value, time, number). A value is named by its block, field, list item or table row, and the tool's input values (as a hash), so each subscriber looked up has its own. No response bodies | Per value at most 1,000 readings; per tool at most 100 values (twice what its latest run wrote, if more), the ones written longest ago going first; in the whole store nothing older than 90 days; a table column keeps its first 50 rows |

**Saved runs.** A run is removed 30 days after it started. When all of them together take more than about 1 GB, the oldest go first. This happens at the start of the app and after each run, never while a run is going on. If the disk has no room for a new run, the oldest tenth of the saved runs is removed to make place, and only if the new run then fits. **Settings** > **General** > **Saved runs** shows how much they take and has **Clear saved runs**. A pinned run is kept until it is unpinned and does not count toward the 1 GB; unpinned, it has the 30 days it had before; the store can pin runs, but no page offers it yet.

**A run in progress** is saved as it goes on: what is done is written every 2 seconds, or sooner when 1 MB waits. If the app closes in the middle, the run is kept and its page says "The app closed during this run. The last results may be missing." Nothing is sent again at the next start. A single send is saved when its answer is in, and a send that the app cut off is not kept.

The database has four object stores: `runs` (one short summary per run), `pieces` (the run itself, as pieces of about 1 MB), `listings` (what the lists show) and `meta` (a number that goes up when a secret is added or changed, so the app knows which runs were masked with an older list). The results of a suite that a flow ran are stored once, in the flow run. The old databases `rest-runner` and `rest-runner-tests` exist only if you ran an earlier development build under this app's identity. They are neither read, masked nor removed; delete them in the web view's developer tools, or with the web view data folder.

Only one copy of the app runs at a time, so a run has one writer. Starting the app again brings the open window to the front.

Tool numbers past their limits are removed too. That happens each time new ones are written, in the same transaction as the write and across every tool, not only the one writing. The database of the tool numbers is separate from the others, so adding it changed no other database's version. Its one object store (`points`, key `[toolId, metricKey, at]`) has an index on `at` for the 90-day clean-up; the database is still at version 1 because it has not been released, so a development profile that opened an earlier build of it needs the database deleted once. Tool numbers are not part of any export. Deleting a tool removes its numbers when the Undo toast goes away, and the numbers of a tool that no longer exists are removed when the app opens and after every write.

Because environments, collections and suites can hold tokens and passwords you typed in, treat the app's data folder and any export file as sensitive. Tokens you type straight into a request (a header, or the Bearer, Basic or API key fields) are stored as plain text. Values of environment variables marked [secret](requests.md#secret-values) are the exception: they are kept in the system keychain, not in local storage. See the next section.

**Upgrading to one environment.** Earlier versions kept a separate environment selection in Requests, Testing and Flows (`rest-runner.test-environment` and `rest-runner.flow-environment`). The app now starts from the Requests selection. On the first start, each Schedule step that followed the Flows switch gets the environment the switch showed saved on it (**No environment** for None), so scheduled runs keep going where they went. Then both old keys are removed. If local storage is too full to save the flows, the old Flows key stays and the app tries again with the next save that succeeds and at the next start.

Tool history readings from before this version count toward the environment the tool used when it was upgraded.

## Secret variables and the system keychain

**What is in the keychain.** Values of environment variables marked secret (the lock button) are stored in the macOS Keychain or Windows Credential Manager, under the service name `rest-runner-beta`. Each environment's secret values are saved as one JSON text, cut into chunks of at most 1200 bytes. The items are:

- `secrets:env:<environment id>:<n>`, one per chunk;
- `secrets:env:<environment id>`, a small header item holding the number of chunks;
- `secrets:index`, the list of environments that have secrets.

**What stays in local storage.** `rest-runner.environments` keeps the variable's name and its `secret` flag, with an empty value. Nothing else about the secret is kept there.

**One-time migration.** If an earlier version stored secret values as plain text, the app moves them on launch, once the keychain has answered. A value is written to the keychain and checked first; only values confirmed there are blanked in local storage, so nothing is deleted before the keychain write is confirmed. If the keychain already holds a value for a variable, the keychain value wins. If anything blocks the move, the plain values stay where they are, a notice says "Some secret values couldn't be moved to your system keychain. They'll be tried again next launch.", and the move is retried on every launch until it works. After a successful move a notice says how many values were moved (shown once per install), and the app masks copies of those values still sitting in old history, open tabs, script variables and saved runs.

**When the keychain is unavailable or denied.** If the keychain is locked, does not answer within 3 seconds, or access is denied, secret values cannot be loaded or saved. You can still type them, but they exist only in memory for that session; they are never written to local storage as plain text. A banner (under the top bar, and above the Variables list) explains it and, for the first two cases, offers **Retry**:

- "The system keychain isn't available, so secret values can't be loaded or saved. Anything you enter stays in memory for this session."
- "Access to the system keychain was denied. Allow it in your system settings, then retry."
- If a save fails after retries: "Some secret values haven't been saved to the keychain yet. We'll keep trying." (no Retry button; the save is attempted again on later edits and on Retry).

The banner appears only when some variable is marked secret, and can be dismissed for the session. On macOS you may be asked to allow Keychain access on first launch; choose Allow (or Always Allow) so the app can read its own items.

**Running in a browser (development).** Outside the desktop app, for example `npm run dev` in a browser, there is no keychain. Nothing is migrated or blanked there: plain secret values already in local storage stay as they are. Secret values are kept in the tab's `sessionStorage` (key `rest-runner.dev-secrets`), which is cleared when the tab closes, and the banner says "Dev mode: secret values are kept for this browser tab only."

**Exporting and importing.** **Export workspace...** leaves secret values out by default: each secret variable stays in the file with an empty value. If you choose to include them, they are written to the file in plain text, so protect that file. On **Import**, a secret variable that arrives blank keeps the value you already have on this computer; a secret that arrives with a value replaces yours and is saved to the keychain.

**Size limit.** Windows Credential Manager limits one item to 2560 bytes. The app splits an environment's secrets into chunks to stay under that, so many secrets are fine. Extremely large single values may still be refused by the keychain, in which case the save fails with a message that the value is too large for the keychain.

**Going back to an older version.** Versions before this change read secrets from local storage only. After the migration they find an empty value for each secret variable, so you would need to type them again. Export your workspace with secrets included first if you may downgrade.

**Redaction at write time.** Known secret values are masked in the copies of data the app stores, so they do not leak into other local storage:

- **History and saved runs** (of rows, tests and flows): every stored string, such as the resolved URL, response, errors and script output, has known secret values replaced with the mask. History keeps the request as you typed it (with its `{{placeholders}}`) unchanged. Open and closed tabs hold only requests as typed, so they pass through unchanged.
- **Saved example responses** in collections (headers and body) are masked the same way when saved and in workspace exports (unless you include secrets); request definitions are never changed.
- **Changed secrets.** A value that was a secret when a run started, or at any time since the app was opened, stays masked in that run, also when you change or remove it, or its environment, while the run goes on. When a secret is added or changed, saved runs are masked again with the new list once the secrets have been left alone for 10 seconds, one piece at a time. If the app closes before that, the next start does it with the values it finds then.
- **Credentials as they were sent.** A token, a password, a Basic header or an API key in the URL is masked in the results of the run that sent it, also when it was typed into the request. When a later result shows that a text is a credential, the earlier results of that run are masked again before the later one is saved. This covers up to 50 different credentials in one run; with more, for example a token for each row, each is masked in its own row. The request in the run is kept as typed. One shorter than 8 characters is left as it is, because it is often an ordinary word or number too, and so is an `Idempotency-Key`.
- **Values that are left out.** A CSV value or a tool input that holds a secret is not saved in a run; only its name is. A report shows the mask there, but the mask is never sent: a row is sent again only with its live value.
- **Placeholders.** A `{{placeholder}}` in the saved request, suite or flow is never masked, also when a secret has the same text as its name.
- **Encoded values in runs.** A secret is also found with percent codes in upper or lower case, form-encoded (`+` for a space), and as the Base64 of its UTF-8 text.
- Ids, times and fixed words such as `GET` are never masked, because the app finds things by them.
- Secret values shorter than 4 characters are not masked, because they would hide ordinary text.
- **Script variables** (`rest-runner.script-vars`): a variable is not saved at all if its name looks like a credential (it contains `token`, `secret`, `password`, `passwd`, `apikey`, `api-key`, `api_key`, `auth` (but not words like "author"), `bearer`, `cookie` or `session`, in any letter case), or if its value contains a known secret. It is set again the next time the script runs.
- **Minimum length:** secret values shorter than 4 characters are not masked, because they would mangle ordinary text.
- **Limits of detection:** only values the app holds as secret variables can be recognised. A value the app never stored as a secret (for example a token a server returned that you did not save as a secret variable), or one that a server or script transformed in another way, cannot be detected and is stored as it appeared. In runs that means hashed, split, encoded twice, hexadecimal, written with `\u` codes for ordinary letters, or in the Base64 of a longer text; only the name and password of a Basic header are found inside one. History, script variables and examples do not look for Base64, form encoding or lowercase percent codes.
- **Not protected:** a secret typed literally into a header or auth field is not a secret variable, so it is stored as plain text with the request. Such fields show a **Plain text** badge; replace the value with a `{{placeholder}}` that points to a secret variable.

## Limits

- Local storage is limited in size (typically a few MB). If collections, projects, open tabs, script variables, environments or a send cannot be saved, a notice names them and offers **Retry**. If it is full, open tabs and collections take priority over closed drafts, which can still be reopened until you close the app; the notice then names **Closed tabs with unsaved changes**. A suite's CSV data over 2 MB is used for the run but not saved with the suite; and the app shows a notice when suites cannot be saved.
- Reports you export (HTML and CSV) are plain files you can save anywhere. They are not tracked by the app.

## Backing up and moving to another computer

- **GraphQL:** a file that holds a GraphQL request is written with a newer file version (workspace 5, flows 2, tools 4) so older apps refuse it instead of dropping the query. Files without GraphQL are unchanged. See [GraphQL](graphql.md#files-and-older-versions).
- **Everything at once:** **Export workspace…** in the ⋯ menu of the library sidebar writes projects, collections, environments, test suites (with their CSV data), flows and tools to one file, and **Import** reads it on the other computer. See [Export and import](collections.md#export-and-import). A file with projects is version 8, which older apps refuse.
- **Suites, flows and tools** also export on their own, from the menu of their row or the ⋯ menu of the sidebar, with the saved requests they use. See [Testing](testing.md#exporting-suites) and [Tools](tools.md#export-and-import).
- **Run history** (runs of rows, test runs) and the numbers kept by tools are not part of those exports. Export the HTML or CSV report of a run if you want to keep it.

## Clearing data

From inside the app:

- **History:** Quick open → **Clear history** at the bottom. It removes every send of the last 30 days, and **Undo** in the toast brings them back.
- **Script variables:** **Clear** or **Clear all** in the Variables sidebar (**{x}** in the status bar, with a request open).
- **Projects, collections, folders, requests, examples:** delete them from the library sidebar. A project must be empty first.
- **Environments:** delete them in the environment editor.
- **Suites, flows and tools:** **Delete** in the menu of the row, or in the ⋯ menu of the open item. Deleting a suite keeps its saved test runs.
- **Test cases, flows and flow steps:** in the ⋯ menu of the case or flow (a step has **Delete step** in its settings).
- **Tools:** **Delete tool** in the tool's ⋯ menu (its recent lookups and kept numbers go when the Undo toast goes away, unless a tool with that id is back by then). **Clear history** removes only the lookups. Untick **Keep history** on a field to stop storing it; what it stored goes once it is older than 90 days, at the next write of any tool.
- **All saved runs and lookups:** **Settings** > **General** > **Clear saved runs**. Pinned runs stay.
- **Runs of rows, test runs and flow runs:** open one and use **Delete** (in the ⋯ menu for test and flow runs).

Deleting any of these does not ask first. A toast at the bottom left offers **Undo** for 8 seconds. A saved run is only removed from storage when the toast goes away. In a flow, **Ctrl/Cmd + Z** also undoes edits to the canvas (see [Flows](flows.md#undo)).

To wipe everything, quit the app and delete its web view data folder. These are the usual locations. If a folder is not there, search for `com.chrisalimiller.restrunner.beta`.

- **macOS:** `~/Library/WebKit/com.chrisalimiller.restrunner.beta` and `~/Library/Caches/com.chrisalimiller.restrunner.beta`
- **Windows:** `%LOCALAPPDATA%\com.chrisalimiller.restrunner.beta`

Export anything you want to keep first. Deleting the folder cannot be undone, and uninstalling the app may not remove it.

## If the app shows "Something went wrong"

Stored data that cannot be read, for example a value edited by hand, is ignored rather than breaking the app. If REST Runner still hits an error it cannot recover from, it shows **Something went wrong** with the error message instead of a blank window:

- **Reload** starts the app again.
- **Reset view state and reload** first forgets what the screen remembers: the old single draft, which collections and folders are expanded, the selected request tab and column split, which page was open, the selected environment, and the width of the sidebar and whether it is hidden. Collections, environments, test suites, flows, open tabs, history and saved runs are kept.
