# Projects, collections, examples and import/export

REST Runner supports GET, POST, PUT, PATCH, DELETE, HEAD and OPTIONS. REST Runner files containing unsupported request methods are rejected; Postman imports skip unsupported requests and report a warning.

## Projects

A **project** groups the collections, suites, flows and tools of one piece of work. Every item is in exactly one project. After an update everything you had is in **My project**.

- **+ New** and then **Project** adds one. New items go into the project of the tab on screen; the **+ New** menu names it.
- **Move to project…** in the menu of a collection, suite, flow or tool moves it. Suites, flows and tools can use requests of any project, so nothing breaks by moving.
- **Split into a project** on a collection makes a project with the name of the collection and moves the collection into it.
- **Delete project** works only when the project is empty, and not on the last one.
- A project with one collection shows its requests directly, without a row for the collection. The menu of the project then has the actions of that collection too.

## Collections and folders

Saved requests live in **collections**. A collection holds requests and **folders**, and folders nest as deep as you like.

The tree lives in the library sidebar: show it with the button at the left of the status bar (`Mod + B`), or click any part of the path above the URL bar. In a narrow window it opens over the editor and takes the keyboard; `Escape` closes it and goes back to where you were. The sidebar has:

- **+ New**: a request (not saved until you save it), **From cURL…** (a request from a pasted curl command, see [Paste a cURL command](curl-import.md)), a collection, a suite, a flow, a tool, a tool from a request, or a project.
- **Import**: opens the [Import dialog](#the-import-dialog). The ⋯ menu beside the filter exports: see [below](#export-and-import).
- The tree itself, with a **Filter** over every kind. Click a request to open it. If it is already open and its tab is showing a running batch, the Batch run pane or a response, the tab keeps showing it.

Right-click a row, or use its **⋯** button, for the actions:

| On | Actions |
| --- | --- |
| A project | New request and New folder (while it has at most one collection), New collection, suite, flow and tool, Rename, Delete project. With one collection, its actions are here too |
| A collection | New request, New folder, Rename, Move to project…, Split into a project, Delete |
| A folder | New request, New folder, Rename, Duplicate, Move to…, Delete |
| A request | Open in new tab, Make a tool from this request, Add example, Duplicate, Rename, Move to…, Delete |
| An example | Open in new tab, Rename, Duplicate, Delete |
| A suite, flow or tool | Open in new tab, Duplicate (suites and flows), Rename, Move to project…, Export, Delete |

Deleting a collection or folder that holds more than one request asks first, saying how many requests go with it (one with a single request, or none, is deleted straight away). Either way, a message offers **Undo** for 8 seconds, and open tabs that showed deleted requests stay open as unsaved requests (Undo makes them saved again). Test cases that follow a deleted request [keep their own copy](testing.md#where-the-request-comes-from), and the message says how many. If a [tool](tools.md) uses something you are deleting, a dialog asks first. **New collection** and **New folder** add the row and start an inline rename at once, with the name selected: type the name and press Enter (Escape keeps the default name). Renaming also happens inline. In the tree, DELETE and OPTIONS are shown as DEL and OPT to fit the column (hover for the full method).

**Move to…** lists every collection and folder with its full path (for example "QA Second › Trouble Ticket"), so same-named folders in different collections can be told apart. Type a name under **New folder inside it** to create a folder in the chosen place and move the item into it. Ids are unique across the whole tree, and a request can only be moved somewhere that makes sense (you cannot move a folder into itself).

If you had requests saved before collections existed, they were moved into a collection called **My requests** the first time you opened the new version.

## Saving

- **Save** (in the ⋯ menu next to Send, or Ctrl/Cmd + S) updates the open request where it already lives. The path above the URL bar says **Unsaved changes** (or **Not saved**) in amber.
- If storage refuses a save, nothing is saved: the request stays unsaved, a dialog keeps what you typed, and a notice with **Retry** stays until storing works again.
- The first time you save a new request, a dialog asks for a name and where it goes: an existing collection or folder, or a new collection.
- The path above the URL bar shows Collection › Folder › request name. Click a collection or folder to open the sidebar at it. Double-click the name, click its pencil, or press F2 to rename the request.

## Examples

An example is a named copy of a request's payload (URL, params, headers, body, auth and scripts), like Postman's examples, optionally with the response it got.

- **Save as example** (⋯ menu) makes a named example of the open request. After a send, the example keeps the request and its response as its **sample response**. If you changed the request since sending it, the dialog asks which to keep: **the request as sent, with its response** (the default) or **your current edits, without a response**. Without a response to keep, the example holds the current payload.
- Examples are listed under their request in the tree. Opening one loads its payload, and shows its sample response if it has one.
- With an example open, **Set sample response** replaces its sample with the last live response. If that response came from a different request than the one saved in the example, the example takes the request as sent too, so the two stay a pair. Edits you made after sending stay in the tab as unsaved changes.
- Ctrl/Cmd + S saves your edits to the example and keeps its sample. If the edits would send something else, the message says the sample is from an earlier version and offers **Remove sample**.
- You can also use **Add example** in a request's menu.

## Export and import

**Export workspace…** (in the ⋯ menu beside the filter) writes one JSON file, the *workspace file*, with all [projects](#projects), all collections (with folders and examples), all environments, all test suites (with their CSV data), all flows and all [tools](tools.md). It is the file to hand to a teammate or to back up with. If any environment variable is marked [secret](requests.md#secret-values), a dialog asks **Include secret values?** and leaves them out by default (the variables stay in the file with empty values). **Import** reads a workspace file and merges it, and the notice afterwards says how many collections, environments, suites, flows and tools were added or updated. What the file says about projects is kept: a project you have by the same name takes its items, and others are added, also those with nothing in them. A file without projects, also one from an earlier version, goes into the project that is open, and the summary says so:

Everything comes back in through one **Import** dialog, described next.

### The Import dialog

The dialog has a left column with the steps (**Add files**, **Review**, **Resolve clashes**, **Done**, with a tick on finished ones) and a detail pane on the right. Resolving clashes happens inside Review. The title bar and footer stay in view. The same dialog opens from **Import** in the library sidebar, from **Import…** in the environment manager, and from **Import…** in Quick open (Ctrl/Cmd + K). There is no format picker: each file is recognised on its own.

1. **Add files.** Drop several files at once, choose them with **Choose files…**, or use **Paste text…** for JSON or the contents of a `.env` file. Supported:
   - Postman collections (v2.0 and v2.1), environments and globals
   - Insomnia exports (export as *Insomnia v4 (JSON)*; the newer YAML format is not read)
   - Bruno collections (the JSON file from *Export collection*) and Bruno environment files (`.bru`)
   - `.env` files (`KEY=VALUE`, `export`, quotes and comments are understood; a file called `.env.staging` suggests the name "staging")
   - REST Runner workspace files (all versions), and the separate test suites and flows files
2. **Review.** The left column lists what it found (checkbox, colour dot, name, count, and a red **Clash** pill on items that clash); select one to see its details on the right. **Nothing is created unless it is checked.** Collections and environments from a file of their own start checked. Variables found *inside* a collection (offered as an environment) and Postman globals are listed but start unchecked. Test suites, flows and certificate rules from a REST Runner file are listed too.
3. **Per item:** the **Details** section lets you rename it. An environment shows a **Variables** preview (with a Secret column and an eye to reveal one value; the reveal is not kept) and can be flagged **Production environment** (you decide; it is never guessed from the name) and has **Mark secret-looking values**, on by default: variables named like `token`, `key`, `secret` or `password` become [secret values](requests.md#secret-values). Postman variables of type *secret* are always secret.
4. **Name clashes.** If an item's name (ignoring case) matches one you already have, or another item in the same import, the dialog asks what to do, with nothing preselected: **Merge** (add what is new and update what matches: variables of an environment by name, folders and requests of a collection), **Replace** (swap the existing one for the imported one; the existing one keeps its id, and a production flag you already set stays on) or **Keep both** (the imported one is added under a new name such as "Dev (2)"). Test suites, flows and tools offer Replace and Keep both. When Replace would drop unsaved changes of a tool, the dialog asks first whether to save or discard them; **Cancel** leaves everything as it was. A red banner on the item says which name exists. **Import N stays disabled until every clash is answered**; **Apply one answer to all** in the footer sets one answer for all of them (Merge is not offered for suites, flows and tools).
5. **Result.** A summary lists what was added, merged and replaced (a tick on each line), with an amber banner for warnings (skipped scripts, unsupported auth and so on). **Undo import** puts the collections, environments, suites, flows and certificate rules back as they were before the import.

The import is worked out on a copy first and written only when it is complete, so a problem leaves your data untouched. Imported flow schedules are off. A secret variable that arrives blank keeps the value you already have when you Merge or Replace.

### Format notes

**Postman**

- **Collections (v2.0 and v2.1):** folders keep their nesting. Each request keeps its method, URL, query parameters, headers and body, and rows that are unticked in Postman come in disabled. Saved responses become **examples** with a sample response. `{{variable}}` placeholders work as they are.
- **Auth:** Bearer, Basic and API key carry over. Auth set on a collection or folder is copied to every request below it that does not set its own, and "No Auth" is respected. Other types (OAuth 2, Digest and so on) come in as no auth, with a warning.
- **Bodies:** raw JSON becomes a JSON body, other raw text a text body, x-www-form-urlencoded stays as is, and GraphQL becomes a JSON body with `query` and `variables`. Form-data is sent as an url-encoded form (file fields are dropped), and file bodies are dropped, each with a warning.
- **Variables:** collection and folder variables are offered as an environment called "Collection name variables", unchecked. Importing a collection never creates an environment by itself. `:id` path variables are filled in with the value stored in Postman.
- **Environments and globals:** each file is one environment. Disabled variables stay disabled. Secret variables are marked secret; Postman may have exported their values empty.
- **Scripts and methods:** Postman scripts (`pm.*`) are copied but do not run here until converted, and requests with a method other than GET, POST, PUT, PATCH, DELETE, HEAD or OPTIONS are skipped, each with a warning.

**GraphQL:** Postman, Bruno and Insomnia GraphQL requests import as [GraphQL](graphql.md#importing) bodies. Re-importing a Postman collection replaces the older JSON-wrapped version.

**Insomnia:** each workspace becomes a collection (folders and order kept) and each non-empty environment an environment, with nested values flattened to `a.b`. `{{ _.name }}` becomes `{{name}}`. JSON, text and url-encoded bodies and Bearer, Basic and API key auth carry over. Other auth, multipart files, gRPC and WebSocket requests, and template tags such as `now` or `uuid` are reported as warnings.

**Bruno:** folders, requests, headers, query params, JSON, text, XML, GraphQL and url-encoded bodies, Bearer, Basic and API key auth, and the collection's environments come across. Scripts and tests are skipped with a warning (Bruno's `bru` API differs from the [`rr` API](scripting.md)). Bruno does not store secret values in environment files, so secret variables arrive empty.

**REST Runner files:** a workspace file of any version, a test suites file or a flows file. A flat list of saved requests from the first version of the app imports as a collection.

The export file contains environment values. Secret values are left out unless you chose to include them; other values, such as non-secret tokens, are always included. Keep the file safe.

Suites, flows and tools can also be exported on their own: one with **Export** in the menu of its row, or all of a kind with the ⋯ menu beside the filter. See [Exporting suites](testing.md#exporting-suites).

### First run

On a fresh install (nothing saved yet) a welcome screen offers three ways to start: **Import a shared workspace** (pick a workspace file from a teammate), **Open the sample workspace** (a few requests, a test suite with CSV data and a flow against the public `postman-echo.com` echo API, plus a *Sample* environment that is selected for you), or **Start empty**. It shows once; after you choose, or as soon as you have saved anything, it does not come back.

Imported flow schedules are off, including on replacement. Review the flow and selected environment before enabling them in the flow. When a workspace certificate matches a local fingerprint, existing local rules are kept; review and edit host patterns, enabled state and CA trust under Certificates.
