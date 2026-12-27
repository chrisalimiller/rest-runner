# CSV batch runs and reports

A batch run sends the open request once per row of a CSV file, filling `{{column}}` placeholders from that row.

## Running a batch

1. Write the request with `{{column name}}` placeholders anywhere: URL, params, headers, body, form fields or auth.
2. Choose **Batch run** above the response. Select **Response** to return to the single-send response.
3. Click **Choose CSV…** (file types `.csv`, `.tsv` and `.txt`).
4. Check the placeholder list, then **Preview**, then **Run**. These buttons stay at the bottom of the pane while the rest scrolls.

### The CSV file

- The first line must be the column names.
- Comma, semicolon, tab and pipe separators are detected automatically from the first line.
- Quoted fields, `""` escapes, line breaks inside quotes, and a leading byte-order mark are handled. Blank lines are skipped.
- Blank header names become `column1`, `column2`, and so on. A repeated header gets a suffix (`name_2`) and a warning.
- Rows with more or fewer values than the header produce a warning. Missing values are empty and extra values are ignored.

### Which rows are selected, and the last-run marks

A file is known by what it holds: the column names and every row value, in order. The file name, quoting, separator and line endings do not matter.

- The rows you select are remembered for those contents. Load the same data again, even from a renamed copy, and the selection comes back.
- If a file of the same name now holds something else (an edited value, another column name, rows added, removed or reordered), every row is selected and the pane says the file changed, so the earlier selection was cleared. After you change the selection, the notice only explains why the earlier selection was cleared. Loading the original contents again brings its selection back.
- A selection saved by an older version of the app cannot be checked against the file, so all rows are selected. Loading the same contents again skips the change notice, even if you kept all rows selected. The same applies after loading a changed file.

The **last run** column and **Select rows not yet run** / **Select failed rows** use only saved runs of the same contents and the same request. Runs saved by an older version give no marks. Their reports open and read as before.

### The placeholder check

Once a file is loaded you see where each placeholder in the request will get its value:

- Green, **Filled from CSV**: a column has that name.
- Blue, **From &lt;environment&gt;**: the selected environment defines it.
- Blue, **From scripts**: a pre-request script sets it with `rr.vars.set("name", …)` (found by reading the script, without running it), or an earlier send's script left that variable behind.
- Red, **No column or environment value**: nothing fills it, so it is sent as written.
- Grey, **Unused columns**: CSV columns the request does not use.

A CSV column with the same name as an environment variable wins. If the request has no placeholders at all, you are warned that every row sends the same request.

### Preview

**Preview** scrolls to and focuses the first three selected requests exactly as they will be sent. It does not run scripts, so values a pre-request script would set are not filled in yet (the preview says so).

### Options

| Option | Meaning |
| --- | --- |
| **Concurrent requests** | How many are in flight at once, 1 to 50 (default 5). |
| **Delay between requests (ms)** | A pause before each request after the first, per worker. With 1 concurrent request this is the gap between requests, useful for rate-limited APIs. |
| **Count 4xx/5xx as failures** | On by default. Connection errors always count as failures. |
| **Stop on first failure** | No new requests start after a failure. Requests already in flight finish. |

Your option choices are remembered.

### Progress and results

Once a run starts, and while its results are on screen, the request column folds into a one-line bar (method, name, URL, **Edit request**) and the results use the full width. **Edit request** brings the request back; the **Response / Batch run** switch still works, and the results stay put. Before a run, the chosen CSV is shown as a small grid of its first rows.

The progress bar shows the passed share in green and the failed share in red. The remaining share stays empty. The tiles show done / total, passed, failed, elapsed time and average response time. **Stop** cancels the run; requests already sent are kept in the results.

