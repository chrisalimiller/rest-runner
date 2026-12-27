# Quick open, commands and keyboard shortcuts

## Quick open

Press **Ctrl + K** (Windows) or **⌘ K** (Mac), or click the search box in the top bar, to jump to anything you have saved. Press the shortcut again, or Esc, to close it. It works on both pages and whatever is open.

It searches these groups in one list:

| Group | Opens |
| --- | --- |
| **Requests** | The request, in a tab |
| **Examples** | The example (and its sample response) |
| **History** | A sent request, with its response, as a sample. A **Clear history** button sits at the bottom of Quick open while the group is listed |
| **Suites** | The suite, in a tab |
| **Test cases** | The case, inside its suite |
| **Flows** | The flow, as steps or on its canvas |
| **Tools** | The tool, in Use mode ([Tools](tools.md)) |
| **Runs** | One of the newest 500 CSV runs, suite runs, flow runs and lookups, on the [Runs](getting-started.md#runs) page |

A **Commands** group comes last, or first when no request, run or other item has your text in its title. Pasting a whole curl command into the box opens Import from cURL with it filled in. See [Paste a cURL command](curl-import.md).

## Commands

Quick open is also a command palette. Type `>` first (as in VS Code) to see only commands; `>` alone lists all of them, `>dark` narrows them to commands whose name or keywords contain what you typed (`>send` finds Send request and nothing unrelated; best matches first). Without the `>`, commands show up when your text is in a command's name or starts one of its keywords (two letters or more), and with nothing typed the first few are listed under the requests. The key for a command, where it has one, is shown at the right of its row. Commands that do not apply (Send request while a suite is on screen, Go to the page you are already on) are hidden.

| Command | What it does |
| --- | --- |
| **Go to Library / Runs** | Change the page |
| **Send request** | Send the open request (when a request is open; says so if the URL is empty) |
| **Run with CSV…** | Open the batch pane of the open request, where you pick the file |
| **New request** | Open a new Untitled tab |
| **New collection / suite / flow / tool** | Add one to the open project, and open it or start renaming it |
| **New project** | Add a [project](collections.md#projects) and start renaming it |
| **Import…** | Open the Import dialog (Postman, Insomnia, Bruno, .env, REST Runner files) |
| **Import from cURL…** | Open the cURL import dialog |
| **Export workspace…** | Export projects, collections, environments, suites, flows and tools to one file |
| **Clear history** | Remove the sent requests, with Undo |
| **Edit environments…** | Open the environment editor |
| **Switch environment…** | Types `>Environment: ` so the choices (None and each environment) are listed; Enter on one makes it active. **Current** marks the active one. You can also type `>env staging` |
| **Toggle Variables panel** | Open or close the Variables side panel |
| **Open Certificates** | Open the Certificates side panel |
| **Appearance: System / Light / Dark** | Set the appearance (also in Settings, under General) |
| **Display density: Compact / Default / Comfortable / Larger** | Set how tightly text and rows are packed (also in Settings, under General) |
| **Keyboard shortcuts** | Open the list of shortcuts (also `?`) |
| **Settings and about…** | Open settings, keyboard shortcuts and update information |

- The search is fuzzy: the letters you type must appear in order (`gtu` finds "Get users"), and runs of letters, word starts and matches in the title score higher. It also looks at the method, folder path or URL, and the detail text.
- With nothing typed, you see the most recent items of each group. Each group shows its best six matches.
- **↑ / ↓** move through the list, **Enter** opens the highlighted item or runs the highlighted command, **Esc** closes.

## Keyboard shortcuts

`Mod` means Ctrl on Windows and ⌘ on Mac. The same list is in the app: press `?` when no text field has focus, or run **Keyboard shortcuts** from the palette.

| Shortcut | What it does |
| --- | --- |
| `Mod + K` | Open or close Quick open and the command palette |
| `?` | Show the keyboard shortcuts (when no text field or editor has focus and no dialog is open) |
| `Mod + ,` | Open Settings (when no dialog is open) |
| `Mod + 1` / `Mod + 2` | Go to the Library or to Runs (works from inside text fields and editors too) |
| `Mod + Enter` | Send the request (also works from inside the body and script editors) |
| `Enter` in the URL box | Send the request |
| `↑` / `↓`, `Home`, `End` in the library | Move to another visible row |
| `←` / `→` in the library | Collapse or expand a row, or move to its parent or first child |
| `Enter` in the library | Open the row |
| `↓` in the filter | Go to the first row |
| `Shift + F10` in the library | Open the focused row's actions |
| `Mod + S` | Save the open request or example |
| `F2` | Rename the open request |
| `Mod + B` | Show or hide the library sidebar |
| `Shift + Alt + F` | Format the JSON body, or the GraphQL query and variables (in the body editor). On a Mac it is Option + Shift + F |
| `Alt + Arrow` | Move the focused block while you build a tool (also in the block's ⋯ menu) |
| `Mod + Z` | Undo, including undoing the automatic format after pasting JSON. In a flow, outside text fields, it undoes the last canvas edit; `Mod + Shift + Z` redoes it |
| `Tab` | Indent in the JSON and script editors |
| `Space`, `↑ / ↓`, `Space` on a case's numbered circle | Pick up, move and drop a test case ([reordering](testing.md#reordering-cases)); `Esc` cancels |
| `Ctrl + Space` | Show autocomplete in a script editor (it also appears when you type `rr.`) |
| `←` / `→` on the column divider | Move the divider (2% steps). Double-click the divider to reset it |
| `←` `→` `↑` `↓`, `Home`, `End` on the environment switch | Choose another environment |
| `↑` / `↓` in the run explorer | Previous or next call |
| `Esc` | Close Quick open, menus and dialogs. Focus goes back to what you were on, or to the URL box if that is gone |
| `Tab` (first stop with a request open) | **Skip to the URL box**: press Enter to jump past the top bar and sidebar. In Quick open, `↑` `↓` move through the results and `Tab` leaves the list |

### Steps of a flow

These work when a step of the [Steps view](flows.md#steps-view) has focus.

| Shortcut | What it does |
| --- | --- |
| `↑` / `↓` | Go to the step above or below |
| `Alt + ↑` / `Alt + ↓` | Move the step up or down |
| `Enter` / `Space` | Choose the step |
| `o` | Add a step below |
| `i` | Wrap the step in an If |
| `l` | Wrap the step in a Loop |
| `Delete` / `Backspace` | Delete the step |
| `←` / `→` on the **Steps \| Map** switch | Change the view |

### Tabs

These work for every tab in the Library, whatever its kind, also from inside text fields and editors. They use the physical key, so they work on any keyboard layout.

| Shortcut | What it does |
| --- | --- |
| `Mod + T` | New tab (an Untitled request) |
| `Mod + W` | Close the active tab. On a pinned tab it only says to unpin it first |
| `Mod + Shift + T` | Reopen the last closed tab |
| `Ctrl + Tab` / `Ctrl + Shift + Tab` | Next or previous tab, in the order the bar shows them (Ctrl on a Mac too, as in browsers) |
| `Mod + Alt + 1` to `9` | Go to tab 1 to 8; `9` goes to the last tab |
| `←` / `→`, `Home`, `End` on the tab bar | Move between tabs |
| `Enter` / `Space`, `Delete` on a tab | Open it, close it |
| `Mod + Enter` in Quick open | Open the request in a tab of its own instead of the preview tab |

On a Mac the app's menu bar has no Close Window item, so `⌘ W` closes a tab. The red window button and `⌘ Q` still close the window and quit.

### Mac menu bar

The menu bar lists the app's commands with their shortcuts. Each does what its key does.

| Menu | Items |
| --- | --- |
| **REST Runner** | Settings… (`⌘ ,`) |
| **File** | New Tab, Reopen Closed Tab, Save, Close Tab |
| **View** | Quick Open…, Library Sidebar, Library, Runs |
| **Request** | Send |
| **Help** | Keyboard Shortcuts |

`Mod + Enter`, `Mod + S` and `F2` belong to the request on screen. They are switched off while a suite, a flow, a tool or Runs is on screen, while Quick open, the environment editor or a dialog is open, and while a run is open in the run explorer.
