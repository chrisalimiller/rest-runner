# Flows

A **flow** chains your saved work into one run. You build it as a list of **steps**, or place the steps on the Map and wire them together. Each step runs a test case, a whole suite or a saved request, or controls what happens next. A flow runs inside the open app, when you press **Run** or when one of its [schedules](#schedules) comes due. Run uses the app's selected environment; each schedule uses the environment pinned on its Schedule step. A run keeps the environment it started with, even if you switch while it runs.

## The flow window

Flows are in the [Library](getting-started.md#the-library), by project, and open in a tab. **+ New** and then **Flow** in the sidebar makes one. A flow with a schedule shows in the sidebar when it runs next, and the last run it skipped.

- **The flow:** the flow's name and description (edit in place), a **schedule chip** (see [Schedules](#schedules)), undo and redo buttons, a ⋯ menu with **Export**, **Duplicate** and **Delete flow**, and **Run** (**Stop** while running). The **Steps | Map** switch chooses between the [list of steps](#steps-view) and the Map. Each flow remembers your choice. On the Map are the **step bar** and the drawing of the flow.
- **Right:** on the Map, the settings of the selected step. In Steps, [what the step did](#the-panel-of-a-step). With nothing selected: anything that stops the flow from running, then the live run or the latest run.
- **Top bar:** the environment switch is the one selection the whole app uses.

Flows are saved automatically as you edit. A running flow carries on when you open something else.

## Steps view

Steps shows the flow as a list that reads like sentences, such as **Send Echo a GET with name set to {{name}}**. Steps and Map are two views of the same flow. Undo and redo work across both.

- **Add a step:** type in **What happens next?** at the end of the list. Pick a saved request, a suite or a kind of step, then press **Enter**. The **+** between two steps and **+ Add step** inside a side add a step there.
- **Change a value:** click it. The editor opens in place. The flow changes only when the value is complete and valid. **Done** or a click elsewhere keeps the change. **Esc** puts the step back.
- **More:** the ⋯ menu of a step keeps a value, sets a value, adds a check or a retry, moves or deletes the step, and wraps it in an If or a Loop. **All step settings** opens the same settings as on the Map.
- **Sides:** an If, a Parallel, a loop and a step with a failed path show their sides one under the other. A link at the end of a failed path says whether it ends there or goes on to the next step.
- **Names:** a name you gave a step on the Map shows after its sentence.
- **While the flow runs** the list shows which step is running. Nothing can be changed until it ends.

Some flows do not fit in a list, for example when two paths cross. Such a flow opens on the Map. Its Steps view is an outline you can only read, with the reason on top.

### The panel of a step

Choose a step to see what went in, what was sent and what came back in the run on screen. Before the step has run, the first part is called **What will go in**. **Send just this step** sends that one request with the values of the run, in the environment **Run** would use. It asks first on production. **Stop** gives up on a send that has no answer.

## Building a flow on the Map

- **Add a step already wired:** point at an output dot on a step (or tab to it) and click the **+** next to it. A small list opens, grouped as Run, Logic and Utility, with type-to-filter (Enter takes the first match). The new step lands 260 px to the right (lower down if that spot is taken), is wired from that output and is selected. The **+** shows on outputs that have no wire yet, and on Parallel's branches. In a new flow, the **+** next to Start is highlighted.
- **The palette** is the rail on the left of the Map, grouped Triggers (Start, Schedule), Run (Run case, Run suite, Run request), Logic (If, Parallel, Join, Loop over CSV, End row) and Utility (Wait, Set variable, Sticky note). **Click** an item to add it to the right of the selected step, wired from its first free output; with nothing selected it goes next to the last step. **Drag** it onto the Map to place it yourself.
- **Wire steps:** drag from an output dot on the right of a step to the input dot on the left of another. Dragging a new wire from an output that already has one replaces the old wire.
- **Select** a step to edit it on the right. **Delete** or **Backspace** removes the selected step or wire; so does **Delete step** in its settings. Nothing asks first; use [undo](#undo).
- **Move around:** drag the background to pan, scroll or pinch to zoom, and use the buttons at the bottom left to zoom or fit the flow. The small map at the bottom right also pans and zooms; a Map narrower than 600 px has none. Clicking a step that is partly out of view moves it into view.
- **Opening view:** a flow opens at a readable size: the whole flow when it fits at 45% zoom or more, otherwise 100% zoom with Start near the left edge and vertically centred, so the flow runs to the right into view. When the Map changes size, the view is fitted again, until you pan or zoom; after that it stays where you put it. The fit button does the same as opening, and turns refitting back on. Manual zoom goes down to 30%; below 60% each card shows just its colour and name.
- **Tidy layout** (top right of the Map) arranges the steps left to right with 80 px between columns and 40 px between rows, in the order of their wires. Start stays where it is and sticky notes move with the step they sit closest to. You can undo it.

### Undo

**Ctrl/Cmd + Z** undoes your last edit to the open flow (up to 50 steps back) and **Ctrl/Cmd + Shift + Z** (or **Ctrl + Y**) redoes it. This covers moving, adding and deleting steps and wires, notes, step settings and renames. It is off while the cursor is in a text field. The ↶ and ↷ buttons in the flow header do the same. Deleting a whole flow shows an **Undo** toast for 8 seconds instead.
- **Name:** every step has an optional name. Empty, it shows the case, suite or request it runs.
- **Sticky notes** hold free text to explain a flow. Type straight into the note; drag its top edge to move it and its corners to resize it. Notes are never run and can't be wired.

A red **!** on a step means the flow can't run until it is fixed (for example, a deleted case). A yellow one is a warning, such as a step nothing is wired to. The right-hand panel lists them; click one to jump to the step. **Run** stays off while there is an error.

## Running

Press **Run**. The right-hand panel switches to the live run even if a step was selected, and the header shows **Running · Loop row 2 of 3 · 8.1 s** (the loop part only inside a Loop over CSV) next to **Stop**. The wire the run just took animates and the step running now has a pulsing outline. A step that ran more than once shows **2 runs**; hover for the explanation. If you select a step while the flow runs, its settings are read-only until the run ends (a banner says so). The run begins at **Start** (or, in a flow with no Start and one Schedule, at the Schedule) and the step running now shows a spinner. Finished steps turn green or red, and the right-hand panel lists every step with its result, time and the wire it took. Click a step there for its notes, tries, the case and check counts, and the variables it changed. **Show in the flow** finds the step.

If the flow has warnings, **Run** says so (**Run · 1 warning**). Steps with a warning have an amber outline and a tooltip with the text. When a step is selected, the warning list is hidden behind its settings, so an amber **⚠ 1 warning** chip next to the buttons brings the list back.

Finished runs are [saved for 30 days](data-and-storage.md#what-is-saved-and-where), under **Earlier runs** of the flow and on the [Runs](getting-started.md#runs) page. Opening one shows its [report](#reports). **Open report** under the result in the right-hand panel does the same for the run you just watched.

Different flows can run at the same time (for example, a scheduled flow while you run another one by hand). The same flow runs once at a time. You can keep editing while it runs; the run uses the flow as it was when it started.

## Steps

| Step | What it does | Outputs |
| --- | --- | --- |
| **Start** | Where a run begins when you press Run. A flow has at most one. | next |
| **Schedule** | Starts the flow on a timer while the app is open. See [Schedules](#schedules). Nothing can be wired into it. | next |
| **Run case** | Runs one case from a suite, with its scripts and assertions, using that suite's run settings (for example "4xx/5xx fail the case" and the script time limit). It runs once and does not use the suite's CSV. | passed, failed |
| **Run suite** | Runs a whole suite exactly like **Run suite** does: its run order, repeat count and CSV data. It passes when every case in every iteration passes. Setup and teardown cases of the suite ([Testing](testing.md#setup-and-teardown-cases)) run too. Its report is also saved as a run of the suite, marked "via flow …". | passed, failed |
| **Run request** | Runs a saved request (or saved example) with its pre-request and post-response scripts. It passes when a response comes back, every `rr.test` in its scripts passes, and the status is below 400. Each Run request step has a **4xx/5xx counts as failed** checkbox in its settings (on by default); turn it off for a step where an error response is expected and you check it yourself. **Keep** saves values from the JSON answer as flow variables for later steps without a script, and **Set for this step** fills placeholders for that single step only (see [Keeping and setting values](#keeping-and-setting-values)). A **Checks** table under them holds no-code checks on the response, the same ones a test case has (status, header, JSON path, time, size, body); the step fails when one does, and a status code check takes over from the 4xx/5xx rule. New steps start with no checks. The **Last result** column shows what each check saw in the run on screen, and the report lists the checks like those of a Run case step. The card shows the status code of its last response and how many checks it has. | passed, failed |
| **If** | Checks a condition and goes down **true** or **false**. See [Conditions](#conditions). | true, false |
| **Parallel** | Starts every step wired to **branches** at the same time. See [Parallel and Join](#parallel-and-join). | branches (any number of wires) |
| **Join** | Waits for every branch of the Parallel before it, then continues. Fails if any branch failed. | passed, failed |
| **Loop over CSV** | Runs the steps wired to **each row** once per row of a CSV file, then continues from **done**. See [Loop over CSV](#loop-over-csv). | each row, done |
| **End row** | Inside a loop, ends the current row right here as **Skipped**, **Passed** or **Failed**, with a reason that can use `{{placeholders}}`. See "End row" below. Outside a loop it ends the whole flow the same way. | none |
| **Wait** | Pauses for a set time. **Stop** cuts it short. | next |
| **Set variable** | Sets a flow variable. The value can use `{{placeholders}}` from the environment and earlier steps. | next |

In a Run case or Run suite step's settings, **Open the suite** opens it in its tab, at that case when the step has one. In a Run request step's settings, **Open the request** opens the saved request. A suite shows the other direction: **Used by N flows** on a suite, and in a case's ⋯ menu.

Run steps point at the **live** case, suite or request, by id. They do not copy it, so editing a case changes what the flow runs. A step whose item was deleted shows a warning, and the flow won't start until it is fixed. A case follows its saved request in the same way (see [Where the request comes from](testing.md#where-the-request-comes-from)). Each run uses the items as they are when the run starts.

## Wires and order

- A run starts at **Start** and follows one wire at a time.
- Each output can have **one** wire, except a Parallel's **branches**, which takes any number. A step can receive any number of wires, so several paths can meet at the same step.
- Wires can loop back to an earlier step (for example: run a request, **If** it is not ready, **Wait**, then run it again). A flow that goes round more than 1,000 steps is stopped and marked failed, in case a loop never ends.
- The run ends when it reaches an output with nothing wired to it.

## Passing and failing

- A Run step that fails follows its **failed** wire. A step that sends a [GraphQL](graphql.md) request also fails when the response holds `errors`, unless that request accepts them.
- If nothing is wired to **failed**, the flow stops there and is marked **Failed**.
- If the failed wire was followed and the flow reaches its end, the flow is marked **Passed with handled failures** (amber). A flow is **Passed** (green) only when no Run step failed on the way. A flow with an unhandled failure is **Failed**. The report counts how many Run steps failed in every case.

> **Older flows:** Run request steps saved before the checkbox existed now fail on 4xx/5xx, because a missing setting is read as on. Turn the checkbox off on steps that relied on the old behaviour.
- **Stop** ends the run at once and marks it **Stopped**.

## Parallel and Join

Wire two or more steps from a **Parallel** step's **branches** output. They all start at once, and each branch follows its own wires.

- Each branch starts with its **own copy** of the flow variables, so branches can't see each other's changes while they run.
- Wire the end of every branch into one **Join**. The Join waits until every branch has finished, then:
  - merges the branches' variables back into the flow. When two branches set the same variable, **the branch that finished last wins**;
  - continues from **passed**, or from **failed** if any branch failed. A branch fails when one of its steps fails with nothing wired to its failed output. That stops only that branch; the others carry on.
- With no Join, the flow ends once every branch has finished, and it is marked Failed if any branch failed.
- Every branch of one Parallel must lead to the same Join. A branch can also simply end (an output with no wire) and still counts as finished.
- Parallels can be nested: a branch can contain its own Parallel and Join.
- In the run, each step inside a branch is marked with its branch number (⑂1, ⑂2, and ⑂1.2 for a branch inside branch 1).

## Loop over CSV

Load a CSV file in the Loop step's settings (it is saved with the flow). The steps wired to **each row** run once per row, one row after another.

- Columns fill `{{column}}` placeholders in those steps' requests, and scripts can read them as `rr.data.column`. A flow variable with the same name wins over a column, the same as in a suite run.
- Flow variables carry from one row to the next, and on to the steps after the loop.
- A row ends when its steps reach an output with no wire, or wire back into the Loop step.
- When every row has run, the flow continues from **done**.
- If a step fails inside the loop with nothing wired to its failed output, that row stops, and the loop goes on with the next row. After the last row, the flow stops and is marked **Failed** because a row failed. The Loop step's notes list which rows failed and why. Wire the failed output if you want a failure inside the loop handled instead.
- A **Run suite** step inside a loop still uses the suite's own CSV; the loop's columns sit underneath it.
- In the run, each step inside a loop shows its row number.

### Loop settings

Open the Loop step to change how it goes through the file:

- **Row picker.** The CSV is shown as a table with a checkbox per row, the same picker Requests uses for a batch (filters, a range slider and select-all). Only the ticked rows run, in file order. The choice is saved with the flow; with every row ticked nothing extra is saved. Row numbers in the run still count from the file, so row 5 is row 5 even when rows 1 to 4 were skipped. Loading a different file starts with every row ticked.
- **Filled from CSV.** Under the table, the Run request steps wired inside the loop are checked: which columns fill their `{{placeholders}}`, which come from the app's selected environment or from a flow variable (a Set variable step, or a script's `rr.vars.set`), which have nothing to fill them and would be sent as written, and which columns no request uses.
- **Delay between rows.** A pause in milliseconds before each row after the first (not before the first). Stop ends it early.
- **Stop at the first failed row.** After a row fails with nothing wired to handle it, the loop stops. The rest of the rows are not run, the Loop step is marked failed and its notes say how many were left.

A Run request step keeps its own **4xx/5xx counts as failed** setting; the Loop settings never change what counts as a failed row. While the flow runs, the header shows how many rows have failed so far, for example **Running · Loop row 4 of 12 · 1 failed · 8.1 s**.

**Row outcomes.** Every row that runs ends as **passed**, **failed** or **skipped**, with how long it took and, for failed and skipped rows, why:

- A row ends **skipped** when it reaches an **If** output that has nothing wired to it, inside the loop. The reason is the condition as checked, for example `Variable status eq ACTIVE: false`. This always counts as skipped, never as a failure, so skipped rows do not fail the flow, do not trigger **Stop at the first failed row** and are not in the failed count. The If step is labelled **false · skipped** in the step list.
- A row ends **failed** when a step fails with nothing wired to its failed output, as before.
- The Loop step's notes read for example `1 row passed, 1 failed, 1 skipped.` and list each failed and skipped row with its reason.
- The HTML report has a **Rows** section with a table per loop (row, result, time, reason). The CSV report gets two columns at the end, **row_result** and **row_reason**, filled on every step that ran inside a loop row. The existing columns keep their names and order.

**Capturing response values.** In the Loop's settings, **Capture response values** saves a value from a Run request step's response for every row. Each column has a name, the Run request step it comes from, and a path into the response body such as `$.data.account.status` (see [CSV batch runs](batch-runs.md#capturing-response-values) for the path rules, cell states and limits). Use **Pick from sample** to fill the editable path from a recent saved response for that step. If no usable response exists, type the path or run the flow once. The picker does not send a request. The step must be inside the loop's own rows: a step inside a Loop nested in it belongs to that inner loop, and the flow will not start until it is moved or captured there. Values come from the last time the step finished in that row, from its final try, and are read before the response is cut for the saved report. A step the row never ran (for example after an If) shows **Step skipped**. Captures never change a row's result. Parallel branches in a row share that row's columns.

**Rows view.** Once a Loop over CSV has finished, the run panel and the saved run report (**Steps / Rows** switch) can show its rows:

- Tiles for **Rows**, **Passed**, **Skipped**, **Failed**, **Elapsed** (the whole loop, delays included) and **Average** time per row.
- A filter, **All**, **Failed + skipped** or **Failed**, over a table of row, result, time and reason.
- Pick a row to see the steps it ran. Open a step to see its request and response, or **Open full report** when it made several calls. The first failed row is picked for you.
- With nested loops or several loops, the view shows the innermost loop of the step you selected in the report. Use the **Loop** list to switch to another loop.
- Runs saved before this view show rows by CSV row number only, which can be less exact for nested loops.

**End row.** Wire an **End row** step wherever a row should stop early, for example on a branch of an If. Choose **Skipped**, **Passed** or **Failed** and type a reason; `{{placeholders}}` fill from the row's CSV columns, the environment and flow variables, so `status is {{status}}` reads `status is ACTIVE`. The row's later steps do not run, and its result and reason appear in the step list, the Rows view and the reports like any other row outcome. A Failed row counts as failed (it fails the loop once every row has run, or stops it at the first one with **Stop at the first failed row**); Skipped never does. End row has no outputs. Inside a Parallel branch it ends that branch only. Outside a loop, Failed fails the flow and the other two end it as passed, and the editor warns that the step is not in a loop.

**Re-run failed rows.** When a loop has failed rows, the Rows view shows **Re-run N failed rows** (for a loop that is not nested inside another loop; skipped rows are never included). It runs the current flow again from its entry step, with that Loop going only through the rows that failed, in file order, with its other settings (delay, stop at first failure) in place. The re-run uses the same environment as **Run**, including the environment of a lone Schedule entry. If that step’s pinned environment was deleted, the re-run is blocked. Variables start empty, so nothing from the earlier run carries over. It is a new run with its own report, and its Loop step notes say it was a re-run. The button is off while the flow is running.

A flows file that uses these settings or an End row step is saved as file version 3 (a workspace file with them as version 6) and needs this app or newer; files from flows that do not use them stay readable by older versions.

## Retry

Every Run step has a **Retry** setting (a test case in [Testing](testing.md#retrying-a-case) has the same one, and the two add up if both are on): try again up to N times, waiting a set time before each new try. The step passes as soon as one try passes, and fails if every try fails. Each try starts from the flow variables as they were when the step began, so a failed try's `rr.vars.set` calls don't leak into the next try. The report lists every try with its time and why it failed.

## Flow variables

Each flow run has one set of **flow variables**, which starts empty.

- A **Run request** step can **Keep** values from its JSON answer as flow variables, and **Set for this step** to fill placeholders for that request only, with no script needed (see below).
- A value a script sets with `rr.vars.set()` is visible to every later step, the same way cases share variables inside a suite run. Read it with `{{name}}` or `rr.vars.get("name")`.
- **Set variable** steps write to the same set.
- The selected environment sits underneath: a flow variable with the same name as an environment variable wins.
- Parallel branches and loop rows: see [Parallel and Join](#parallel-and-join) and [Loop over CSV](#loop-over-csv).
- **Run suite** starts every iteration (CSV row or repeat) from the current flow variables. When the suite finishes, the variables of the iteration that finished last carry on to later steps. In the "cases in parallel" run order, cases can't pass variables to each other or back to the flow.

### Keeping and setting values

Open a **Run request** step's settings to pass values between steps as data instead of writing a script:

- **Keep** (up to 20 per step) reads scalar values (text, numbers or booleans) from the step's live JSON answer by path (such as `$.json.city`) and saves them as flow variables for later steps. Values are kept at full length without cutting.
  - Press **Choose from answer** to open the shared value picker on the last saved answer for that step (point or use arrow keys and Enter to pick a value). When the step has no saved answer yet, settings say why and you can type a path directly.
  - Every kept value is checked inside each try after the request and its checks pass, and all kept values are applied together. If any path is missing, `null`, an object or a list, a whole number too large to keep exactly (beyond 9,007,199,254,740,991), or the answer is not JSON, that try fails naming the missing value (for example `city is not in the answer`), and none of that try's kept values is set. As after a failed check, what the request's scripts set or removed stays. Any configured retries run again, each from the same variables as the first try.
  - Keeping a variable name that nothing in the flow uses shows a warning hint rather than blocking the run. Empty names, names with `{` or `}` (and `__proto__`), duplicate names on the same step, and invalid paths block the run.
  - Known secrets kept as variables are passed unmasked to later steps so requests work, and are masked in saved runs, logs, reports and exports. A value returned by a server that was never saved as a secret environment variable is masked in saved runs once a later step sends it in a credential header or secret query parameter (8 characters or longer); otherwise it is stored as returned.
- **Set for this step** (up to 20 per step) sets placeholder values for that one request only. Names suggest the placeholders the request uses; values can contain `{{variables}}` with suggestions from kept variables, Set variable steps, scripts, enclosing loop columns and the environment.
  - Values set for a step never leak to later steps, and never overwrite an existing flow variable after the step ends. Only variables that the request's own scripts explicitly set or unset carry on.
- **Reports and exports.** The step's details in the run panel, the saved report, and HTML and CSV exports list what the step kept (for example `Kept json.city as {{name}}: London`), what was set for it, and which value was missing when a step failed.

## Conditions

An **If** step checks one condition, built like an assertion:

| Check | Reads |
| --- | --- |
| **Last step result** | `passed` or `failed`, for the last Run step |
| **Variable** | A flow variable by name (or an environment variable) |
| **Status code, Response time, Response size, Header, Body, JSON path** | The response of the last Run step that got one. For **Run suite**, that is the last case to finish |

Expected values can use `{{placeholders}}`. When there is nothing to check yet (no Run step has run, or no response came back), the condition counts as **false**, and the report says why.

## Reports

Every step is recorded in order with its status, time, the output it took, and the flow variables before and after. Each Run step keeps the full suite or case report of its last try, the same report a suite shows.

Open a run from **Earlier runs** or from Runs (or **Open report** after a run) to see:

- **Summary:** passed, failed or stopped, why, how many steps ran, Run steps passed and failed, the total time, the environment, and what started it (the Run button, or which schedule).
- **Run log:** every message from the run, with times.
- **Steps:** one line per step in the order they started, with the Parallel branch or CSV row where it ran. **Failed** shows only the failed steps. Click a step for its notes, tries and variables.
- **Open full report** on a Run step opens its whole test report, with every case, check, request and response. **← Back to the flow run** returns.
- **Show in the flow** shows the flow **as it was when it ran**, read-only, with each step's result. **Back to editing** returns to the flow.
- **Export HTML report** saves one file you can open in any browser: the summary, the run log, every step, and each Run step's full test report inside it. It has a search box and a "failed only" filter, and needs no internet.
- **Export captured values CSV** (shown only when a loop captured values) saves one line per row of each loop execution: `loop_run`, `loop_name`, `branch`, `outer_row`, `row`, `row_result`, `row_reason`, then `<name>` and `<name> status` for each column. JSON null is a blank value with status `null`. The step CSV below is unchanged. The HTML report's Rows tables and the Rows view carry the same columns.
- **Export CSV report** saves one line per step, plus one line per case result inside each Run step (the step's columns repeat on those lines, so the file filters well in Excel).
- **Delete run** (in the ⋯ menu) removes the saved run, and with it the results of the suites it ran. It does not ask; an **Undo** toast appears for 8 seconds. Exported files are not affected. Reports always mask [secret values](requests.md#secret-values).

## Schedules

A **Schedule** step starts the flow by itself, while REST Runner is open. Add one from the step bar and wire its **next** to the first step, just like Start. A flow can have Start and Schedule steps side by side, and more than one Schedule.

In its settings, pick:

- **Every N minutes**, counted from midnight: every 15 minutes means :00, :15, :30 and :45.
- **Every day** at a time.
- **On chosen days** at a time, for example Monday to Friday at 07:30.

The flow's header shows the first schedule as a chip, for example **⏱ Daily at 09:00 · next 09:00**, with an on/off switch, so you can pause it without selecting the step. Untick **Run on this schedule** (or use the switch) to pause it without deleting it; the step shows **off**. Times are the computer's local time, written in the system's clock format (`09:00 AM` or `09:00`).
**Environment.** Each Schedule step pins its own environment, picked in its settings (**No environment** is allowed). A new Schedule step starts with the app's selected environment at the moment you add it, and keeps it when you switch environments later, so a nightly run keeps hitting the environment you meant. The chip shows it with its colour, for example **⏱ Mon, Tue, Wed, Thu, Fri at 07:30 · Local**, and the flow list names it under **Next**. The run panel shows the environment during and after the run, and the saved report includes it. A dotted underline marks a run whose environment differs from the current app selection. Older runs without a recorded environment omit the label. The **Run** button uses the app's environment, except on a flow that starts from its Schedule step, where it uses that step's. To have a schedule follow the app instead, choose **Use the app's environment** in its settings; it then shows **App environment** and runs wherever the app points when it comes due. Schedules saved by an older version that followed the Flows switch are pinned to the environment the switch showed when you [upgrade](data-and-storage.md). If a pinned environment is deleted, the Schedule step shows an error until you pick another, and its runs are skipped, with that reason noted.

- A run that came due **while the app was closed** is skipped. It does not run when you open the app.
- A run that comes due **while the same flow is still running** is skipped.
- A run that comes due while the flow **has an error to fix** (for example a deleted case or a deleted environment) is skipped.

Each skip is noted in the Schedule step's settings and at the flow in the sidebar, with the reason. The step's settings also show the next run and the last one. A scheduled run is saved like any other, marked with a ⏱ and **Scheduled · Daily at 09:00** in the list and in the report header.

### Running on production

A run you start yourself asks first when its environment has **Production environment** ticked (see [Environments](requests.md#environments)): **Run**, **Run** on a flow that starts from its Schedule step (checked against that step's environment), and **Re-run failed rows**. It asks once, at the start, however many steps or suites the flow runs. The dialog names the action, flow name, and environment, and **Cancel** (which has focus) sends nothing. The run uses the environment the dialog names, even if the selection changes while it is open. Leaving Flows with the dialog open cancels it. If a schedule has started the same flow and it is still running when you confirm, nothing new starts and the app says so.

**Scheduled runs never ask.** A run started by the timer goes ahead on production without a prompt, so it cannot sit waiting while you are away. **Confirm production requests**, in Settings under General, turns the prompt off.

## Export and import

**Export** in the Flows list saves every flow to one JSON file; **Export** above the flow saves only the open flow. The file also carries the suites and saved requests the flows run, so it works on another computer.

**Import** reads such a file. A flow, suite or saved request with the same id as one you have replaces it; everything else is added. Saved requests go back into a collection and folders with the same names, made if they are missing. A saved request that only a test case in the file uses stays as it is here, and the case keeps what is different. The message after the import says how many of each were added and updated, and how many requests stay as they are. Imported schedules are turned off, including when an existing flow is replaced. A flow with captured values is written as file version 4, and one with linked test cases or Run request keeps or takes is written as file version 5, which older app versions cannot import. Review the flow, then enable each schedule locally. A schedule keeps the environment it pinned; if no environment with that id exists on this computer, the step shows an error until you pick a local one. Schedule history is not in the file.

## Quick open

Quick open (**Ctrl + K** or **⌘ K**) finds flows and flow runs too. A flow opens as Steps or on the Map, as you last left it; a flow run opens in Runs.