The result table shows Row, Status, Time and URL, then the values the run captured. The URL column shows the path and query, or the CSV values that differ when the paths alone would not tell rows apart; hover over a cell for the full URL. It can be filtered to **All** or **Failed**, shows 500 rows at a time (there is a control to show more), and clicking a row opens the same call detail as the run explorer: notes and CSV values, the request, the response, headers and script output. Results arrive as they complete, not in row order, and are sorted by row.

When a run ends, the CSV setup folds to one line so there is more room for results. **Edit setup** brings the CSV, row selection and options back into view. The run is saved automatically, and a link **Open in run explorer and export reports →** appears.

If something unexpected goes wrong inside the app during a run, the run ends as **Stopped by an error** with the message. Requests in flight are cancelled, and the results received up to then are kept and saved. A cancelled request may already have reached the server.

### Re-running failed rows

When a run has ended, **Re-run N failed** (next to the All / Failed filter) sends only the rows that failed, including rows with no response and rows that failed before sending. It uses the request, rows, options (concurrency, delay, count 4xx/5xx, stop on first failure) and capture columns of the run on screen, as they were when that run started, not what is in the editor now. The text under the button and in the production question describes these saved inputs. Both messages name the current environment and say that the retry uses the current script variables. If the environment changed, both messages also name the previous one. The new run's notes about placeholders with no value are worked out from those same things. It is disabled, with the reason as its tooltip, while a run is going or when nothing failed.

The re-run is saved as a **new run**; the original is not changed. Row numbers stay the CSV row numbers (a re-run of rows 3 and 7 shows rows 3 and 7), and `rr.iteration` is the original 0-based row number. The new run records `rerunOf`, the id of the run it re-ran, and its run explorer header links back to it. You can re-run the failures of a re-run again. The rows come from the saved results, so the CSV file does not need to be on disk.

Rows that were never sent because a run was stopped are not re-run by this button.

### Capturing response values

**Capture response values** (below the options) saves a value from each response into the run. Click **Add column**, name it (for example **Account status**) and enter a path into the response body, such as `$.data.account.status` or `$.items[0].id`. The path syntax is the one used in checks and Tools: dots, `[0]` indexes, `["quoted names"]`. Wildcards, headers and paths that end on an object or list are not supported. Up to 20 columns per request; the columns are remembered per request on this computer.

**Make a column** does the same from an answer. During or after a run, click a row, open **Response** and click a value, or press Tab to reach the answer, move with the arrow keys and press Enter. Then press **Make a column**. The column shows for every row at once and is added to the saved run. Its path is the exact place, so an item of a list is named by its number, such as **Total, item 2**. Objects, whole lists, numbers with more digits than the app can keep, and values under a name that is a secret cannot be picked; the line under the answer says why. Text can still be selected and copied.

**Pick from sample** shows a response of the same request as a tree: the row on screen, else the newest saved run. Click a value to use its path. It sends nothing. A saved body that was cut at 1 MB may not be valid JSON; type the path instead.

Values are read from each live response, before the body is cut for saving, so a value past the 1 MB cut is still captured and the saved run keeps it with no stored body. Each cell records what it found: a value (string, number, true/false), JSON `null`, or one of **Not in the response**, **An object or list**, **Not JSON**, **Response too large** (over 8 MB), **No response**, **Invalid path**. Text over 2,000 characters is cut, and known secrets are masked before the cut. A capture never changes whether a call passed. **Re-run N failed** captures with the same columns as the run on screen. A column you add or change by hand after a run is for the next run.

The run explorer shows one column per capture, and both reports carry them (see Reports). A run with no columns, and runs saved before this feature, open and export exactly as before.

### Scripts in a batch

