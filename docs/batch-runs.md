# Rows: one request, many values

A request with rows is a sheet. Each row sends the request once, with its own values in the `{{column}}` placeholders. The rows are saved with the request, and it opens as a sheet the next time.

## Adding rows

Write the request with `{{column name}}` placeholders anywhere: URL, params, headers, body, form fields or auth. Then do one of these:

- **Drop a CSV** on the request, or choose **Add rows or a CSV…** (in the ⋯ menu beside Send, or in Quick open) and then **Choose a file…**.
- **Paste** cells from a spreadsheet.
- **Type** in the last line of the sheet.

**Rows**, above the response, shows the sheet. **Edit request**, above the sheet, shows params, auth, headers and scripts. A request whose rows are all deleted opens as a normal request again.

A file that is dropped on a request with rows asks whether to **replace** the rows or **add** them below. Columns are matched by name when they are added. Undo takes back either choice. The file itself is only read, never changed.

### The CSV file

- File types are `.csv`, `.tsv` and `.txt`. The first line must be the column names.
- Comma, semicolon, tab and pipe separators are detected automatically from the first line.
- Quoted fields, `""` escapes, line breaks inside quotes, and a leading byte-order mark are handled. Blank lines are skipped. In a file with one column, `""` on a line is a row with an empty value, and exports write it that way.
- Blank header names become `column1`, `column2`, and so on. A repeated header gets a suffix (`name_2`) and a warning.
- Rows with more or fewer values than the header produce a warning. Missing values are empty and extra values are ignored.
- The sheet is made for 10,000 rows with about 20 columns. A larger file opens with a note that it can be slower.

### Editing with the keyboard

| Keys | What they do |
| --- | --- |
| Arrow keys, Page Up and Down, Home, End | Move. With `Mod`, to the edge |
| Enter, F2, or typing | Edits the cell. Enter goes down, Tab goes right, Escape drops the change |
| Delete | Empties the cells, or deletes the selected rows |
| Shift and arrow keys | Selects a block |
| `Mod + C`, `Mod + X`, `Mod + V` | Copies, cuts and pastes a block, also to and from a spreadsheet. One value fills the whole selection |
| `Mod + Z`, `Mod + Y` | Undo and Redo |
| Shift + Space, `Mod + A` | Selects the row, or every row that is shown |
| Insert, Alt + Up, Alt + Down | Adds a row, moves the selected rows |
| Space on a result | Opens or closes the answer. Enter goes into it, and Escape comes back |
| `Mod + Enter` | Sends your own row |
| Escape, then Tab | Leaves the sheet |

The menu of a column sorts, filters, renames, adds and deletes it, and can keep its values out of storage.

### The placeholder check

- A column that the request asks for has its name drawn as a placeholder. Any other column only comes along.
- A column with the same name as an environment variable wins.
- A name that no column, variable or script gives a value is named above the rows, with **Add the column**. Without a value it is sent as written.
- If the request has no placeholders at all, you are told that every row sends the same request.

### What is saved, and what is not

Rows are saved on this computer as you type. If they cannot be saved, the sheet says that the changes are only on screen, with **Try again**.

Known secrets, and columns with a name such as `password` or `token`, are not written. After a restart their cells say **Type it again**, and the rows that need them are named and not sent until you do. **Do not save its values** and **Save its values** in the menu of a column change this for one column.

The setting also counts for what is saved of a run. A value of such a column is masked in the saved request and its answer, and in columns picked from it. A value of 4 characters or more is masked wherever it appears. A shorter one is masked where it stands alone: a whole JSON value, a header, a query or form value, or a part of a path. Inside a longer text, such as a sentence or an HTML page, it stays readable, because masking every `7` would damage ordinary answers.

A known secret that is used as the name of a column is masked on screen and in exported results. It still fills its placeholder.

An export of the workspace has the rows in it, and says so first. **Export › Rows…** saves the edited rows as a CSV of their own.

