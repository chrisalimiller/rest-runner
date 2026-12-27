# Testing

Testing mode (the **Testing** tab at the top right) runs **test suites**. A suite is an ordered list of **test cases**. A case is a request plus checks. Run the suite and you get a pass/fail report for every case, with the full request and response behind each result.

## The Testing window

- **Left:** your **Suites** (with **New**, **Import** and **Export**) and your **Test runs**. When Testing has less than 800 px of width (an open Variables or Certificates panel takes 320 px from 1100 px up) this becomes a drop-down.
- **Name in the top bar:** click the suite name to switch suites. The list on the left can be hidden with **«**; this is remembered.
- **Middle:** the open suite, read as a runbook: one step per case, each with a status disc (✓ passed, ✕ failed, a number when it has not run, a grey number when skipped, a spinner while running). One case is open at a time.
- **Right:** the **Last run** panel, then live progress while a suite runs. When Testing has 1200 px of width or less it moves under the suite.
- **Top bar:** Quick open, and the environment switch. It is the one selection the whole app uses, so switching here also switches Requests, Flows and Tools that follow the app. A suite keeps the environment it started with. The run panel shows that environment during and after the run, including **No environment**. A dotted underline marks a run whose environment differs from the current app selection. The pencil is not shown here: environments are edited in Requests mode.

## Suites

- **New** (left) creates a suite. Click a suite in the list to open it.
- The suite header has its **name** and **description** (edit in place), a summary line (cases, run order, CSV, repeat, script limit), **Run settings & data**, and **Run suite** (**Stop** while running).
- In the ⋯ menu of the suite header: **Duplicate suite** and **Delete suite**. Deleting does not ask; an **Undo** toast appears for 8 seconds. Saved test runs are kept either way.
- **Used by N flows** appears in the header when flows have a Run suite step for this suite (hidden when none). Click it to list them; each opens in Flows with that step selected. A case's **⋯** menu lists the flows that have a Run case step for it the same way.
- Deleting a suite or case that flows use says so in the Undo toast ("Used by Login then data", or "Used by 2 flows"). Nothing is asked first; Undo puts it back.
- Suites are saved automatically as you edit.
- With no suite open, the page says what belongs here: checks and data-driven suites in Testing; running things in order, on a schedule or with branches in [Flows](flows.md).

## Test cases

Add cases at the bottom of the suite:

- **+ From saved request** opens a picker over your collections (including examples). Search by name, folder or URL, tick several, and add them. Each case **follows its saved request**: when you change the request in Requests, the case sends the new version. What you change in a case stays in that case. See [Where the request comes from](#where-the-request-comes-from).
- **+ Blank case** starts from an empty request, which belongs to the case.

Each case card has:

- A header with a checkbox to include or skip it in runs, its name, **Try case** (sends this one case now, with its scripts and assertions; see [Try case](#try-case)), and a collapse button.
- A **⋯** menu with **Move up**, **Move down**, **Duplicate** and **Delete case**.
- A request summary line (method, URL, "Params 1 · Bearer · Headers 3 · JSON body") and **Edit request**, which opens the same request editor as Requests mode in a dialog (params, auth, headers, body, and the request's own scripts). Changes apply to this case only. Below the summary, a line says [where the request comes from](#where-the-request-comes-from). The request's scripts run before the case's own (see [Scripting](scripting.md#when-scripts-run)).
- Tabs: **Assertions**, **Pre-request** and **Post-response**. A bullet marks scripts that have content, and the Assertions tab shows how many are enabled.
- **Runs**: whether the case runs **for every row** (the default), **once before the rows** (a setup case) or **once after the rows** (a teardown case). See [Setup and teardown cases](#setup-and-teardown-cases).
- **Retry**: how many extra tries the case gets when it fails, and how long to wait before each. See [Retrying a case](#retrying-a-case).
- **Passes on**: below the tabs, lists the variables the case's scripts set with `rr.vars.set("name", …)`, with the expression, and the last value seen.

A new case starts with one assertion, "Status code equals 200".

### Where the request comes from

The line under a case's request says what the case takes from Requests:

- **From List people. Same as the saved request.** The case sends the saved request as it is. Click the name to open it in Requests.
- **From List people. Overrides: headers, body.** The case has its own headers and body, and follows the saved request in everything else. The parts are method, URL, params, headers, body, auth, scripts and client certificate. In **Edit request** the changed tabs have a pencil, and the URL row says when the method or URL is changed.
- **This case has its own request.** It does not follow a saved request. Blank cases are like this.
- **The saved request of this case is missing.** The case fails without sending anything. Use **Choose request…** to follow another request (with **Undo**), or **Edit request** to give the case its own.

The arrow next to a changed part resets it to the saved request, and **Reset all** resets every part. Both act at once, with **Undo** in the message. Changing a part back to what the saved request has does the same. The case's name, assertions and own scripts are not touched.

When you delete a saved request, or a folder or collection with requests, the cases that follow them keep their own copy, so they send the same as before. The message says how many, and **Undo** brings the requests back and links the cases again.

A run, and **Try case**, use the saved requests as they are when it starts. Changes you make during a run apply to the next one.

### Assertions

Assertions are no-code checks in a table. Each row has an on/off checkbox, a **Check**, a **Property** (when the check needs one), a **Condition** and an **Expected** value.

| Check | Property | Conditions available |
| --- | --- | --- |
| **Status code** | | equals, does not equal, is less than, is at most, is greater than, is at least |
| **Response time (ms)** | | is less than, is at most, is greater than, is at least |
| **Response size (bytes)** | | is less than, is at most, is greater than, is at least, equals |
| **Header** | header name, e.g. `Content-Type` (any case) | equals, does not equal, contains, does not contain, exists, does not exist, matches regex |
| **Body** | | contains, does not contain, equals, matches regex |
| **JSON path** | path, e.g. `$.data[0].id` | equals, does not equal, contains, does not contain, exists, does not exist, is less than, is at most, is greater than, is at least, matches regex, is of type |

How they compare:

- **Status equals**: type an exact code (`200`) or a class (`2xx`, `4xx`, …; `does not equal` works with classes too).
- **equals** on a JSON path or header: a string value must match the text exactly. For other values the expected text is read as JSON when it parses, so `42`, `true`, `null`, `[1,2]` and `{"a":1}` compare by value (objects and arrays deeply). Otherwise it is compared as text.
- **contains**: text includes the expected text; an array has an element equal to the expected value (`3` finds the number 3 or the text "3"); an object has a key of that name.
- **does not contain** also fails when the value does not exist.
- **exists** passes when the value is present (a JSON `null` counts as present). **does not exist** passes when it is missing, such as a header the response lacks or a JSON path that leads nowhere.
- **is less than / at most / greater than / at least**: both sides are read as numbers (numeric text is fine). If either side is not a number the assertion fails with a message saying so.
- **matches regex**: a JavaScript regular expression tested against the text (a non-text JSON value is tested as its JSON text). An invalid expression fails with a message.
- **is of type**: one of `string`, `number`, `boolean`, `array`, `object`, `null`.
- **Expected** and **Property** may contain `{{placeholders}}`, filled from the environment, the CSV row, and run variables (including ones a post-response script has just set).

**JSON path syntax** (a small subset): `$.data.items[0].id`, a path without the leading `$` (`items[0].name`), bracket keys for odd names (`$["key with spaces"]`), negative indexes counted from the end (`$.items[-1]`), and `.length` for the length of an array or string (`$.items.length`). Wildcards (`[*]`) are not supported. A step that does not exist gives "missing", not an error.

On a narrow card (under 560 px) Last result moves under each Expected value instead of taking its own column.

The **Last result** column shows each assertion's outcome (✓ or ✕) and the value seen, from the last **Try case** or, if none, the latest run of the suite. A tried case names the environment it ran on at the top of its card.

## Run settings & data

**Run settings & data** (header button) opens a sheet. Settings are saved with the suite.

### Planned runs

At the top of the settings a line states what a run will do, for example **60 case runs planned (12 rows × 5 cases × 1 repeat)**, taking the CSV rows, repeat count and disabled cases into account. Setup and teardown cases are counted once. **Concurrency** is shown only for the parallel run orders.

### Run order

| Mode | What it does |
| --- | --- |
| **Sequential** | One case at a time, in order. Values set by a case carry to the next case in the same iteration. |
| **Iterations in parallel** | Several iterations (CSV rows or repeats) run at once. Inside each iteration the cases still run in order and share variables. |
| **Cases in parallel** | Iterations run one after another, but all the cases of an iteration start together. Cases cannot pass variables to each other. |

### Options

| Option | Meaning |
| --- | --- |
| **Concurrency** | The most requests in flight in the two parallel modes (1 to 50; ignored in Sequential). |
| **Delay (ms)** | A pause between cases, per worker. |
| **Repeat** | Go through the data this many times (1 to 1000). With 3 CSV rows and Repeat 2 the order is rows 1, 2, 3, 1, 2, 3. Without a CSV it runs the suite that many times. |
| **Script time limit (ms)** | Scripts that run longer are stopped and fail the case. Default 5000, minimum 100. |
| **Stop on first failed case** | No new cases start after one fails. |
| **4xx/5xx fail a case that has no status assertion** | On by default. See [how a case passes](#how-a-case-passes). |

### Data (CSV)

**Choose CSV…** attaches a CSV file to the suite. The suite then runs **once per row**, and `{{column}}` placeholders are filled from that row. The same parsing rules apply as in [batch runs](batch-runs.md#the-csv-file) (header row, delimiter detection, warnings). A preview shows the first five rows. **Replace CSV…** swaps it and **Remove** detaches it. The CSV is saved with the suite, up to 2 MB. A larger file is used for the next run but is not saved, and a notice says so.

Scripts see the current row as `rr.data` and its position as `rr.iteration`.

### Placeholders

The sheet lists every placeholder used by the enabled cases: green when a CSV column or the selected environment supplies it, red when nothing does, and plain when only a script mentions it (set with `rr.vars.set`).

A line at the bottom says what the next run will do, for example "3 cases × 4 iterations = 12 case runs".

## Running a suite

Press **Run suite**. Only one suite can run at a time, and Requests mode keeps working meanwhile. You see live progress, with each result as it lands. **Stop** ends the run early; results so far are kept, and a case whose script was still running gets no result.

### Running on production

When the selected environment has **Production environment** ticked (see [Environments](requests.md#environments)), **Run suite**, **Try case** and **Try up to here** ask first. The dialog names the action, suite or case name, and environment, and **Cancel** (which has focus) sends nothing. The run uses the environment the dialog names, even if the selection changes while it is open. Leaving Testing with the dialog open cancels it. The environment's colour alone never asks. **Confirm production requests**, in Settings under General, turns the prompt off.

### How a case passes

For each iteration, a case runs like this:

1. Request's pre-request script, then the case's pre-request script. If they fail, the request is not sent and the case fails.
2. The request is sent, with `{{placeholders}}` filled from the environment, the CSV row, and run variables.
3. If no response arrives, the case fails with a "Response received" check, and the assertions and post-response script are skipped.
4. Post-response scripts run (request's, then the case's).
5. Each enabled assertion is evaluated.
6. If **4xx/5xx fail a case…** is on and the case has no enabled Status code assertion, a check "Status is below 400" is added. A case with its own status assertion is judged by that assertion alone, so you can test that an endpoint returns 404.

A case **passes when every check passes**: its enabled assertions, every `rr.test` in the scripts, both scripts finishing without an error, and a response arriving. For a [GraphQL](graphql.md) request, a check **No GraphQL errors** is added too (unless the request is set to accept errors), because such servers answer 200 with an `errors` list. It applies even when the case has its own status assertion. A case with no checks at all passes whenever a response comes back, and its notes say so.

Each result also gets plain-language notes (placeholders that had no value, an HTTP status that was judged by the case's own assertion, and so on).

### Setup and teardown cases

A suite with a CSV runs every case once per row, so a Login case would log in again for every row. Set a case's **Runs** to **Once, before the rows** to make it a setup case instead:

- Setup cases run first, one at a time, in suite order, using the first CSV row (or no data when the suite has none). Whatever they set with `rr.vars.set` (a token, say) is where every row starts, in all three run orders, including the parallel ones.
- If a setup case fails, the rows and teardown cases are not run. The run ends as **Stopped after a failure** and its log says **Setup failed**.
- **Once, after the rows** makes a teardown case. It runs one time after all the rows, starting from the variables setup set, even when rows failed. It does not run when you press **Stop**. It does run after "Stop on first failed case" has stopped the rows, so cleanup still happens.
- Setup and teardown run once per run, not once per repeat. The planned-runs line counts them: **5 case runs planned (1 setup + 4 rows × 1 case × 1 repeat)**.
- The runbook groups the cases under **Setup · runs once before the rows**, the normal list, and **Teardown · runs once after the rows**. Dragging and Move up / Move down reorder within a group; change **Runs** to move a case to another group.
- In results they are labelled **Setup** and **Teardown** instead of an iteration number, have no CSV row, and the Grid view gives them their own row at the top and bottom. They count in the totals like any case.
- **Try up to here** runs the setup cases first, then the cases above the target in the runbook. **Try case** on a single case does not run setup.
- A flow's **Run suite** step runs a suite's setup and teardown cases too. A **Run case** step runs just that case.

Suites saved before this have no setting, which means every case runs for every row, as before.

### Retrying a case

A case's **Retry** setting tries it again when it fails, up to the number of extra tries you set, waiting a set time before each. Each try starts from the run variables the case started with, so a failed try's `rr.vars.set` calls don't leak into the next. The result is the last try. Its notes say **Passed on try 2 of 3** or **Failed all 3 tries**, and the report shows each try with its time and why it failed. It works the same as Retry on a flow's Run step. Retry is off unless you turn it on.

### Reordering cases

The numbered circle at the left of each case is its drag handle (within its Setup, normal or Teardown group). Drag it up or down, or focus it and press **Space** to pick the case up, **↑ / ↓** to move it, **Space** to drop it (**Esc** puts it back). A screen reader announces the position as it moves. **Move up** and **Move down** in the ⋯ menu do the same one step at a time.

### While a run is going

The suite header reads **Running · iteration 3 of 12** (or **Running · 2 of 5** for a single pass) and each case's disc shows a spinner with how many times it passed and failed so far, for example ✓3 ✕1. Cases cannot be edited while a run is in progress; they are read-only and the header says **Edits apply to the next run**.

### Try case

**Try case** sends one case on its own using the suite's settings, so you can build a case without running everything. It uses the first CSV row (if the suite has data) and starts with no run variables, so values that earlier cases would have set are missing. The result appears under the case ("Last try") and fills the **Last result** column. The **▾** next to Try case opens **Try up to here**: it runs the enabled cases before this one, then this one, once each, using the first CSV row. Setup cases run first when the target is below them in the runbook. Variables set by earlier cases carry forward, as in a sequential run, so a case that needs a token from a login case can be tried without running the whole suite. Disabled cases are skipped (the case you pressed it on always runs), and it stops at the first failure when the suite is set to stop on failure. Each case shows its own try result. Starting a suite run clears the try results of that suite's cases, so Last result then reflects the run.

## Reports

When a run ends it is saved (runs are kept for 30 days, scheduled and flow-started runs included, as Test runs in the sidebar, with the passed and failed counts). The **Last run** panel shows the latest run of the open suite: case runs passed (a case run is one case for one row or repeat), a pass/fail bar, iterations, checks, average time, 95th percentile, and the failures **grouped by case and check**, most frequent first, for example "Get ticket · Response time < 250 ms · 8 of 12 rows · worst 371 ms". Click a group to open the report filtered to that case and check. A case that failed without a check (a script error, or no response) appears as "Not sent", "No response" or "Failed". In the report, **Failures first** (on by default for runs that used CSV data) lists failed rows before passed ones, and a chip shows the case and check filter. **Export HTML** and **Export CSV** are in the panel.

Opening a run (from the sidebar, the panel, or Quick open) shows the full report. For a run that used a CSV file, switch **List / Grid** above the results: the grid has one row per CSV row and one column per case, each cell green or red with its status code, failures first when that is on. Click a cell to open that result.

- Totals: cases and checks passed, timing, average and 95th percentile response.
- **By test case** table. Click a case to show only its results.
- The run log: start (cases × iterations, data file), run order, environment, first failure, how it ended, final count.
- Every result, searchable by case, URL, value or check. Each shows its checks (pass or fail with the value seen), notes, variables, the request, response, headers, and script output.
- **Export HTML report** and **Export CSV report**, and **Delete run** in the ⋯ menu (no confirmation; an **Undo** toast appears for 8 seconds). Report exports always mask [secret values](requests.md#secret-values).

Both exports show a recorded script interruption as a note. Script failures still appear as errors.

The **HTML report** is a self-contained file with the same content, filters (All / Failed / Passed), search, a clickable case table, and Expand all. The **CSV report** has one line per case per iteration with these columns:

`iteration`, `csv_row`, `repeat`, `case_number`, `case`, `result`, `checks_passed`, `checks_total`, `failed_checks`, `all_checks`, `status`, `duration_ms`, `started_at`, `method`, `url`, `request_headers`, `request_body`, `response_headers`, `response_body`, `error`, `script_output`, `notes`, then a `var:<column>` column per CSV column.

Response bodies over 1 MB are cut to 1 MB in saved runs.

A run that a flow started (a **Run suite** step) is listed here too. The Test runs list and the **Last run** panel mark it "via flow Nightly regression", with a clock (⏱) when a schedule started it, and show the environment it used. The report header shows the same, with an **Open flow run** link. Its results are part of the flow run: deleting the flow run removes it here too, while deleting it here only takes it off this list. Scheduled runs are kept as long as the runs you start here. The newest 500 of both are listed.

## Scheduling a suite

Open the suite's **⋯** menu and choose **Schedule…**. REST Runner opens the flow that runs this suite on a schedule: a Schedule step wired to a Run suite step. If there is none yet it makes one named "<suite name> schedule" (Weekdays at 07:30) and **switches it off**, so nothing runs by surprise. The new schedule pins the app's selected environment at that moment; change it in the Schedule step's settings. Turn it on and pick the days and time in Flows. Choosing **Schedule…** again opens the same flow. Scheduled runs only happen while the app is open. See [Schedules](flows.md#schedules).

## Exporting suites

In the Testing sidebar, **Export** writes every suite (cases, assertions, scripts, options and saved CSV data) to one JSON file, and **Import** merges such a file: a suite with the same id is replaced, others are added. A file that is not a REST Runner test-suites file is rejected. Test runs are not included. Export their reports instead.


Regular-expression assertions run in a separate worker with a 250 ms deadline. A pattern that times out, is invalid, or cannot start its worker fails the check; subsequent checks can still run. Patterns are limited to 4,096 characters and inputs to 4 MiB of text. Flow conditions use the same protection and take the false branch on an evaluation error.