If the request has scripts they run for every row. See [Scripting](scripting.md#csv-batch-runs-in-requests-mode). In short: `rr.data` is the row, `rr.iteration` is the 0-based row number, each row starts with its own copy of the script variables, and a row fails if its script errors or one of its `rr.test` checks fails. If the pre-request script fails the row is shown as not sent.

## Exporting a batch as a script

**Export script…** (next to **Preview**) turns the batch into a short Python or Bash script that runs in a terminal without the app. The script holds the request, the run settings, and the values of the selected environment. It reads a CSV file you give it, sends one request per row, one at a time, prints a line per result, and writes a results CSV.

The panel shows the script in the app, highlighted like other code. Pick **Python** or **Bash** at the top (the app remembers your choice), then either:

- **Copy** puts the whole script on the clipboard. Paste it into a file with the name shown next to the tabs (for example `my-request-batch.py`) and run it with the command under the script.
- **Save to file…** saves it with a file dialog and then shows the command that runs it.

Both give the same script. The view updates as you change the request, the options, the environment, or the CSV, so it always matches what you would save. Long lines scroll sideways rather than wrap, and you can drag the bottom corner of the view to make it taller.

| | Python | Bash |
| --- | --- | --- |
| Needs | Python 3.8 or newer, no extra packages | bash 3.2 or newer and curl |
| macOS | `python3 my-request-batch.py data.csv` | `bash my-request-batch.sh data.csv` |
| Windows | `py my-request-batch.py data.csv` | Git Bash (comes with Git for Windows) or WSL: `bash my-request-batch.sh data.csv` |

If a CSV was loaded when you exported, its file name is the default, so the script finds it when it sits in the same folder.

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

Open a saved run from **Quick open → Batch runs**, from the earlier sends picker in the response band, or the link after a run. It shows:

- **Totals**: sent, passed, failed, total time, average, and 95th percentile response time. The sent count includes only requests that went out and shows how many selected rows were not sent.
- **Status code chips**: counts per status code (`Error` for no response, `Not sent` for rows that were not sent). Click one to filter the list.
- **The run log**: start, settings, environment, scripts, any placeholders with no value, first failure, why the run stopped, and the final count. The sent count includes recorded sends. Rows that failed during preparation still count as failures. If you stop during the final post-response script, the log says all rows were already sent.
- **Every call**, searchable by row, URL, CSV value, note or script output. Use the up and down arrow keys to move through calls. Each call shows its notes, the CSV values, the full request, the response body, and the response headers, plus a Scripts tab when scripts ran.

Each call gets plain-language **notes** when something is worth knowing: a placeholder with no value, an HTTP error and whether it counted as a failure, no response, a JSON response that does not parse, a redirect status, a body cut short, and script errors, failed `rr.test` checks, or a post-response script that did not run because no response came back.

Buttons at the top of the explorer:

- **← Back to request**
- **Load this request**: opens the request as it was when the run started, on the Batch run tab. If the tab for that request has unsaved changes or something running, it opens in a tab of its own instead.
- **Compare with…**: see [Comparing two runs](#comparing-two-runs).
- **Export HTML report**, **Export CSV report**
- **Delete**: removes the run (exported reports are not affected).

Runs are [kept for 30 days](data-and-storage.md#what-is-saved-and-where), and the newest 500 are listed. Response bodies over 1 MB are cut to 1 MB when a run is saved, and the call's notes say so.

## Comparing two runs

**Compare with…** (in the run explorer) shows what changed between this run and another saved run, for example before and after a deploy.

1. Pick the baseline in **Compare this run with**. The list holds other saved runs of the same request first (matched by request, or by method, URL and name for older runs), then runs of a different request that used the same CSV (same contents or file name). Within each group, runs over the same CSV data come first, and one of them is suggested. With no other candidate you see a message instead; run the batch again and come back.
2. Rows are matched by **row number**. If the two runs used different CSV data, or it is not known because one was saved by an older version, the first note above the results says so. Notes also appear for different row counts, a different URL, or a run that did not finish. Rows that exist in only one run are listed as **New row** or **Not in this run**.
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

Spreadsheet-safe CSV exports, including reports from Testing and Flows and exported runners, prefix formula-like text with an apostrophe. This can change literal text when the CSV is read by other tools.