## Sending

- **Send 12 rows** sends all of them.
- **Your own row** is the first line. It starts with the values of the environment, is sent alone with `Mod + Enter`, and is not part of the rows. A cell that you emptied says **empty** when the environment has a value: it is sent empty, and Delete brings that value back.
- **Run again** in Runs sends your own row with the values you typed then. A secret, or a value of a column that is not saved, was not kept. Run again then names it and sends nothing.
- **Run 3 failed rows** in Runs follows the same rule for each row. A value that was not kept is never taken from the environment, even when it has one of that name, because the row may have had another. Such a row is not sent, and the text names the row and the column. Send it from the sheet, where the value still is or can be typed. The other rows are sent.
- **Send 1 failed row again** sends the rows that failed, with the request and values as they are **now**.
- **Send row 3 again** in an open row sends that one.
- Select rows, or filter them, to send only those.

An environment marked as production asks first, and names the request and the number of rows. While rows are being sent you can go on editing: the run sends what was there when it started. **Stop** ends it. Requests already sent are kept.

### Options

The line under the rows says how they are sent. **Change** opens the options:

| Option | Meaning |
| --- | --- |
| **Concurrent requests** | How many are in flight at once, 1 to 50 (default 5). |
| **Delay between requests (ms)** | A pause before each request after the first, per worker. With 1 concurrent request this is the gap between requests, useful for rate-limited APIs. |
| **Count 4xx and 5xx as failures** | On by default. Connection errors always count as failures. |
| **Stop at the first failure** | No new requests start after a failure. Requests already in flight finish. |

They are saved with the rows. A new sheet starts with the ones you used last.

## Results

Each row shows its status, its time, the columns you picked, and in the last column what the check said: **Passed**, **Expected a status below 400**, or why it was not sent. A row that was edited after it was sent says so.

The first 10 failed rows open by themselves, and **Open all 312** opens the rest. An open row shows what was sent and the answer. **Details** shows everything: notes, headers, body and script output. A row that was not sent yet shows what will be sent. It does not run scripts, so values that a pre-request script would set are not filled in.

**Show** lists all, failed, passed or not sent rows. **Export** saves the rows, the results, only the failed rows, a script, or opens the report of the last run.

Each send of rows is also a run in **Runs**, with its reports and comparisons. The results of the last runs are shown again after a restart. If something unexpected goes wrong inside the app during a run, the run ends with the message, and the results received up to then are kept.

### Capturing response values

Open a row, click a value in its answer, or press Tab to reach the answer, move with the arrow keys and press Enter. Then press **Make a column**. The column shows for every row at once and is added to the saved runs on screen. Its path is the exact place, so an item of a list is named by its number, such as **Total, item 2**. Objects, whole lists, numbers with more digits than the app can keep, and values under a name that is a secret cannot be picked; the line under the answer says why. Text can still be selected and copied.

**Change** has the same columns as a list, where you can type a path, such as `$.data.account.status` or `$.items[0].id`. The path syntax is the one used in checks and Tools: dots, `[0]` indexes, `["quoted names"]`. Wildcards, headers and paths that end on an object or list are not supported. **Pick from sample** shows a saved answer as a tree to click in. It sends nothing. A request can have 20 of these columns.

Values are read from each answer before it is cut for saving, so a value past the 1 MB cut is still captured. Each cell records what it found: a value (string, number, true/false), JSON `null`, or one of **Not in the response**, **An object or list**, **Not JSON**, **Response too large** (over 8 MB), **No response**, **Invalid path**. Text over 2,000 characters is cut, and known secrets are masked before the cut. A column never changes whether a row passed. An answer over 1 MB is whole until the app closes, and cut after that.

The run explorer shows one column per capture, and both reports carry them (see Reports).

## When the rows cannot be read

The app waits up to 3 seconds for the saved rows when it starts. After that it opens without them, says so above each request, and shows them when they are there. **Try again** reads them again. Until then nothing is written or deleted for them, and **Send** sends the request alone.

