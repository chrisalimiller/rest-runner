# Requests

Requests mode is where you build a request and read the response. The request is on the left, the response on the right.

## The URL bar

- Pick the **method**: GET, POST, PUT, PATCH, DELETE, HEAD or OPTIONS.
- Type the **URL**. If it has no scheme (`http://`, `https://`), `http://` is added when it is sent.
- Hover the URL box to see the **resolved URL**: exactly what Send will use, with environment values, script variables and your enabled query params filled in. The summary appears under the box after a short pause and shows the scheme Send will use (`http://` is added when you leave it off). Placeholders with no value are shown in red with a wavy underline, in the summary and in the box, and an amber dot with a count inside the URL box says how many are unfilled (hover for the names). Click the dot to open the [Variables sidebar](#the-variables-sidebar). Send then shows a small ⚠ and reads "Sends with {{token}} as written", but it still sends without asking.
- Press **Enter** in the URL box to send.
- **Paste a `curl` command** into the URL box to fill the request (or open a new tab when this one has work in it). See [Paste a cURL command](curl-import.md).
- **Copy final URL** in the ⋯ menu copies the resolved URL. The URL shows `{{placeholders}}` in colour while you type (red with a wavy underline when there is no value), and the same highlighting is used in the Params, Headers and form value fields. A long URL scrolls sideways on one line when the box is idle (hover it to see the whole final URL), and wraps and grows to show every line while you edit it. Choosing POST, PUT or PATCH on a request with no body yet sets the body type to Raw JSON. An imported cURL command is named from its method and path, such as `POST /post`.
- Open the ⋯ menu next to Send to **Show cURL**, or to **Copy as cURL (Bash)** or **Copy as cURL (Windows cmd)** in one click. The command uses the current environment and script variables to fill in the URL, auth and body. It includes a note if the request has a pre-request script, since the script runs when you press Send. Pick **Bash / zsh** (macOS, Linux, Git Bash) or **Windows cmd** in the panel, then **Copy** it into a terminal. Placeholders with no value are listed under the command. If preparation fails, the panel and menu show the same reason Send would give for those values, and copying is disabled. Choose **Hide cURL** to close it. The app remembers whether the panel is open.
  - A pre-request script runs only when you press Send, so anything it changes is not in the command.
  - cmd can't pass line breaks inside an argument, so a multi-line JSON body is put on one line there (it means the same thing). Other line breaks and literal `%` or `!` cannot be represented safely in cmd: the command is unavailable and the panel explains why. Choose Bash to preserve those values.

GET and HEAD requests never send a body, even if you filled one in. The summary line reads "No body for GET" and the details fill the space where the body would be.

## The request column

Requests mode has up to three parts side by side: the **collections sidebar** on the left (see below), the **request** in the middle and the **response** on the right (below 1000 px of room they stack and share the height). The request and response are flat panes divided by a single 1px line, which you drag to resize (double-click resets, arrow keys move it when it has focus).

The two panes line up on purpose. Each opens with a 60px band, the URL row on the left and the response status on the right, and then a 36px tab row, so the rules under them run straight across the window.

The request column has three parts: the URL row (method, URL, **Send** and the ⋯ menu), one row of tabs, and the open tab, which fills the rest of the height. Save as example, Run with CSV and cURL are in the ⋯ menu next to Send.

- **URL row.** It stays on one line when idle; while you edit a long URL the box wraps and grows downward. The URL box shrinks first and Send grows to show the full label, such as **Send to Staging**. Hover the URL box to see the final URL with environment values and query params filled in. An amber dot with a count inside the box means placeholders have no value; click it to open Variables. The ⋯ menu holds **Save**, **Save as example** (and **Set sample response** when an example has a live response), **Run with CSV…**, **Copy final URL**, **Show cURL** / **Hide cURL** and the two **Copy as cURL** items.
- **Tabs.** Params, Auth, Headers, Body and Scripts. Each tab shows what it holds: a count of enabled rows, a dot when auth (with something filled in) or a script is set, and the body type. The certificate chip is at the right end. Tab names never shrink or get cut off: when the pane is narrow, the controls at the right end give way first (the JSON status keeps only its dot, the response's content type is hidden). Arrow keys, Home and End move between tabs, in the request and in the response. The selected tab is remembered. GET and HEAD send no body, so they have no Body tab.
- **Body tab.** The body type, JSON validity, **Format** and **Copy body** sit at the right end of the tab row while the Body tab is open.
- **Unsaved changes bar.** While a request has unsaved changes, a bar at the bottom of the column offers **Save** (the same as the shortcut) and **Discard**, which puts back the saved version. Choose **Undo** in the notice to restore the edits, even after switching tabs. A request that has never been saved shows **Not saved** and Save only.

### Params, Headers and form fields

These are tables of key/value rows.

- Each row has a checkbox. Unticked rows are kept but not sent, so you can switch things on and off.
- A new empty row appears at the bottom as you type. Rows with an empty key are ignored.
- Keys and values can contain `{{placeholders}}`.
- Params are added to the URL as a query string, URL-encoded. If the URL already has a `?query`, the params are appended to it, and any `#fragment` stays at the end.

### Auth

Pick a type from the drop-down:

| Type | What is sent |
| --- | --- |
| **No auth** | Nothing. |
| **Bearer token** | `Authorization: Bearer <token>` |
| **Basic auth** | `Authorization: Basic <base64 of username:password>` |
| **API key** | A header (default name `X-API-Key`) or a query parameter, whichever you choose, with the key name and value you enter. |

If you already added an `Authorization` header yourself, the Auth setting does not replace it. The same goes for an API-key header with the same name. All auth fields accept `{{placeholders}}`, for example a bearer token of `{{token}}`.

### Body

Pick the body type from the drop-down in the section header:

- **None**
- **Raw JSON**: a JSON editor with GitHub-style colors, `{{placeholders}}` highlighted, and errors underlined with the line and column. A "Valid" / "Invalid JSON" indicator is shown. Pasting that leaves valid JSON re-indents the whole body (Ctrl/Cmd + Z undoes it). The **Format** button, or Shift + Alt + F, formats at any time and keeps placeholders exactly as written, even bare ones like `"id": {{id}}`. The header `Content-Type: application/json` is added if you did not set a Content-Type.
- **Raw text**: sent as is, with `Content-Type: text/plain` unless you set one.
- **Form (urlencoded)**: a key/value table, sent as `application/x-www-form-urlencoded`.
- **GraphQL**: a Query box and a Variables box (JSON), sent as the `{"query", "variables", "operationName"}` JSON that GraphQL servers read. **Format** and `Shift + Alt + F` work in both boxes, and a response with `errors` fails the call unless you turn that off. See [GraphQL](graphql.md).

How a placeholder is filled in a JSON body:

- **Inside quotes** (`"name": "{{name}}"`) the value is escaped, so quotes, backslashes and line breaks in the value keep the JSON valid.
- **Outside quotes** (`"age": {{age}}`) the value is inserted exactly as is, so numbers, `true`/`false` and `null` work.

### Scripts

The Scripts section holds a **Pre-request** and a **Post-response** script. The section's results (the `rr.test` checks, console output and errors of the last send) appear under the response in a **Scripts** tab, with a badge that is green when every check passed and red otherwise. A bullet (•) on a tab means that script has content. Snippets next to the editor insert common code, and typing `rr.` offers autocomplete. Under the editor, a line says how many script variables earlier sends have set and links to the Variables sidebar, where you can see and clear them. See the [scripting reference](scripting.md) for the full API and when scripts run.

## Placeholders and variables

`{{name}}` (spaces inside the braces are ignored, so `{{ name }}` works) can be used in the URL, param, header and form keys and values, the body, and every auth field. A placeholder with no value is **left as written**. The unfilled dot and the batch placeholder check flag names before sending. When the request gets a response, the amber **Sent with 1 unfilled placeholder** tag counts the names left in the request after filling placeholders, including any introduced by a variable's value. Hover over the tag for the names. Earlier sends show the tag when history recorded the names.

If the query or form body contains invalid Unicode, or GraphQL variables cannot be parsed as a JSON object, preparation fails before sending. A batch reports the reason for that row and continues with the other rows unless **Stop on first failure** is on.

A value for a placeholder can come from three places. Later ones win:

1. The selected **environment**
2. The **CSV row** (batch runs and Testing suites with data)
3. **Script variables**, set by `rr.vars.set()`

For example, if the environment defines `baseUrl`, the CSV has a `baseUrl` column, and a script sets `baseUrl`, the script's value is used. (There is one exception for leftover variables from earlier sends in a batch run. See [Variable scoping](scripting.md#variable-scoping).)

## Variable cards

Rest the pointer on a `{{placeholder}}` for a moment (or press **Ctrl/Cmd + I** with the caret inside one) to see a small card with its current value and where it comes from: **Env · Dev**, **Script** or **Unset**. It works in the URL box, Params and Headers values, form-body values, Auth fields and the raw/JSON body. If a script variable hides an environment value of the same name, the card shows the hidden value struck through.

Edit the value right in the card: Enter or clicking away saves it to whichever place supplies it now (the script variable, or the environment variable), with an **Undo** notice. Esc cancels. For an unset variable the card offers **Add to Dev** (with a Secret switch and an environment picker when you have several). **Show in Variables** opens the sidebar; **Clear script value** forgets a script variable. [Secret](#secret-values) values stay masked until you press **Show**. Testing and Flows do not show these cards, but they have the Variables sidebar.

## The Variables sidebar

Click **{x}** at the right end of the status bar to open a sidebar. The button sits next to Certificates in Requests, Testing and Flows, and the panel stays open when you switch section. It sits beside the content, or over its right edge in windows under 1100 px wide and in Flows, the same way the Certificates panel does. The ✕ button, Escape (unless a field, menu or dialog has it) and the **{x}** button all close it, and it stays open or closed the next time you start the app.

**This request / All** switches between the variables the open request uses and every variable. **Missing** placeholders of the open request are listed in both views. The **N script variables** link under the script editor opens the sidebar on **All**, where the script variables are listed. Hover a long value to see all of it. **Filter by name** narrows the list. Groups are listed with the winner first, as a send resolves them:

- **Missing**: placeholders the request uses that have no value. **Add to Dev** takes a value (and a Secret switch) and adds the variable to the active environment, creating *Environment 1* if you have none.
- **Script variables**: set by scripts. **Clear** forgets one, **Clear all** forgets them all. A script variable beats the environment value of the same name, which shows struck through as *by Script*.
- **Env · name (active)**: the active environment. If it repeats a name, the last enabled row is the one used and the earlier ones are struck through.
- **Other environments**: folded by default. **Switch to** makes one active.

In **Testing** and **Flows** the sidebar shows the same selected environment. **This suite** / **This flow** lists the variables the open suite or flow uses (its requests, assertions, Set variable values and If conditions). There are no Script variables there, because those belong to Requests. Edits are saved to the same environments, so Requests sees them. **Edit environments…** switches to Requests and opens the editor.

Click a value to edit it; Enter or clicking away saves it (with an **Undo** notice), Escape cancels. [Secret](#secret-values) values stay masked until you press **Show**. **Edit environments…** opens the full environment editor.

## Environments

An environment is a named set of variables, such as Dev and Prod, each with its own `baseUrl` and `token`.

- Click the **pencil** next to the environment switch in the top bar to open the environment editor (see [The Environments dialog](#the-environments-dialog)).
- Pick the active environment on the switch. There is one selection for the whole app: switching in Requests, Testing, Flows or the command palette switches all of them, and tools that follow the app. A send or batch run keeps the environment it started with. The response status band and the batch progress summary show that environment during and after the run, including **No environment**. A dotted underline marks a run whose environment differs from the current app selection. Deleting the selected environment selects **None**. The switch is a drop-down at every width: it shows the active environment with its colour, opens a list with a search box (**None**, a **Recent** group, then **All**), and keeps working with many environments. Up and Down move through the list, Home and End jump to the first and last option, Enter picks, Esc closes.
- A request that uses `{{baseUrl}}` and `{{token}}` now works against whichever environment is selected.
- Each environment has a **colour** (none, green, blue, amber or red), picked with the swatches at the top of the editor. It shows as a dot on the switch. Environments named Prod, Production or PRD start red, whether you create, import or rename one (a rename only sets red while the colour is still none). An environment with a colour also marks the buttons that act on it: **Send**, **Run suite** and **Run** (in Flows) take that colour as their fill and say where they will go, for example **Send to Prod**. The colour and the label are one guard. The other is the **Production environment** checkbox in the editor (off by default, never set from the name): while it is ticked, and **Confirm production requests** is on in Settings under General (also the default), **Send** and **Run N requests** (single sends and CSV batch runs, including re-running failures) ask before going ahead. Changing the environment while Requests is asking closes the question and sends nothing. Test suites ([Testing](testing.md#running-on-production)) and flows you start yourself ([Flows](flows.md#running-on-production)) ask too, and so do [Action buttons](tools.md#action-buttons-and-the-production-confirm) in Tools. Scheduled runs never ask. The flag is kept in exports and imports. When an environment is red or named like production but the checkbox is off, the editor says so next to the checkbox and suggests turning it on.
- Only enabled variables with a non-empty name are used.
- Environments are edited in Requests mode. Testing and Flows pick up the edits when you switch over.
- Environment values are stored on this computer only, in the app's local storage, except [secret values](#secret-values), which are kept in the system keychain. Workspace exports leave [secret values](#secret-values) out unless you ask for them.

### The Environments dialog

The dialog has a pinned title bar, a scrolling body and a pinned footer (**Changes save automatically**, with a **Done** button). Every change is saved as you make it.

- **Left column:** a search box, the list of environments (colour dot, name, a **PROD** badge when flagged), **+ New environment** at the bottom, and **Import…** in the title bar (it opens the [Import dialog](collections.md#the-import-dialog)).
- **Details:** the name, **Duplicate** and **Delete** (Delete has an Undo notice), the colour swatches (the chosen one is outlined) and the **Production environment** checkbox.
- **Variables:** a table with **Variable**, **Value**, **Secret** and **Show** columns, and a last column with the **×** that removes a row. The header row stays in view and only the rows scroll. The eye on a secret value shows or hides that value in that environment. Removing a variable shows a notice with **Undo**, which puts it back with its value (a secret value too) at its old position.
- **Size.** The dialog grows with the window (up to 88% of its height), so many variable rows show. The table keeps room for at least a few rows, even when the duplicate-name banner is showing.
- **Duplicate names.** A variable name should be used once per environment (names are case-sensitive; disabled rows are ignored). A repeated name gets a red outline, the message "Same name as row N" with **Rename** and **Remove this row**, a red banner above the table with **Go to row**, and a red "duplicate name" count in the title bar and footer. It is a warning only: **Done** is never blocked, and when a request is sent only the last row with that name is used.
- **Compare.** Switch **This environment** to **Compare** above the table to see every variable (rows) against every environment (columns). Click a column header to select that environment. Cells are editable; secret cells are masked with their own eye. A variable an environment does not have shows as a dashed amber **Missing** cell with **+ Add**, which creates it there with an empty value (secret too, if it is secret elsewhere). The title bar and footer count the missing values. The matrix scrolls sideways inside its own box. When the dialog is narrower than about 640 px, Compare is hidden and only **This environment** is offered.
- **Keyboard.** The view switch is a radio group (arrow keys move and choose), the colour swatches are a radio group too (arrow keys move and choose, Home and End jump to the first and last), and Esc closes the dialog.

### Secret values

Each variable row has a **lock** button. A locked (secret) value shows as a fixed row of dots (the same length for every value, so the dots do not give away how long it is) with an **eye** button to reveal that one value while you edit. The reveal is per variable and per environment, starts hidden every time the dialog opens, and is never saved or exported. Secret values are:

- hidden as `••••••` in the cURL panel (the **Copy** button still copies the real command), the **Sent request** view, batch call details, and the test and flow reports;
- always masked in the HTML and CSV report exports;
- stored in the system keychain (macOS Keychain or Windows Credential Manager), not in local storage: see [Secret variables and the system keychain](data-and-storage.md#secret-variables-and-the-system-keychain);
- left out of **Export workspace** unless you choose **Include them** in the export dialog. Leaving them out is the default: the file keeps each secret variable with an empty value, so a teammate who imports it sees which values to fill in, and importing such a file never blanks a secret you already have.

**Response bodies are not masked.** Masking applies to the places listed above. If a server echoes a secret back (for example an `authorization` field in the body), the response body shows it as received. This is a known limit; treat a response that echoes a credential as sensitive.

Masking matches the value wherever it appears, including inside JSON, URL-encoded text and the HTML report. It cannot hide a secret that was transformed first, for example inside a Basic auth header (which is base64). A credential typed directly into a header or auth field (not through a secret variable) is stored as plain text and shows a **Plain text** badge.

## Sending

- **Send** (or Ctrl/Cmd + Enter, or Enter in the URL box). While sending you see a live elapsed time, and the button becomes **Cancel**. In a window too small to show the request beside the response, the sending screen has its own **Cancel**.
- Requests are sent from the Rust side of the app, so browser CORS rules do not apply. Allowed URLs are `http://` and `https://` on any host and port.
- If the request has a pre-request script, it runs first. If that script throws, nothing is sent. See [Scripting](scripting.md#when-scripts-run).

## The collections sidebar

The left column of Requests holds your collections, folders and requests (with their examples), and the history of sends.

- **Collections** is the same tree that used to open from the request switcher: click a request to preview it, double-click (or **Open in new tab**) to keep it, right-click or the row's ⋯ button for the row menu. The row menu of a saved request also has **Make a tool from this request**, which switches to Tools with a new tool built from it (see [Tools](tools.md#make-a-tool-from-a-request)). **Filter requests** narrows the tree by request name or URL and opens every branch that matches. **+ New request** and **From cURL…** are at the bottom; **New collection**, **Import…** and **Export workspace…** are in the ⋯ menu at the top.
- **History** lists your latest sends of any request (name, status, how long ago) and **Filter history** narrows them. Click one to load it with its response as a sample, the same as Quick open.
- **Show or hide it** with the sidebar button at the left of the top bar or `Mod + B`. The choice is remembered. It belongs to Requests; Testing, Flows and Tools keep their own lists.
- **The path above the URL bar** shows where the open request is saved. Clicking a collection or folder in it opens the sidebar (if it is hidden) at that spot and briefly highlights the row; double-click the name or press `F2` to rename.
- **Narrow windows** (under 1100 px wide): the sidebar floats over the panes with a dimmed backdrop instead of pushing them, and closes when you open a request (single click, double-click or **Open in new tab**), press Escape or click the backdrop. Collection and folder rows tell screen readers whether they are expanded.

## The response viewer

The top of the response column is a status band built like the URL bar: a pill with the status code and text (tinted by the status), then time, size, the certificate if one was used and the time the request was sent. If a post-response check failed, a red **1 check failed** chip appears beside them (click it to open the Scripts tab); the status pill itself always shows the HTTP status. When a send finishes, the result (for example "200 OK, 22 ms" or the error) is also announced to screen readers. At its right end, **Latest ▾** (or for example **11m ago ▾**) opens a list of the earlier sends and batch runs of this request (see [History and earlier sends](#history-and-earlier-sends)). Looking at an earlier send rings the band in amber and tags it, for example "Sent 4m ago · 142 ms", so it is clear you are not looking at the latest response.

Under the band is one row of tabs. Content type, **Pretty / Raw** and **Copy** sit at its right end while the Body tab is open:

- **Body**: JSON is highlighted, with [rainbow brackets](#rainbow-brackets). **Raw** shows the body as received and **Pretty** re-indents JSON. In Raw, JSON bodies also get a **Beautify** button that indents the text while keeping it plain and selectable (click again to see it as received). **Copy** copies what is showing: the indented text in Pretty (and in a Beautified Raw view), the body as received in plain Raw.
- **Headers**: all response headers, with a count.
- **Sent request**: the exact request that was sent, after placeholders, auth and default headers were applied.
- **Scripts** (only when the request has scripts): see below. A badge next to the label shows how many `rr.test` checks passed, for example `Tests 2/3`, and the tab turns red if something failed.

If no response comes back (server unreachable, DNS error, cancelled) you get an error box with the reason instead of a body. If the pre-request script failed, the box says the request was not sent and links to the script output.

On the **Scripts** tab each script shows how long it took, its error if it threw, each `rr.test` with a pass or fail mark and message, its console output, and the **script variables afterwards**.

## Rainbow brackets

Matching brackets `( )`, `[ ]` and `{ }` are coloured by how deeply they are nested (four colours, then the first again), so you can see which one closes which. A bracket with no partner, or the wrong kind of partner, is red with a wavy underline. Brackets inside strings and comments are left alone, and so are the braces of `{{placeholders}}`.

It applies to the request body editor, both script editors, the response body (Pretty and Raw), the sent-request view, the Tools raw response, the cURL panel, exported Python and Bash scripts, and the request preview in batch runs. The URL box, console output and error messages are not coloured.

Turn it off or on in **Settings > General > Rainbow brackets** (the info button in the top bar). It is on by default, takes effect at once and is remembered. Bodies over 200,000 characters are shown without it, to keep typing and scrolling smooth.

## History and earlier sends

Every send is kept in history for 30 days, together with the [saved runs](data-and-storage.md). The **History** lists show the newest 50; the picker below goes further back. Each entry holds the request as sent, the status, time, the response (text only, the first 32 KB of the body), or the error, and what its scripts did. A label such as **body cut to 32 KB** or **binary data not kept** says what was left out.

- Open **Quick open** and look in the **History** group to load one, or use the sidebar's **History** list or the picker below. Loading puts the request back in the editor and shows its response as a sample, labeled for example "Sent 4m ago · 142 ms". An idle tab of that request loads it in place if it still matches the saved or last loaded version; if that changes what the tab showed, the toast offers **Undo**. A tab with edits beyond the saved or last loaded version, or a send or batch in flight, is left alone, and the earlier send opens in **a tab of its own** (a snapshot). A send still running finishes in the tab it started in. Editing a snapshot makes it an unsaved request of its own, so saving it never overwrites the original; pin a snapshot to keep it after you quit. After a restart, a tab shows its last send again, labeled "Last sent …", only if the request still matches what was sent.
- At the right end of the response status band, the **earlier sends** picker (it reads **Latest ▾**, or the age of the send on screen, or "4 earlier" before you have sent anything this session) lists the sends and batch runs of the open request of the last 30 days, newest first. A row reads for example `201 · 142 ms · 4m ago` (the time is "now" under a second, then "12s ago" or "4m ago" within the hour, then the time, "Yesterday", or the date), with `· Dev` added when that send used a different environment from the one selected now. Hover a row for the full time, the environment and what changed since the previous send of the request (for example "body changed"). Click a send to see it again, or a batch row to open that run in the [run explorer](batch-runs.md#the-run-explorer). Arrow keys, Enter and Escape work like in the method list.
- Entries saved by older versions of the app kept only a status. They load with a note that the body and headers were not kept. The last 50 sends of an older version are moved over at the first start, and their 30 days begin then.
- **Clear history** is at the bottom of Quick open while history is listed, and as the command `>Clear history`. A toast offers **Undo**.

Your open tabs, with their edits, are saved as you work and restored at launch.

## Working with tabs

Open requests are tabs in a bar directly under the top bar. With a single unpinned tab the bar is hidden and the screen looks as it always did; it appears when you have two or more tabs, or any pinned tab.

- **Preview and permanent tabs.** A single click on a request in the collections list, a pick in Quick open, a history row or an earlier-send pill opens a **preview** tab, shown in italic. The next single-click open replaces it, so browsing does not pile up tabs. Typing in the request, sending it, pinning it or opening its batch view makes it permanent. To open a permanent tab right away, double-click in the list, press `Mod + Enter` in Quick open, or choose **Open in new tab** in the list's ⋯ menu. If a request is already open in a tab, opening it again just switches to that tab (and keeps your edits).
- **Groups.** Tabs are grouped by the folder that directly holds the saved request, or the collection for a request at its top level. Each group has a small coloured label, shown in full (hover for the text); two folders with the same name show their collection too ("Trouble Ticket · NaaP E-Bonding"), and when the bar is crowded the folder part is shortened first so the collection stays readable. Requests that are not saved are in a final **Unsaved** group. Saving an unsaved tab moves it into its group. Renaming a saved request renames its tab. Deleting it keeps the tab open as an unsaved request and says so in a message.
- **Pinning.** Right-click a tab and choose **Pin**. Pinned tabs sit at the far left as small tabs showing up to three letters of the name in the method's colour (hover for the full name). Two pins that would show the same letters get different ones (for example STA and S50). They are not closed by **Close others** or **Close saved tabs**, and `Mod + W` on one asks you to unpin it first.
- **Unsaved changes and sending.** An amber dot replaces the × on a tab with unsaved changes (hover or focus the tab to see ×). A spinner replaces the method while a send or a batch is running. Each tab keeps its own response, and you can send in several tabs at once; **Cancel** only stops the send in the tab you are looking at.
- **Runs go on.** A send or a CSV run does not end when you switch tabs, open another section or close its tab; to end it, press **Cancel** or **Stop**. When you close a tab whose CSV run goes on, a message offers **Show**. You can also click **Requests running** in the status bar, or open the request again: it shows the run live. A send whose tab was closed is in the history. **Close others** and **Close saved tabs** leave tabs with something running open.
- **Closing and undo.** × (or middle-click, or `Mod + W`, or `Delete` on a focused tab) closes a tab without asking. If it had unsaved changes, a message offers **Undo** for 8 seconds. **Close others** keeps tabs with unsaved changes open, says how many it kept, and offers **Close anyway**; **Undo** after either **Close others** or **Close saved tabs** puts back every tab it closed. Closed tabs can be brought back with **Reopen closed tab** (`Mod + Shift + T`), which puts the tab at the end. The last 10 closed tabs with unsaved changes are kept after you quit; other closed tabs are not. A reopened draft that differs from the tab already open for that request gets its own tab, so both are kept. Closing the last tab leaves a new Untitled request. After `Delete` on a focused tab, focus moves to the tab that becomes active. `Mod + T` opens a new tab with the cursor in its URL box. If the only tab is an untouched, never-sent Untitled request, opening a saved request replaces it instead of keeping it beside it.
- **Right-click menu:** Pin or Unpin, Duplicate, Reveal in collections, Close, Close others, Close saved tabs.
- **If saving fails** (for example because storage is full), a notice at the top names what could not be saved and offers **Retry**. A save you asked for does not happen: the tab stays unsaved, an open dialog keeps what you typed, and no "Saved" message appears. An import first stores what is waiting; if that fails, nothing is imported and the message says why.
- **The ▾ list** at the right end of the bar lists every open tab, grouped like the bar, with its method, an unsaved dot and a **Pinned** tag. Type to filter, use ↑ / ↓ and Enter to go to a tab. At the bottom are **Close saved tabs** and **Reopen closed tab**. When there are more tabs than fit, the bar scrolls sideways (mouse wheel too), and the active tab is kept in view.
- **Keyboard.** Tab into the bar, then use ← / →, Home and End to move between tabs, Enter or Space to open one, and Delete to close it. See [Keyboard shortcuts](shortcuts.md#tabs) for the rest.

The tabs bar is part of the Requests screen only. The Testing case editor and Flows are not affected.


### Request time limit

Each HTTP request has 5 minutes by default. The clock starts when the request leaves the queue and covers redirects, response headers and the entire body. This applies to calls in Requests (including CSV batches), Testing, Flows and Tools. Each retry gets its own time limit.

To change the limit, open **Request time limit (seconds)** under **Settings**, **General**. Enter **0** to turn it off. **Stop** still cancels a request.

Closing Settings saves edits to the request time limit and response size limit. If a value is invalid or cannot be saved, Settings stays open and shows the reason.

If the operating system gives up connecting, the desktop app reports a connection timeout and names the host and port. If the server answers but the app cannot read the response, the response pane says so. When available, expand **Details** to read and copy the underlying diagnostic. In a regular browser, the browser may report a failure without revealing its cause.

If a request contains an unpaired Unicode surrogate in an outgoing field, Send and Copy as cURL identify that part of the request and stop preparation.

If a configured client certificate or CA file cannot be loaded, the failure explains what went wrong before a connection is attempted. For new preparation failures, the response pane shows the same reason when you reopen the send from history.

### Response size limits

Responses are limited to 4 MiB of decoded body bytes per request, including each redirect hop in the desktop app. A response exceeding the limit fails rather than displaying or saving a partial success; the error points you at the setting. Up to four responses are read at once. Use **Response size limit** on the **General** page of Settings (the info button in the top bar) to set a limit from 1 byte to 16 MiB. Memory use can be higher than the limit because decoded text and desktop IPC create copies. Batch and test results may retain multiple responses; use smaller batches when responses are large.

### Redirects and credentials

In the desktop app, redirects on the same origin retain request headers. When a redirect changes scheme, host, or port, REST Runner removes authentication headers, including the configured API-key header, and forwards only Accept, Accept-Language, Content-Type, Content-Language, and User-Agent from the original headers. This conservative rule also removes custom headers, which can contain credentials under arbitrary names. A 307 or 308 can still retain the request body; do not put credentials in a body sent to a server you do not trust.

In browser mode (`npm run dev`), redirects are blocked because the browser does not expose enough redirect information to apply this policy. Use the desktop app for requests that require redirects.