An import that replaces a collection also replaces the rows of its requests, or removes them when the file has none. **Undo import** brings them back. **Merge** keeps the rows that the file has nothing for.

## Where the request is used

**Where this request is used** is one line under the rows, folded until you open it. Open, it takes at most a third of the pane. It lists suites, flows and tools, and CSV runs that older versions made. The rows are part of the request, so sending them is not a use of it: their results are beside them, and in **Runs**.

The save bar and its **Used by** work here as well. **Undo** of a save brings back the request and leaves the rows alone. Deleting a request says how many rows go with it, and **Undo** brings them back.

## Where Batch run went

| Batch run | Now |
| --- | --- |
| Choose CSV, Change CSV | Drop it, or **Choose a file…**. The rows stay with the request |
| The placeholder list | The names of the columns, and a line above the rows for what is missing |
| Checkboxes and the row range | Select rows, or filter them, then **Send 3 rows** |
| The choice of rows, remembered per file | Not kept. The rows themselves are |
| Preview of the first three rows | Open any row: it shows what will be sent |
| Options | One line under the rows, with **Change** |
| Tiles with done, passed, failed and time | Above the rows. The average time is in the run report |
| Re-run failed, with the request of that run | **Send failed rows again** uses the current request and row values. **Run 3 failed rows** in Runs uses the saved row values and options with the current request. Runs only uses the saved request if the original has been deleted |
| Capture response values | Click a value, or **Change** |
| Export script | **Export › Script…** |
| Filled from CSV, from the environment, from scripts, and unused columns | The name of a column that the request uses is drawn as a placeholder, and any other column only comes along. Your own row shows the values of the environment and of scripts. A name without a value is above the rows |
| The note that scripts run for every row | An open row that was not sent yet says so. See [Scripts and rows](#scripts-and-rows) |
| The address of each row in the list | Open the row: **Sent** starts with it. For all rows at once, **Export › Run report…** |
| Open in run explorer | **Export › Run report…** |
| A CSV run of a saved example | An example has no rows of its own. Open its request, and add them there. Runs made from an example before are still in **Runs** |

## Scripts and rows

If the request has scripts they run for every row. See [Scripting](scripting.md#csv-batch-runs). In short: `rr.data` is the row, `rr.iteration` is the 0-based row number, each row starts with its own copy of the script variables, and a row fails if its script errors or one of its `rr.test` checks fails. If the pre-request script fails the row is shown as not sent.

## Exporting a batch as a script

**Export › Script…** turns the request and its rows into a short Python or Bash script that runs in a terminal without the app. The script holds the request, the run settings, and the values of the selected environment. It reads a CSV file you give it, sends one request per row, one at a time, prints a line per result, and writes a results CSV.

The panel shows the script in the app, highlighted like other code. Pick **Python** or **Bash** at the top (the app remembers your choice), then either:

- **Copy** puts the whole script on the clipboard. Paste it into a file with the name shown next to the tabs (for example `my-request-batch.py`) and run it with the command under the script.
- **Save to file…** saves it with a file dialog and then shows the command that runs it.

Both give the same script. The view updates as you change the request, the options, the environment, or the CSV, so it always matches what you would save. Long lines scroll sideways rather than wrap, and you can drag the bottom corner of the view to make it taller.

| | Python | Bash |
| --- | --- | --- |
| Needs | Python 3.8 or newer, no extra packages | bash 3.2 or newer and curl |
| macOS | `python3 my-request-batch.py data.csv` | `bash my-request-batch.sh data.csv` |
| Windows | `py my-request-batch.py data.csv` | Git Bash (comes with Git for Windows) or WSL: `bash my-request-batch.sh data.csv` |

The script reads a CSV. Save the rows with **Export › Rows…** into the same folder.

The script reads like this, top to bottom:

1. **Settings** you can edit: the default CSV file, stop after a failure, count 4xx and 5xx responses as failures, the delay between requests, the timeout (120 seconds), the results file name (empty means `<csv name>-results-<date and time>.csv`), and a dry run setting that prints the requests without sending them. The first ones start with the options you had set in the app. Below them are the environment values for placeholders.
2. **The request**: one function that fills in the URL, query parameters, headers, auth and body for a row. Only the parts your request uses are there.
3. **Helpers** for filling placeholders, reading the CSV and sending.

The only thing the script takes on the command line is the CSV file. Everything else is a setting at the top.

The script fills placeholders with the same rules as the app: a CSV column wins, then the environment, then variables left by earlier sends' scripts. A placeholder with no value is sent as written. The CSV is read the same way too (separator detection, quotes, line breaks inside quotes). The exit code is 0 when every request passed and 1 when any failed or the run was stopped. Ctrl+C stops the run, and the rows already sent stay in the results.

The results CSV has one line per request with these columns:

| Column | What it holds |
| --- | --- |
| `row` | The CSV row number |
| `result` | `PASS` or `FAIL` |
| `status` | The HTTP status code, `ERR` when no response came back, or `Not sent` when the Python script could not prepare the request |
| `duration_ms` | How long the request took |
| `url` | The URL that was sent, with placeholders and query parameters filled in |
| `request` | The request as sent: method and URL, headers, a blank line and the body |
| `response` | The response: status line, headers, a blank line and the body (after any redirects) |
| `error` | Why there was no response, if there was none |

A cell that would start like a spreadsheet formula gets an apostrophe in front, and a cell longer than 32,000 characters is cut and ends with `... [cut]`, so the file opens safely in Excel.

Differences from a run in the app:

- **Requests are sent one at a time.** The app's concurrency setting is not used. Use the delay setting to space them out.
- **GraphQL requests** are exported too: the script builds the same JSON body and fails a row whose response has GraphQL `errors` (setting `GRAPHQL_ERRORS_FAIL`). The Bash script needs `jq` to print the error messages and does not check that the variables are valid JSON. See [GraphQL](graphql.md#exporting-as-a-script).
- **Pre-request and post-response scripts are not included.** They are JavaScript for the app's `rr` API. Values they set are not filled in, and their checks do not run. The export panel warns you when the request has scripts.
- **Environment values are copied into the script as plain text**, except secret variables: those are never written into the script. The script reads each from an environment variable named `RR_SECRET_<NAME>` (the name in capitals, other characters as `_`), and the header and the export notes list which to set before running. Check the script before you share it. To change them, edit the settings at the top of the script.
- Results go to the results CSV and the terminal. They do not appear in the app's run explorer.

## The run explorer

Open a saved run from **Runs**, from Quick open, from the earlier sends picker in the response band, or with **Export › Run report…** above the rows. It shows:

- **Totals**: sent, passed, failed, total time, average, and 95th percentile response time. The sent count includes only requests that went out and shows how many selected rows were not sent.
- **Status code chips**: counts per status code (`Error` for no response, `Not sent` for rows that were not sent). Click one to filter the list.
- **The run log**: start, settings, environment, scripts, any placeholders with no value, first failure, why the run stopped, and the final count. The sent count includes recorded sends. Rows that failed during preparation still count as failures. If you stop during the final post-response script, the log says all rows were already sent.
- **Every call**, searchable by row, URL, CSV value, note or script output. Use the up and down arrow keys to move through calls. Each call shows its notes, the CSV values, the full request, the response body, and the response headers, plus a Scripts tab when scripts ran.

Each call gets plain-language **notes** when something is worth knowing: a placeholder with no value, an HTTP error and whether it counted as a failure, no response, a JSON response that does not parse, a redirect status, a body cut short, and script errors, failed `rr.test` checks, or a post-response script that did not run because no response came back.

Buttons at the top of the explorer:

- **← Back to request**
- **Load this request**: opens the request as it was when the run started. If the tab for that request has unsaved changes or something running, it opens in a tab of its own instead.
- **Compare with…**: see [Comparing two runs](#comparing-two-runs).
- **Export HTML report**, **Export CSV report**
- **Delete**: removes the run (exported reports are not affected).

Runs are [kept for 30 days](data-and-storage.md#what-is-saved-and-where), and the newest 500 are listed. Response bodies over 1 MB are cut to 1 MB when a run is saved, and the call's notes say so.

## Comparing two runs

**Compare with…** (in the run explorer) shows what changed between this run and another saved run, for example before and after a deploy.

1. Pick the baseline in **Compare this run with**. The list holds other saved runs of the same request first (matched by request, or by method, URL and name for older runs), then runs of a different request that used the same CSV (same contents or file name). Within each group, runs over the same CSV data come first, and one of them is suggested. With no other candidate you see a message instead; send the rows again and come back.
2. Runs from the same sheet match each row even after a move or edit. Reopening the same CSV matches by row number when the rows have new identities. Replacing the sheet with different rows leaves those rows unmatched. Older CSV runs match by row number, and a note explains when the data differs or is unknown. Notes also appear for different row counts, a different URL, or a run that did not finish. Rows that exist in only one run are listed as **New row** or **Not in this run**.
3. The summary shows passed, failed, average, median and 95th percentile time in this run, each with the change from the baseline (green is better, red is worse).
4. The table lists only rows that changed, with the filters **All changes**, **Regressions**, **Fixes** and **Slower**:
   - **Regression**: passed before and fails now, or the status class got worse (for example 4xx to 5xx).
   - **Fix**: failed before and passes now, or the status class got better.
   - **Slower**: at least 50% and at least 100 ms longer than the baseline. Both conditions must hold, so a 10 ms call becoming 90 ms is not flagged.
   - Status classes are compared, not exact codes, so 200 to 201 is not a change.
5. Click a row (or use the up and down arrow keys) to see the two calls side by side, with a field-by-field table of changed JSON response fields above them. The field table is skipped when a body is not JSON or when either saved response was cut short (the 1 MB limit); the full bodies are still in each side's Response tab.

If nothing changed you see **No differences** together with the summary. Comparisons are computed only after you pick a run, and the table shows 500 rows at a time. Comparing is not included in the exported HTML or CSV reports.

## Reports

Both exports open the native Save dialog in the app (in a plain browser they download). Rows that could not be prepared show **Not sent**, with a blank `sent_at` in the CSV. Row notes give the reason a request could not be prepared and name unfilled placeholders sent in the request, including URL-encoded placeholders. If you stop a post-response script, both exports show the interruption as a note. Script failures still appear as errors.

**HTML report** is one self-contained file with a summary, the run details (request, data file and columns, environment), response-time stats, the run log, and every call as an expandable section. It has All / Failed / Passed filters, search, and Expand all. It opens in any browser, supports light and dark mode, and prints cleanly. All content is HTML-escaped.

**CSV report** has one line per call with these columns, in order:

`row`, `result` (PASS or FAIL), `status`, `status_text`, `duration_ms`, `sent_at`, `method`, `url`, `request_headers`, `request_body`, `response_headers`, `response_body`, `response_size_bytes`, `error`, `notes`, `script_tests`, `script_log`, then one `var:<column>` column per CSV column. When the run captured values, each capture adds two columns after those: `<name>` and `<name> status`. The status is `ok`, `null` (JSON null; the value is blank, like an empty string, but the status differs), `cut`, or the problem (`missing`, `no-response`, …). The HTML report gets a **Captured values** table.

It is written with a UTF-8 byte-order mark so Excel opens it correctly. Environment values are not copied into the `var:` columns, so tokens do not end up in reports through them (a token that appears in a request header or body still does).

Spreadsheet-safe CSV exports, including reports of suites and flows and exported runners, prefix formula-like text with an apostrophe. This can change literal text when the CSV is read by other tools.
