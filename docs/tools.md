# Tools

A **tool** is a small lookup page built from your saved requests. You type an ID, press **Look up**, and see the answers from several requests side by side, each block filling in as its request finishes. Typical uses: "Subscriber 360" (profile, account, usage, invoices, plan and devices for one subscriber) or "Order status".

Open it with the **Tools** tab in the status bar along the bottom of the window (`Mod + 4`).

## What a tool is made of

- **Inputs:** the fields you fill in, such as `subscriberId`. An input is a text box, a drop-down, a number, a date, a date range, a switch, or a drop-down filled from another request (see [Inputs and derived values](#inputs-and-derived-values)), and can have a default that is used when the field is left empty.
- **Derived values:** values worked out before the requests are sent, such as "7 days ago", used like an input.
- **Calls:** saved requests (or examples) the tool runs. A call has its own name, so the same saved request can appear twice, filled in differently. Calls are not copies: edit the request in Requests and the tool uses the new version.
- **Blocks:** the answers laid out on the page. Block types are **Input**, **Fields** (label and value pairs), **Table**, **Chart** (a line, bar, area or sparkline of a list, or of a value's kept history), **Number**, **Status** (a coloured badge), **JSON**, **Text**, **Image**, **Note** and **Action** (a button). Blocks sit on a 12-column grid (1/4, 1/3, 1/2, 2/3, 3/4 or full width) and can be grouped into collapsible sections or tabs (see [Layout](#layout)).

## Make a tool from a request

The quickest way to a working page: start from one saved request instead of an empty tool.

- **Make a tool from this request** is in the row menu of a saved request in the Requests sidebar (right-click, or the row's ⋯ button). **Start from a request** is on an empty tool page (a tool with no request and no block, in Build, and the Tools page when no tool is open); it opens the same request picker as **Add request**.
- The new tool is named after the request, and the request is its one call. Each `{{placeholder}}` in the request that no variable of the active environment answers becomes a text input of the same name (**orderId** is labelled "Order id"), mapped to that placeholder. A placeholder the environment answers stays an environment value. The new tool follows the app's environment. A request that is a write request (POST, PUT, PATCH, DELETE) gets an **Action** button instead, which is never sent from Build.
- If the request needs no inputs, **Run with sample** runs at once. Otherwise the tool opens in Build with the cursor in the first input and a line that says what to type and to press **Run with sample**.
- When the sample answers, the best view that fits it (the first of the [suggested views](#build-mode)) is put on the page, already connected. A strip under the sample bar lists it with the other views that fit; click one to swap the block in place. The strip goes away once you edit the block or press **Dismiss**, and a call with no block still shows **Suggest views…** in the Calls column.
- Like **New tool**, the tool opens in Build and is a draft: it shows **Unsaved changes** until you press **Save**, and **Discard** leaves the blank tool. On an empty page the open tool is filled in, so no extra blank tool is left behind.

## Use mode

Use mode is the default when you open a tool.

- **The header** holds the tool's name, its inputs in one row with **Look up** (like the URL bar and Send), and the status beside it. An Input block is not repeated on the Use page (it stays in Build). When a tool is opened, the first input is focused (or **Look up** when there are none), unless you are typing in another field.
- **Look up** (or Enter in an input) sends the tool's lookup calls. Independent calls start together, at most 6 at a time. A call that needs a value from another call starts as soon as that call finishes. Opening a tool does not send anything: it shows its latest saved lookup, marked in an amber band "Saved lookup · 3 h ago · … · Nothing was sent", with **Look up** beside it to refresh (A tool can be set to look up when opened, see [Tool settings](#tool-settings).)
- The status beside Look up counts the calls done. The top right of the header offers **Stop** while running, **Copy all** (each call's request and answer as text) and **Save as HTML**.
- **Refresh** in the top right of the header looks up again by itself: Off, 30 s, 1 min, 5 min or 15 min (see [Refresh by itself](#refresh-by-itself)). The status beside Look up says **Updated 40 s ago** (it counts up on its own).
- Each data block has a ↻ button in its header that looks only that block up again, and a ⋯ menu: **Show raw response**, **Copy**, **Open request** (switches to Requests with the saved request open). The cards do not print the method and URL; hover the time or status in a block's header to see the request that was sent.
- **The environment** is the app's, chosen in the top bar, unless the tool is locked to one (see [Which environment a tool runs on](#which-environment-a-tool-runs-on)). Environments are edited in Requests mode. If it is marked with a colour (a production-style environment), **Look up** says **Look up on Prod** and the button gets the environment's outline.

### Which environment a tool runs on

A tool **follows the app** by default: it runs on the environment selected in the top bar, which Requests, Testing and Flows use too. A thin line says so, **Follows the app: Staging**, with **Lock to an environment**.

A **locked** tool always runs on one environment (or on **No environment**), whatever the app is on. It is marked everywhere: a full-width strip names the environment with **Change** and **Unlock**, the top bar picker is dimmed and says **Not used by this tool** (it still switches the rest of the app), the tools list shows a lock and the name, and the button reads **Look up on Staging**. **Unlock** asks first when it would change where the tool runs.

- **Deleted environment.** A tool locked to an environment that was deleted sends nothing by any route: Look up, Retry, a block's refresh, automatic refresh, look up on open, Action buttons and Run with sample. Pick another environment or unlock it.
- **Switching with answers on screen.** A run that is going keeps the environment it started with. After a switch the page says **These answers are from Staging**, and nothing adds to them: blocks have no ↻ or row choice, Action buttons are off (they stay on in a tool that has no lookups), automatic refresh pauses, and Retry runs the whole lookup on the new environment. **Look up** updates the page, and switching back restores all of these. A history chart always shows the environment the tool runs on now, and says which when the answers are from another one.
- **Variables panel.** It shows the environment the tool runs on. Picking another one there changes the lock of a locked tool, and the app's selection otherwise.
- **Tools saved before this** start locked to the environment they ran with, **No environment** included.
- **Imported tools** are never locked to an environment you do not have. A lock on one you have is kept; otherwise the tool follows the app, and the Import dialog and the tools list say so (the import on the welcome screen does not). When the Import dialog puts a tool's variables into an environment, the tool is locked to it. An older REST Runner opens the files but drops the lock, so the tool runs with no environment there.

### How a call ends (states)

There is no pass or fail; each block shows how its call ended.

| State | What you see |
| --- | --- |
| Not looked up | A quiet dash. Nothing is sent until you press Look up |
| Waiting | A grey placeholder: the call needs another call to finish first. When it needs a row you have not picked yet: "Waiting for a row in Devices" with **Go to the table** |
| Running | A moving placeholder and "Running" |
| Done, status 2xx | The block's content, with only the time in faint type in its header (`120 ms`) |
| Done, GraphQL errors | For a [GraphQL](graphql.md) request, a 200 whose response holds `errors` shows **GraphQL errors** with the messages, like an error status (unless the request accepts them). When the response also has `data`, the blocks of that call still show it (read it with paths such as `$.data.user.name`) under the messages; with `"data": null` only the messages show |
| Done, any other status | The status with the time in its header (`404 · 120 ms`), plus for 400 and above the response body and **Retry** / **Open request** |
| No response | The reason (for example "connection refused") and **Retry** |
| Skipped | Why: "Needs accountId from Subscriber" (a value is missing) or "Request missing", which also offers **Choose another request** (opens Build with that block selected) |
| Stopped | "Stopped." |
| Runs once per item | The header says `3 requests` or `1 of 3 failed`; each item has its own answer (see **Run a call for each item**) |

The button says what it reruns. **Retry** sends just that call again, when no other call reads its answer. **Run lookup again** appears when another call depends on it (or it is a pick-a-row call): the whole lookup runs again, so what depends on it is refreshed too.

### Placeholders and the order calls run

A request's `{{placeholders}}` are filled in this order, for each placeholder:

1. **An input** of the tool, when it has text (otherwise the input's default), or **a derived value**. A date range gives two: `{{name.from}}` and `{{name.to}}`.
2. **A field of another call's response**, for example `$.account.id` from the Subscriber call.
3. **A fixed value** typed in the tool.
4. Otherwise **the environment**, as in Requests.

If a placeholder is mapped to a field of another call and that field has no value, the call is skipped ("Needs accountId from Subscriber") instead of sending with the environment's value of the same name.

Calls that read from another call run after it; Build mode lists them as Input, Step 1, Step 2 and so on. If calls wait on each other in a loop, **Look up** stays off and the page says which calls; fix it in Build mode.

### Inputs and derived values

Each input has a **kind**. Whatever the kind, the value is kept as text, so saved lookups and the [history key](#trends-and-alerts) stay plain text. An empty field uses the input's default. A value that is not good for its kind stops **Look up** (the button is off and the header says why: "Days back needs a number."), the same way a loop between calls does; nothing is sent, and a refresh pauses with that sentence.

| Kind | What you fill in | Request gets | Checked |
| --- | --- | --- | --- |
| **Text** | a text box | the text | nothing |
| **Dropdown** | a fixed list of choices (one per line in Build) | the choice | nothing |
| **Number** | a number field, with optional smallest, largest and step | the number as typed (`12`, `0.5`) | a number (no `0x10`, no `Infinity`), within smallest and largest; empty is allowed. The step only sets the arrows' size. |
| **Date** | a date picker (`<input type="date">`) | `2026-12-15` | a real calendar day; empty is allowed |
| **Date range** | two date pickers, "from" and "to" | `{{name.from}}` and `{{name.to}}` | both are real days and the first is not after the second; empty is allowed, one end alone is not. `{{name}}` itself holds two values, so a mapping to it is a warning. |
| **Switch** | an on/off switch | `true` or `false`, or your own text for **on** and **off** (for example `yes` and `no`, or `1` and `0`) | on or off; with no default it starts off |
| **Dropdown from a request** | a drop-down whose choices come from another request's answer | the choice's value | see below |

**Dropdown from a request.** In Build, choose the request, the **list** in its answer (a JSON path; empty or `$` means the answer itself is the list), the **text shown** and the **value sent** (paths inside an item; with no value path the text is the value). That request runs first, like a pick: every call that reads the input waits for it. The choices appear in the header after a lookup (before that it says "Look up to load the choices"). Until you pick one, **the first choice is used**; a choice you picked is kept while it is still offered, and the first is used when it is not. Picking another one takes effect with the next **Look up** (it does not re-run just those requests). If the request fails or has no list, the calls that read the input are skipped ("Needs Account: Accounts gave no choices"). The saved lookup holds the choice that was used, so each choice has its own history. Only a request can fill it; a request cannot read an input that it fills itself (that is a loop).

**Derived values.** In **Settings → Derived values**, a name and an expression. They are worked out in order, once per lookup, after the inputs are checked and before any request is sent, so every request sees the same "today". Use them as an input: map a placeholder to the name. An expression can use:

- inputs by name (`days`), a date range's ends (`dates.from`, `dates.to`) and **earlier** derived values; not an input filled from a request;
- `+ - * /`, numbers, `"text"` and brackets, as in [Add a field](#transforms-reshape-a-list-without-a-script);
- `today()`, `daysAgo(n)` (n whole days before today; negative is later), `startOfMonth()` or `startOfMonth(date)`, and `format(date, "yyyy-MM-dd")`.

Dates are ISO text (`2026-12-15`) and today is the computer's own calendar day. `format` writes these parts of a pattern and leaves the rest as it is: `yyyy`, `yy`, `MMMM` (December), `MMM` (Dec), `MM`, `M`, `dd`, `d`; `format(today(), "d MMM yyyy")` is `15 Dec 2026`. Nothing is run as code: only these four functions exist, an unknown function is an error, and no variable can be set. A name needs letters, digits and `_`, starting with a letter, and cannot be an input's name or another derived value's name.

A derived value that cannot be worked out stops Look up and names the value ("Derived value since: days has no value…"); a typo in the expression also blocks saving the tool. Under each value Build shows what it would be with the inputs' defaults.

**History key.** The tool's input values (a range as its one text, a switch as `true` or `false`, a dropdown from a request as the choice used) are part of every kept series, as before. Derived values are **not**: they change with the day, and a series that changed key every morning could never show a trend.

### Response paths, and why a value is empty

Every place a tool reads a value from a call (Fields, Number, Status, JSON and Table blocks, per-item columns, a `{{placeholder}}` filled from another call's field, and the value a "First where…" rule compares with) takes the same kind of path:

| Path | Reads |
| --- | --- |
| `$.account.id`, `items[0].name`, `$.items.length` | The body: JSON as before, and CSV and XML read as data (see [CSV, XML, text and images](#csv-xml-text-and-images)) |
| `@status` | The HTTP status code of the response (`200`) |
| `@duration` | How long the request took, in milliseconds (also for a request that failed) |
| `@header.<name>` | A response header, name in any case: `@header.x-total-count`, `@header.ETag`. A header sent more than once is joined with `, ` |

`@` paths read the response itself, so they work when the body is not JSON, and they ignore any list the field sits in. Only these three are special; any other path that starts with `@`, such as the JSON-LD key `@id`, reads the JSON key of that name (`$["@id"]` reaches it too). Use them for "rate limit left", "ETag changed", a latency tile, or to pass a `Location` header or a cursor to the next call. If the header is not in the response, a placeholder mapped to it skips its call like any other missing value. In Build mode, the Fields step of the Connect dialog (and **Pick from sample** under a value) lists **Response details** under the sample: `@status`, `@duration` and every header of the sample response, to click like any other field.

When a block cannot read its value it says why instead of a bare dash. A dash alone now means the value was found and is empty (`null` or `""`).

| What happened | What the block says |
| --- | --- |
| The body is not data | "Response is HTML, not JSON" (or text, binary data); "Response body is empty" for no body. The kind comes from Content-Type, else from the start of the body |
| A CSV or XML body cannot be read | "Response is XML that cannot be read (line 3: expected &lt;/b&gt;, found &lt;/c&gt;)", "Response is CSV that cannot be read (a quoted value is never closed)" |
| A Text or Image block has nothing to show | "Nothing in the response matches …", "The pattern cannot be used: …", "Pattern took too long and was stopped", "Response is binary data, not text", "Response is application/json, not an image", "The image was not kept with this lookup" |
| The path stops early | `No field "total" in the response`, or `No field "city" in $.customer`, or `No item [3] in $.customer.devices` (the first missing step) |
| The header is not there | `No "etag" header in the response` |
| A list cannot give its item | The list's own reason ("Customer has no devices", "No row picked in Devices") |
| A table has no list to read rows from | "No list in the response to show as rows" (an empty list still reads "No rows.") |
| The request did not answer | "Request failed: connection refused", "Request was skipped" (with its reason) or "Not looked up yet" |
| A path cannot be read at all | The path error, such as a path that is not valid |

Save as HTML shows the same reasons. Table cells that come from a per-item request still show a dash when they have no value; `@` paths work in them.

### CSV, XML, text and images

A body that is not JSON is still data when it is CSV or XML: every block, list, per-item column and `{{placeholder}}` reads it with the same paths, and the Connect dialog shows it as a sample to click. Cells, text and attribute values stay text (`"02134"` keeps its zero); a Number block formats them like any number.

**CSV** (Content-Type `text/csv`, `application/csv` or `text/tab-separated-values`) is a list with one item per row, keyed by the header row: `$[0].name`, `$.length`, or a Table block on the whole response. A Table with no list chosen shows the response when it is a list, else its first list one key down or two (`<orders><order/><order/></orders>` fills a table with no setting, as does GraphQL's `data.items`). Quoted cells may hold the delimiter, line breaks and `""` for a quote. The delimiter is tab for TSV, else whichever of `,` `;` tab `|` the header line uses most (blank lines above it do not count). Header names are trimmed; an empty one is named `column2` (its position), a repeated one `id_2` (and never a name another column already has). A short row is filled with empty cells, and cells beyond the header are left out. With `header=absent` in the Content-Type, each row is a list of cells instead: `$[0][1]`. A quote that is never closed makes the body unreadable. Batch files use the same reader, and warn about an unclosed quote.

**XML** (an `…/xml` or `…+xml` Content-Type, or a body that starts like XML) maps to a value like this:

| XML | Value | Path |
| --- | --- | --- |
| `<user><name>Ada</name></user>` | `{ "user": { "name": "Ada" } }` | `$.user.name` |
| `<order id="7">…</order>` | attributes are `@` keys: `{ "@id": "7", … }` | `$.order.@id` |
| `<total currency="EUR">9.50</total>` | text beside attributes or children is `#text` | `$.total.#text` |
| two or more `<order>` in one parent | a list, in document order | `$.orders.order[1]` |
| one `<order>` | the value itself, not a list of one | `$.orders.order` |
| `<soap:Body>`, `xsi:type="x"` | the prefix is dropped; `xmlns` declarations are left out | `$.Envelope.Body`, `@type` |
| `<a/>`, `<a></a>` | `""` | |

Text is trimmed. CDATA is kept as written; `&lt; &gt; &amp; &quot; &apos;` and character references are decoded; an entity only a DTD defines stays as written (nothing is fetched or expanded). Comments, processing instructions and the DOCTYPE are skipped (a `>` inside the DOCTYPE's quotes or comments does not end it). A document that is not well-formed is unreadable, with its line: elements nested more than 200 deep, an attribute given twice, a `<` inside an attribute value, and a character reference to nothing (`&#0;`, half of a surrogate pair). An element that may repeat is a list only when it does, so a table on a list of orders says "Orders is not a list in this response" when the response holds one order. Dropping prefixes keeps paths the same whatever prefix a server picks; two elements with the same name in different namespaces under one parent share one key.

A body that cannot be read says why (see the table above), with the line for XML.

**Text block.** Shows the call's body as text: JSON, XML and HTML as their source, always escaped, never as a live page. **Pattern** (optional, in the last step of Connect) is a regular expression, matched line by line (`^` and `$` mark a line): the block shows its first match, or the part in its first `( )` when it has one, for example `Order (\d+) shipped`. It is saved as typed, spaces included. The step shows what the pattern finds in the sample, a moment after you stop typing. The pattern runs in the background and is stopped after 1 second, so one that backtracks forever (such as `^(\w+\s?)+$` on a long line) cannot freeze the app: the block says "Pattern took too long and was stopped". A response over 4 MB is not searched ("The response or the pattern is too large to search"); with no pattern the whole text still shows. Save as HTML searches the same way.

**Image block.** Shows a response whose Content-Type is `image/…` (PNG, JPEG, GIF, WebP, SVG and so on), or one sent as `application/octet-stream` whose first bytes are a PNG, JPEG, GIF or WebP, scaled to fit the block. An SVG is shown as an image, so its scripts never run. Save as HTML puts the image in the page.

The desktop app now keeps the exact bytes of a body that is not text (an image, audio, a zip, a PDF, a Latin-1 page) beside its text, so images arrive intact. A body counts as not text when its Content-Type is binary (`image/…`, `audio/…`, `video/…`, `font/…`, `application/octet-stream`, `pdf`, `zip` and similar; never `+xml` or `+json`, so SVG stays text), when it starts like a PNG, JPEG, GIF or WebP (a tiny GIF is valid UTF-8), or when it is not valid UTF-8. Everywhere else (Requests, batch, Testing, Flows, scripts, reports) still sees the same text as before. Requests history and saved runs keep text only; a saved tool lookup keeps an image as its bytes alone, rebuilding the text when it is opened, so an image up to about 750 KB is kept (the 1 MB body limit counts the base64 text); a larger one says "The image was not kept with this lookup" when the lookup is opened again.

### Pick a row

When a call's response is a list (for example "the subscriber's devices"), tick **Ask me to pick a row** in Build mode. In Use mode the table block's rows are a radio group: click a row, or move with the arrow keys (Home and End too) and press Enter or Space. The calls that need a field of the chosen row wait until you pick, and say "Waiting for a row in …" with a link that scrolls to the table; calls that do not need it carry on. **Use none** (one button under the table) skips them. The chosen row is highlighted afterwards, and you can choose a different one: only the calls that read from that row run again, and the rest of the page stays as it is. Without a table block for that call, the first row is used.

### Picking in a list (Use mode)

A table block set to one list of a call (a list whose rule is **ask**, or that a value reads with the ask rule) is that list's radio group, the same as for **Ask me to pick a row**: click a row, or move with the arrow keys (Home and End too) and press Enter or Space. A call can have several such lists and they are asked at once, each in its own table. A value that reads the list shows "Waiting for a row in Devices" with **Go to the table** (the list's name, not the call's) until you pick; calls that read a different list carry on. **Use none** under a table skips what reads that list. A list of one item is picked for you, and a list with no table block uses its first item.

After the lookup you can click another row in a list's table: only the calls that read that list (or a list inside it) run again, and the rest of the page stays as it is. A different row in a list that holds other lists (the services that hold features) clears the picks inside it, so you pick those again. Picking again does not change the saved lookup.

Looking up again with the same inputs keeps your picks: if a row with the same label (the list's label path) comes back, it is picked again without asking. With other inputs, or when the row is gone, you are asked again.

A table on an empty list says "No devices". Everything else a Table block does with many rows is in **Big tables**, below; none of it changes which row is picked.

### Big tables

- **Sort.** Click a column heading to sort ascending, again for descending, a third time to go back to the order of the response. The sorted heading shows ▲ or ▼ and carries `aria-sort`. Numbers (and text that reads as a plain number, like `"1200"`) sort by value, dates (ISO text such as `2024-03-05` or `2024-03-05T08:00:00Z`, and any column formatted as Date) by time, and other text without regard to case, with `item 2` before `item 10`. Empty cells stay last either way. Equal cells keep their response order.
- **Filter.** A table with more than 10 rows has a **Filter rows** box (on a list, on a pick-a-row call, or on the whole response). It looks at every row, as shown.
- **Windows.** At most 100 rows are drawn. Under them, **Show 100 more (N left)** adds the next 100 (the last press says how many remain). Filter and sort apply to all rows first and the window is cut from the result, so a filtered or sorted table starts at its first 100. Changing the sort or the filter text goes back to the first 100.
- **Lists in a Fields block** work the same way: the first rows (**Rows shown**, 5 to start) and then **Show 100 more (N left)** where it used to say "and N more".
- **Copy as CSV / Copy as TSV** (in the block's ⋯ menu) copy the headings and **every** row that matches the filter, in the order on screen, not only the 100 drawn. Cells are copied as shown (a formatted number keeps its grouping), a dash is copied empty, and a value with the separator, a quote or a line break is quoted.
- **Sticky headings.** The headings stay at the top while the rows scroll inside the block (up to 70% of the window height).
- The sort, the filter text and the window belong to the block on screen. They stay when you run the lookup again and are never saved with the tool. **Save as HTML** is not affected: it keeps every row in response order.

Recent lookups remember the picks: opening one marks the picked row in each table. **Copy all** adds a line under each call that has them (`Picked Devices: iPhone 15; Services: Mobile`), and **Save as HTML** marks the picked row in each list's table.

### Formats and colour rules

A field, table column or Number block shows its value in one of these formats (the Format menu of the Labels step and of the pencil popover). A value that does not fit the format is shown as it came, and nothing there shows a dash.

| Format | Shows | Example |
|---|---|---|
| Text, Number, Money, Date, Yes / no | as before | |
| Percent | a value from -1 to 1 is a fraction and is multiplied by 100; a larger one is already a percent. So `1` reads 100%, not 1%. One decimal at most. | `0.42` and `42` both read 42% |
| File size | bytes, in 1024s: B, KB, MB, GB, TB. One decimal at most. | `1536` reads 1.5 KB |
| Duration | milliseconds: ms, then seconds with one decimal, then the two largest of d, h, min, s | `1234` reads 1.2 s, `180000` reads 3 min, `200000` reads 3 min 20 s |
| Time ago | a date (ISO text, or a Unix time in seconds or milliseconds) counted from now: just now within a minute, then min, h, days, mo, y, rounded down | 3 h ago, in 2 days |
| Link | the address, drawn as a link when it is an `http` or `https` address; any other value (a `javascript:` address, a relative path) stays plain text | |

Time ago is worked out when the block is drawn, so it moves on the next lookup or redraw, not by itself. A table column formatted as Time ago sorts by the date, not the words. A link is an anchor with `target="_blank"` and `rel="noopener noreferrer"` (the app has no other open-URL path yet); a click on a link in a pick-a-row table does not also pick the row. A column inside a Fields block's own table can use the new formats, but it has no colour rules, and a Link there shows as text.

**Colour rules** show what needs attention at a glance. A field of a Fields block, a Table column and a Number block can each have a list of rules; a rule is *when* the value *is greater than / is at least / is less than / is at most / is / is not / contains / is empty / is not empty* a typed value, *then* a tone. The first rule that matches wins; a value no rule matches keeps its plain look.

- Rules read the value **as it came from the response**, not as it is shown: a Percent field holding `0.95` is compared as 0.95, so write the rule against 0.95.
- Numbers compare as numbers when both sides read as numbers (`9` is less than `10`); other values compare as text, so ISO dates order correctly. *is* and *is not* ignore case, and `1.0` is `1`. *contains* ignores case.
- A value that is not there (the response has no such key, or the value is null or blank) matches only *is empty*, so "is not `active`" does not flag missing data. *is empty* also matches blank text and an empty list.
- A Fields or Table value in a tone is drawn as a small pill; a Number value in a tone is coloured text. Tones use the colours of the Status badges: **Good** green, **Warning** amber, **Critical** red, **Info** blue, **Muted** grey. A link with a rule is a pill that is also a link. A Table column from a per-item call is coloured the same way; a cell that shows "Running" or "HTTP 500" is not.
- Set them in the **Colour rules** list of the Labels step (under each field) or of the pencil popover (**Add a colour rule**, then pick the comparison, type the value, pick the tone; **×** removes it). A rule still waiting for its value never matches and is dropped on Save. Status blocks keep their own colour list.

A tools file that uses a colour rule or one of the new formats is written as `version: 6`, so an older REST Runner refuses it instead of showing the values plain. A rule with an unknown comparison or tone is skipped on load, and an unknown format reads as Text.

### Charts

A **Chart** block draws a list from a call's response as a picture: a **line**, **bars**, an **area**, or a **sparkline** (a small line with no axes, for a tile). It reads the list the way a Table block does, so **Transform** steps, **Fetch every page** and a list inside a chosen item all apply before anything is drawn. With no list chosen it reads the response's first list, like a table.

- **What it plots:** one value per item for the **x axis**, and one or more numbers, each a **series** with its own label and format. ISO dates and times (and epoch numbers under the Date format) are laid out by time, with ticks on whole calendar steps (a day is a day across a clock change); numbers are laid out by value, and anything else is one category after another, in list order. A code such as `02134` stays a category unless its format is Number. Items with no x are left out, and the block says how many. A value that is not a number is a gap in that series.
- **Axes:** ticks are 1, 2 or 5 times a power of ten, in the first series' format (money, percent, file size, duration). Bars and areas always include 0; a line fits its values. A percent axis reads every tick one way: as shares when it stays within 0 to 1 (0% to 100%), as percents once it goes past 1 (0% to 2%), so it never changes meaning part way up. From 10,000 up, plain numbers are shortened (12K).
- **Colours:** series take the six chart colours in order, or one you choose for each. The colours meet 4.5:1 against the block in both the dark and the Mist light theme, and a high-contrast display draws the marks in the system text colour.
- **Stacked:** bars and areas of two or more series can be stacked.
- **Big lists:** a chart of thousands of points stays fast. A line, area or sparkline draws the first, lowest, highest and last value in each pixel column, and bars draw, for each band of points, one bar from 0 up to the highest value and down to the lowest, so a single spike or dip is never averaged away. The block says "Drawn from 10,000 points". The numbers in the tooltip and the table are always the real ones.
- **Reading it:** hover, or Tab to the chart and use ← → (Page keys move by ten, Home and End jump to the ends) to see the x and every series' value; Esc puts the tooltip away. The chart has a text summary for a screen reader, and **Show as table** lists the points, 50 at a time (a sparkline has one too). A legend names the series when there are two or more.
- **Build mode:** add one with `/chart`, or take the **Chart** card in Suggested views, offered for a list of 3 or more items with a date or position column and numbers to plot. In **Connect → Fields** click the value for the x axis, then each number to plot (click one again to take it off), and choose the chart type and whether to stack. **Labels** sets each name, format and colour. On the page, a chart in Build mode has a type menu and a **Stack the series** box. Choosing another request for the block, or removing the request, empties the picked values, since they belonged to the old answer.
- **History charts:** a Chart block can plot a stored history instead of a request's list. In Build mode, choose **History of …** in the block's **Plot** menu (the other choice is **A request's list (use Connect)**). The menu offers each Number block, and each Fields value that is one value, that has **Keep history** on (see [Trends and alerts](#trends-and-alerts)); a value read from a list item, a pick-a-row call or a Table column is not offered. The chart sends no request: it draws every reading stored for that value, oldest first, by time, as a line, bar, area or sparkline, with the same hover, keys and **Show as table**. It reads the series of the inputs the lookup on screen ran with (else what is typed now), so each subscriber has their own line. It says why when it is empty: no readings for these inputs yet, the value no longer keeps a history, or the value was removed from the tool.
- **Save as HTML:** the page holds the chart as an image that needs no script, its text summary, a legend, and a closed **Data table** of the first 500 points (it says how many more there are). A sparkline is saved small. A tool with a Chart block needs tools file version 6 or later. The stored readings are not in the file.

### Lists inside a response

A response can hold several lists at once, such as a customer's `services` and `devices`. A call can name each of them (a **list**: its path, a label for its items, and a rule for which item it hands on) and a value can say which item it reads. You set lists up in Build mode (see **Lists in Build mode** below); tools saved before this keep working exactly as they were, and nothing is converted unless you ask.

A list's rule, or the rule of one value that reads it, is one of:

- **none**: the list is only shown.
- **ask**: the row picked in the table. A list of one item is picked without asking, unless the list turns that off.
- **index**: `0` is the first item, `-1` the last, `n` the item at that position.
- **where**: the first item whose field equals (or does not equal) a value. The value is mapped like a placeholder: an input, another call's field, or fixed text. A call that supplies it runs first.
- On a value only: **all** (every item's field, joined, optionally only items that match) and **count** (how many items).

A list can sit inside another list (the features of a service): its path is read from the parent's chosen item.

A call with lists finishes as soon as its response is in. Only the calls that read a list wait for its pick, and a call that reads one list does not wait for the pick in another. When an item cannot be chosen the call is skipped with the reason: "Customer has no devices", "No service where status = active in Customer", "No row picked in Devices", "Devices is not a list in this response".

Fields and mappings with no list keep reading the whole response, as before. A call with **Ask me to pick a row** keeps working as it did; a call has either that or lists.

**Export files.** A tools file with a Refresh setting, a Chart block, a field that keeps history or has an alert, or flexible layout (explicit block widths, sections or tabs), is written as `version: 6`. A tools file with a Text or Image block, a call that fetches every page, a table with a hidden column, a list with Transform steps, or a value that reads the response itself (`@status`, `@duration`, `@header.name`, in a field, a mapping, a list or a page setting), is written as `version: 5`, and one with a saved GraphQL request (and neither block) as `version: 4`; older versions refuse them.  A tools file with a call that has a Reuse answers time is written as `version: 7`. A tools file that uses lists, or a request that runs once per item, is written as `version: 2`; a file without them stays `version: 1`. This version refuses a file with a newer version ("This file needs a newer REST Runner"). A file whose tools show a list as a table (**Table in this block**) is written as `version: 3`; this version and later read it, and 0.3.4 and earlier refuse it. Earlier versions ignore `version` and would drop the list fields on import, so update before importing a file that uses lists.

### Transforms: reshape a list without a script

A **Transform** is an ordered set of steps on a list. They run when the list's items are read, before any table, field, Number block, "each item" request, mapping or pick sees the list. So a table of failed orders, the count of them, and a request per failed order all read the same filtered list, and the row you pick in a transformed table is a row of the transformed list. Steps belong to the list (not to a block), because every reader of a list shares it. A table with no list chosen still shows the response as it is: choose or add a list in the Table block's **List** menu to transform it.

Set them up in Build mode: **Connect** → the **Fields** step → **Transform** under the list's settings (a Table block's **List**, or a field that reads a list). **+ Filter**, **+ Sort**, **+ Limit**, **+ Group** and **+ Add a field** add a step; each step can move up or down or be removed, and the order matters (limiting before filtering keeps different items than filtering first). Paths in a step are suggested from the sample as the step before it leaves it, so a Sort after a Group offers `key` and the group's numbers. Next to each step, and under the heading, the sample is counted: `42 → 7 items`. A step that cannot run says why under itself, and until it is fixed the list reads as empty with that message ("Orders: Step 2 (compute): Missing ) for the ( at position 1").

| Step | What it does |
| --- | --- |
| **Filter** (`where`) | Keeps items whose value at a path compares true: `is`, `is not`, `is more than`, `is at least`, `is less than`, `is at most`, `contains`, `has a value` (`eq ne gt gte lt lte contains exists`). Numbers compare as numbers (also numbers written as text, so `"40"` is more than `9`); other values compare as text, which orders ISO dates. `contains` ignores case. An item with no value there never matches `gt gte lt lte contains exists`; `is` with an empty value keeps items with no value, `is not` with an empty value keeps items with one. The value is fixed text. |
| **Sort** (`sort`) | Orders by the value at a path, smallest first or largest first. Numbers by value, text without regard to case with digits read as numbers (`item2` before `item10`). Items with no value go last either way. Equal items keep their order. |
| **Limit** (`limit`) | Keeps the first N items (0 or more). |
| **Group** (`group`) | One item per distinct value of a path (in the order they first appear), `{ key, … }`, with one field per number you add: `count`, `sum`, `avg`, `min`, `max` of a path. Items with no value there form one group with `key` null. Text that reads as a number is counted; anything else is left out of the number. A number with nothing to work from (`avg`, `min`, `max` of no values) is left out of the item. |
| **Add a field** (`compute`) | Adds a field to every item, worked out from its other fields (see below). |

**Counting or adding up a whole list.** A **Group** with **Group by** left empty (`by: ""`) makes **one item of the whole list**, even when the list is empty, holding only its numbers. Give the list the rule **First** and a Number block reads `count` or `sum` from it: filter to status `failed`, group with no `by` and a count named `failed`, and a Number block on `failed` shows "how many failed orders" (0 when none). To connect it, open the Number block's **Fields** step: under the sample response there is **Orders, after its steps**, the first item the steps leave (`failed`, or `key` and the numbers of each group), not the keys of the response's own items. Click `failed` there and the block reads it from an item of the list, by the list's rule. A path typed in the Fields step does the same when the response has no such key and the items of exactly one list have it after their steps; any other typed path is a plain path, read from the whole response. A Table block on the list already shows the reshaped rows. A value that reads the list with **How many** also counts the filtered items without a Group.

**Expressions.** An **Add a field** step has a name and an expression over the item's own fields:

- numbers (`1.5`), text in `"double"` or `'single'` quotes (a backslash escapes a quote), field paths (`$.price`, `price`, `$.customer.name`, `$.items[0].qty`, `$.items.length`; use `$["first-name"]` when a name has a hyphen or a space), `+ - * /`, a minus sign in front, and brackets.
- `*`, `/` and `-` work on numbers, and on text that reads as a number. `+` adds two numbers, and joins as text when either side is text (`$.first + " " + $.last`; `"#" + $.id` gives `#7`). To add numbers that arrive as text, multiply one by 1 first.
- Results are rounded to 12 significant digits, so `0.1 + 0.2` is `0.3`.
- A field an item does not have, a division by zero, or text where a number is needed gives that item **no value** for the new field (it shows "—") and never stops the others. An item that already has the field loses its old value then, not keeps it.
- Four date functions exist (`today()`, `daysAgo(n)`, `startOfMonth()`, `format(date, "yyyy-MM-dd")`; see [Derived values](#inputs-and-derived-values)); a date is ISO text, so it sorts and compares as text. Nothing is evaluated as code: no other functions, no variables, no comparisons. An expression that does not read (a missing bracket, an unknown character, more than 500 characters) fails the step with a message, not the app.

Old data stays safe: a list with no steps reads exactly as before, and tools saved before this keep working. **A tools file that uses Transform steps is written as `version: 5`** (`version: 6` when an Add a field step calls a date function, since an older app would drop the step). When a stored step is not valid (an unknown comparison or direction, a path that cannot be read, an expression that does not read, a step of an unknown kind) it is dropped on load or import and the valid steps are kept; an unknown comparison is never read as `is`. At most 20 steps per list.

### Run a call for each item

Some APIs take one id per request, so "the warranty of every device" needs one request per device. In Build mode, set a value of that request to **Each item (one request per item)** (Connect, Fill step, after clicking a field inside a list). The request then runs once for every item of that list, each time with that item's value.

- **One value per request.** A request has at most one value that runs it once per item; Build says so if a second is tried. An input or fixed text on that same value is not used. A write call cannot run once per item: Action buttons send one request.
- **Up to 25 items**, one request each. They share the limit of 6 requests at a time with the rest of the lookup. When the list is longer the table says "Ran for the first 25 of 40 devices". An empty list skips the request with "Customer has no devices". An item with no value at the path is skipped on its own and the others still go out.
- **Show the answers as columns.** In a Table block on that list, the Fields step offers **Columns from Warranty, one request per device**: click a value in the sample answer. Each cell shows that device's value; while its request is out the cell says **Running**, and if it failed the cell says **HTTP 503** or **No response** with a **Retry** that sends that one item again. A block shown on the per-item request itself lists one line per item with its status and the same Retry. The block's header says how many requests ran and how many failed (`2 of 3 failed`).
- **Other requests cannot read from a per-item request yet.** Build blocks saving with "Warranty runs once per device; other calls can't read from it yet".
- **Stop** ends the items not yet sent as Stopped.
- **History and copies.** A saved lookup keeps each item's answer. In a saved lookup, each item's body is cut at 1 MB (history in Requests cuts at 32 KB), and the bodies of one lookup together are kept under 8 MB, oldest dropped first, so 25 items cannot fill the history. **Copy all** and **Save as HTML** list one entry per item (in the page each is a closed section under the table).

Tools without this setting, saved lookups and export files are not changed by it. A tools file that uses it is written as `version: 2`, like one that uses lists.

### Refresh by itself

A tool can look itself up again while it is open in Use mode, so it works as a small live dashboard. Choose the time in **Refresh** in the Use header, or in **Tool settings → Lookups → Refresh by itself**. It is saved with the tool (`refresh: { everySeconds: 30 | 60 | 300 | 900 }`) and is off when missing.

- **When it runs.** The next run is due one interval after the last run **ended**, so runs never overlap: while a lookup, a refresh or a block's own refresh is going, nothing new starts. A tool that is not on screen (another tool, another section or Build mode is shown, or the window is minimised or in a background tab) does not refresh; when it is shown again it refreshes at once if it is overdue. A window that is visible but not focused, such as a dashboard on a second screen, keeps refreshing.
- **It only reads.** A refresh sends the tool's lookup calls, never a write call: Action buttons wait for a click. It sends the typed inputs as they are. It is not saved to Recent lookups (it would push the real ones out), and rows and list items you picked are picked again without asking (the same row for a pick-a-row call, the same label for a list).
- **It keeps the page.** The answers on screen stay while a refresh runs (blocks do not go back to loading) and are replaced together when it ends. A call that fails (no response, an error status, GraphQL errors, or a call it needs failed) keeps its earlier answer, and the header says "Could not refresh Plan. Showing the earlier values." in plain text, not as an alert. The note clears when that call refreshes. A call that was already failing shows its new answer.
- **When it pauses.** Refresh starts after the first Look up made now, so a tool that shows a saved lookup waits; turn on **Look up when the tool is opened** to start with the tool. The header says "Refresh paused" and why when: a saved lookup is on screen, nothing has been looked up yet, the run was stopped, the tool has an error that stops Look up, or an input that a lookup call needs is empty ("Fill in Account ID to keep refreshing"). Look up (or filling in the input) starts it again. Press **Look up** while a refresh runs and the lookup replaces it.
- **A block's ↻ button** runs that block's call and the calls that read from it, and leaves the rest of the page as it is, using the same single-call run as Retry. For a call that picks a row or has lists, or one that such a call reads from, it refreshes the whole lookup the quiet way described above. The button is off while something runs, and it is not shown for a saved lookup.

A tools file with a Refresh setting is written as `version: 6`; older versions refuse it. So is one with a number, date, date range, switch or dropdown-from-a-request input, or a derived value; text and dropdown inputs load unchanged, and a kind this app does not know is read as text. A setting that is not one of the four times is dropped on load or import.

### Identical calls and reusing answers

In Use mode, lookup calls that only read (GET, HEAD or OPTIONS, or a GraphQL request whose document holds queries only) and would send exactly the same request at the same time are sent once. Each call still runs its own pre- and post-request scripts. "Exactly the same" covers the method, the address, every header (so a different sign-in is a different request), the body, the tool's environment and the certificate settings. The block whose call did not send says **Shared** in its header. A write call, or a read call that POSTs something other than GraphQL, always sends.

**Reuse answers** is off unless you turn it on for a call: Build mode → **Connect** (or **Fill in…**) → the **Values** step → **Reuse an answer for this many seconds** (1 to 86400, one day; not shown for write calls). Within that time, a Look up or a timed Refresh that would send the same request shows the answer already fetched instead, and the block's header says **Reused · fetched 40 s ago** (it counts up on its own; the tooltip has the exact time). Only a successful answer (status below 400, no GraphQL errors) is kept, at most 32 answers and 32 MB in all, in memory only, and nothing is kept across a restart.

- **Always sends:** a block's ↻ button, Retry (of a call, an item, or the whole lookup) and Run with sample in Build mode. Build mode never shares or reuses anything.
- **Emptied:** an Action button (any write call) empties every kept answer, and so do editing environments in the Variables panel and any change to certificates or CA settings. Changing the response size limit or the request time limit makes earlier answers not match.
- A tools file with a Reuse answers time is written as `version: 7`; older versions refuse it.

### Trends and alerts

A number can keep a short history, so the page shows how it moves, and can tell you when it crosses a line. Both are off until you turn them on for a field.

**Keep history.** In Build mode, click the pencil on a Number block, a Fields field or a Table column and tick **Keep history** (saved as `track: true` on the field). After every whole lookup and every refresh, the value is stored with the time the lookup started; a table column stores one value per row, for its first 50 rows. Only numbers are kept (`12.5` and `"12.5"` both count; text, a missing value, null, `NaN` and flags are skipped). It is not offered for a date, Time ago, Yes / no or Link field, for a Fields field shown as a table or as joined text, or for a column from a per-item request. The response time (`@duration`) and the number of items in a list can be kept too.

- **What is stored, and what is not.** The new answers of a lookup or refresh only. A call that failed (an error status, no response, GraphQL errors, skipped) stores nothing, and a refresh that keeps an earlier answer on screen for a failed call does not store that old value again. A lookup you stopped stores nothing. A block's own ↻ button, Retry, picking another row and an Action button do not store anything. The exception is ↻ on a call that uses a list or a picked row: it refreshes the whole lookup, so it stores readings and can alert. **Keep recent lookups** being off does not stop it: the field's own switch decides.
- **What names a value** (its *series*). The block; the field's path; the list it reads and, for a count, what it counts (two counts of one list, "Failed" and "Open", are two values); the item: a Table row (by the list's label path, else its place), the item a list field reads, or the row a pick-a-row call has picked; **the tool's input values** and **the environment**. Each environment has its own history, trend, chart and alerts, so a switch never compares one environment's reading with another's. The history upgrade takes a snapshot of each tool's environment before opening the database and moves existing readings in one transaction. New readings wait for that upgrade to finish. An older REST Runner cannot read the updated history. Looking up another subscriber is reading another value, so each subscriber has a history of its own, a first reading of a subscriber never alerts, and a trend never compares one subscriber with another. The inputs go into the key as a short hash (typed text, such as a token, is not stored), taken after empty inputs are read as their default. Rows that share a label are told apart by which one they are (the second `web` is its own value), counted whether or not the row before has a number this time. Changing a field's path, or an input's name, starts a new history.
- **How long.** Nothing older than 90 days, at most 1,000 readings of a value, and at most 100 values per tool (see below). Every write removes what is over a limit across the **whole store**, not only the values it just wrote: a value the tool no longer writes (a removed field, a table row that rolled off, a tool not opened for months) is cleared by the next write of any tool. Doing it twice changes nothing.
- **Values that change every run.** A table labelled by an id that is new every refresh, or a tool looked up for a different subscriber each time, would add a value each run. A tool therefore keeps, for each environment, the values its latest run there wrote and, besides those, the ones written most recently, up to 100 values in all (or twice what the latest run wrote, when that is more, so a table of 50 rows with 3 tracked columns is never cut). The ones written longest ago go first, with all their readings. A lookup of the 101st different subscriber drops the subscriber looked up longest ago.
- **Deleting a tool** removes its readings when its Undo notice goes away (**Undo** keeps them). A notice pushed out of view by newer ones ends at once, so its delete goes ahead. A tool with the same id put back (added again, or imported) before then keeps its readings. Readings of a tool that no longer exists are also removed when the app opens and after every write, so closing the app inside the Undo time leaves nothing behind. A lookup that finishes after its tool was deleted stores nothing and raises no notice.
- **A Number block with history** shows, under the value, the change since the reading before it (`+12 (+8%) since 10:42`; `-3 since Dec 13, 09:15`; `No change since 10:42`) and a small line of its last 30 readings. The change is in the field's format (`+1.5 KB`, `+12.50`); the percent is left out when the old value was 0 or rounds to 0, and a Percent field changes in points (`+2 pts`). A change the format shows as zero (`-0.00`, `+0 ms`) reads `No change`. The trend is read against the run the answer on screen is **from**: after a refresh in which a call failed, that call's earlier answer is compared with the reading before *its* run, not with itself. A saved lookup you are viewing is compared with the reading before *that* lookup. Nothing shows until there is an earlier reading, and not in Build mode. Fields and Table values keep their history but show no trend. A single tracked Number or Fields value can be drawn over time in a Chart block (see [Charts](#charts)); a Table column's readings cannot yet.
- **If storing fails** (the database is full) the lookup is unaffected and the page just shows no trend. A chart reads a value's series through `seriesFor(toolId, metricKey, range)` in `src/lib/tools/metricsStore.ts`; `metricKey` comes from `metricKey(blockId, field, item, scope, environmentId)` in `metrics.ts`, with `scope` from `inputScope(tool, inputs)` and an environment: the one the tool runs on now for a chart, and the one the answer came from for a trend (`answerHistoryEnvironment` in `session.ts`); the inputs of a block's answer on screen are `state.stamps[callId].inputs` (see `RunStamp` in `session.ts`).

**Alert.** With history on, tick **Alert when a rule starts to match**. A **Critical** or **Warning** colour rule of that field that starts to match raises one notice. REST Runner has no system notifications, so the notice is a toast at the bottom left ("Sales on Production: Error rate is now critical (12)"); it waits while the window is hidden, and several values in one run are one toast.

- **Starts to match** means the stored reading before this run did not match that tone, and this one does (or only matched a milder one: Warning to Critical alerts, Critical to Warning does not). A value that stays Critical does not alert again; one that goes back and crosses again does. The first reading of a value (of a subscriber, for a tool with inputs) has nothing to compare with and does not alert, and a run is only reported once it has been stored. This holds for a lookup and a refresh alike. Rules are tested on the stored number.
- **Two runs at once** (two windows, or a refresh that overlaps a lookup) raise one notice between them: reading the reading before, storing the new one and removing the old ones are one database transaction, so each run is decided on what the other stored. If a newer reading is stored before the notice shows, the notice is dropped when that reading matches no Critical or Warning rule, or a worse one that raises its own notice. A Critical notice still shows when the newer reading is only a Warning, as long as the Critical reading was stored first. A session also stays busy until its run's readings are stored: it does not start another lookup or refresh, and its tool cannot be deleted, meanwhile.
- An alert needs the colour rule and the history; the popover says so when the field has no Critical or Warning rule.

A tools file with a field that keeps history or has an alert is written as `version: 6`; older versions refuse it. On load or import, `track` is dropped where it does not apply and `alert` is dropped without `track`. The same holds while you edit: changing a field to a date, Time ago, Yes / no or Link, or to a list joined into text, clears its Keep history and Alert (the pencil does not offer them there), so a plain date tool still saves as `version: 1`.

### Action buttons and the production confirm

An **Action** block is a button that runs a **write** call (a POST, PUT, PATCH or DELETE request) with the values on screen: inputs and the answers of the last lookup. Write calls never run in Look up, only from their button. After pressing it, the block shows the status and response body, or the error.

- On an environment with **Production environment** ticked, or with any **colour**, the button reads "… on Prod", and pressing it opens a confirm dialog that names the environment and shows the request's method and URL. The confirm button is outlined in the environment's colour, or red when it has none. Turning off **Confirm production requests** in Settings stops the question for the tick, not for a colour. **Cancel** is focused. If you cancel, nothing is sent and the block says **Not confirmed**.
- The block can also have **Confirm text** (set in Build mode, in the block's last step). When it has, the dialog asks on any environment and shows that text. The question and confirm button name the environment, including **No environment**. Changing the tool's environment closes the question.
- The button is off while a lookup runs or while it is sending, and it needs the values its request uses: if a lookup has not filled them in, the block says what is missing ("Needs id from Subscriber").
- An action's result stays until the next lookup starts.

### Save as HTML

**Save as HTML** (next to **Copy all**) saves the answers on screen as one self-contained web page to send to someone: the blocks in their rows, with the date, environment and inputs. It uses the same look as the HTML reports from batch runs, Testing and Flows, follows the reader's light or dark setting, and prints. Everything shown is escaped, and known secret values are masked the same way as in history and reports. Action buttons are left out of the page. If the history cannot be read within a second, the page is saved without its history charts and a notice says so.

### Variables panel

The **{x}** Variables panel in Tools shows the environment the tool runs on and the placeholders that the tool leaves to it. A tool's inputs are listed apart, as **Tool inputs**: they are typed on the page, not kept in an environment. Placeholders filled from an input, another call or a fixed value are not asked for.

## Pagination

Many APIs return a long list a page at a time. A lookup call sends one request, so blocks would see only page one. Turn on **Fetch every page** for the call and REST Runner asks for the pages one after another and puts them together as **one response**: the first page's body, with the list replaced by the items of every page. Blocks, lists, mappings, **Run a call for each item** and the raw response all read that one response as they always did.

Set it up in Build mode: **Connect** (or **Fill in…**) → the **Values** step → **Pages** (not shown for write calls, which always send once). Run with sample first: the paths below are offered as buttons from the sample response, and the sample afterwards is the merged one. Pick how the next page is asked for:

- **A link to the next page:** the response holds the next page's address. The path is a body field (`$.links.next`) or a header. `@header.link` reads a `Link` header's `rel="next"`; any other header, or a body field, holds the address itself. A relative link is read against the page it came from. When there is no link, that was the last page.
- **A cursor to send back:** the response holds a cursor (a body field or `@header.<name>`) that goes back as a query parameter, for example `after=abc`. No cursor, null or empty means the last page.
- **Page numbers:** a query parameter that counts up from **First page is** (the first request sends it too). With **Items on a full page**, a page with fewer items is the last; without it, an empty page is.
- **Offsets:** a query parameter that counts up by the page size (`0`, `25`, `50`…). A page with fewer items than the size, or none, is the last. With **Page size parameter** (say `limit`) the size is sent on every page.

**Where the list is on each page** is a JSON path (`$.data.items`); `$` means each page is itself the list. Pages must be JSON. A request that already has the page parameter in its URL or query rows has it replaced.

**Most pages to fetch** is 10 unless you set it, and never more than 50.

**What you see.**
- The block's header shows the count next to the time: `4 pages · 1.2 s`. The time is all the pages together, the status and headers are the last page's.
- Stop ends the call after the request in flight and keeps the pages already fetched.
- A page that fails (an error status, no response, or no list at the path) ends the call; everything before it is kept and a note under the header says why: `Stopped after page 3: 500`. A first page that fails is the call's answer, exactly as without pagination.
- A next link is followed only on the same site (scheme, host and port) as the page it came from, because the request's headers and sign-in go with every page. A link elsewhere ends the call with a note: `Stopped after page 2: the next link goes to another site (other.example)`.
- A link or cursor that comes back round, or the page limit, ends the call with a note too (`Stopped at the limit of 10 pages`; said only when there was more to fetch).
- Recent lookups keep the merged response and the page count, and the same 1 MB cut as any response body.

An incomplete setting (a field left empty) sends the request once. A tools file with a call that fetches every page is written as `version: 5`.

## Layout

A tool's page uses a single **12-column grid** with optional **sections** and **tabs**, so a wide chart can sit beside a narrow number and large dashboards stay easy to scan.

- **Block widths.** Each block takes an explicit width of **1/4** (3 columns), **1/3** (4), **1/2** (6), **2/3** (8), **3/4** (9) or **Full** (12), or stays **Auto** (unsized blocks share their row equally: 12, 6+6 or 4+4+4, matching earlier tools). In Build mode, drag a block's right edge to snap to a width (press **Esc** while dragging to cancel), focus the right-edge resize handle and use **←** / **→** (**Home** for 1/4, **End** for Full), press **Shift + ←** / **→** on a focused block, or choose **Wider**, **Narrower** or **Auto width** in the block's **⋯** menu. When a row exceeds 12 columns, blocks past the end wrap cleanly onto the next row.
- **Sections.** Press **Add section** in the Build page header to group rows under titled sections. Edit a section's title in place, reorder sections from its **⋯** menu, drag blocks into or across sections (or step across section boundaries with **Alt + ↑** / **↓**), and pick the target section in the bottom **Add block** bar. Deleting a section removes only the section header and keeps its blocks in visual order. Empty sections are allowed in Build mode (for laying out a page in progress) and are omitted in Use mode. In Use mode, each section collapses and remembers its open or closed state per tool in local storage.
- **Tabs.** Turn on **Tabs in Use** in the Build page header (or **Show sections as tabs in Use mode** in **Tool settings → Layout**) to display non-empty sections as tabs in Use mode. Any blocks left outside a section stay pinned above the tab bar (useful for a summary strip). The tab strip follows the ARIA tabs pattern with roving tabindex (**←** / **→** wrap around, **Home** and **End** jump to the ends). The active tab is remembered per tool and survives refreshes and reloads. Collapsing a section or switching tabs never re-runs lookups, and hidden tabs do not render their blocks.
- **Narrow widths.** In Use mode, cards wrap when a row cannot keep each card at least 220 px wide. Below 720 px of tool width, every block stacks to full width in source order and the tab strip wraps cleanly. Wide tables and raw responses can still scroll inside their own block.
- **Save as HTML, migration and file versions.** Save as HTML keeps block widths and non-empty section headings and stacks below 720 px. Existing tools without explicit widths or sections render identically without being rewritten and save byte-for-byte unchanged (`version: 1`–`5`). Only tools that use explicit widths, sections or tabs write `version: 6`. Invalid spans, empty layouts or dangling section IDs are dropped safely on load or import.

## Build mode

Switch with **Build** next to the tool name. Build edits a draft; nothing is kept until **Save**. Leaving with unsaved changes (switching tools, section or closing the window) asks to **Save**, **Discard** or keep editing.

- **Calls column (left):** the calls grouped as Input, Step 1, Step 2…, with what each call needs and gives. **Add request** opens a panel beside the column with a search box (name, folder or URL) and your saved requests and examples. Click one, or move with the arrow keys and press Enter, to add it; the panel stays open so you can add more, and shows how many times each request is already used. You can also drag a request from the panel into the Calls column. Esc closes it. Each call shows its name, its method and URL, and what it needs (tagged `input`, `step 1`, `env` or `fixed`; a value with nowhere to come from shows in red). Under **Options** on each call are a **Write call** checkbox (on by default for POST, PUT, PATCH and DELETE requests) and **Ask me to pick a row** (or a **Lists** section, see below); Options opens by itself when any of them differs from its default.
- **Lists in Build mode:** after **Run with sample**, open **Options** on a call: its **Lists** section shows the lists found in the sample response (up to three objects down, and the lists inside the items of each). Click **+ Devices (3)** to add one, or type a path under it. Each list shows its size and has a name you can change, an **Item to use** menu (**Show only**, **Ask me to pick**, **First**, **Last**, **Row number** (1 is the first row, -1 the last), **First where…** a field of the item is or is not a value from an input, fixed text or another request) and the text that names an item when choosing (guessed from the first item). Lists inside the items of a list (the features of a service) show below it. A list you are asked to pick in needs a table block to pick in; if none shows it, the list says so and **Add a table for Devices** adds one. Removing a list removes the lists inside it; anything that still reads it shows in red as "a removed list", and its lookup skips with a reason.
- **Which item a value reads:** in **Connect** (or **Fill in…**) click a value inside a list in the sample, for example `devices[0].model`. The value is taken as the field `$.model` of an item of the list Devices (the list is added for you, set to **Ask me to pick**), and the dialog asks which item: **Same as the list**, **The row I pick**, **First**, **Last**, **Row number**, **First where…**, **All, joined** (with the text between them and an optional condition) or **How many**. A breadcrumb (Customer › Devices › first where status = active › model) and a live sample value show the result, or why it cannot be read yet ("No row picked in Devices"). Typing a path such as `$.devices[0].model` still works as before and reads that fixed position. The same step appears under each field of a Fields, Number, Status or JSON block that sits in a list. For a Table block, **List** in the Fields step chooses which list the table shows; it keeps today's choice (the first list in the response) until you pick one.
- **Expandable rows:** tick **Rows expand** on a Table block (Fields step) and each row gets a ▸ button in its first cell. It opens the row to show the item's other fields as label and value pairs, and each list inside the item (such as a device's features) as a small table of up to 8 columns and 20 rows. Opening a row does not pick it; picking stays a click on the row. The button is its own tab stop, and Right and Left arrow open and close it. Save as HTML writes each such row as a closed `<details>`. Off by default, so existing tables look the same; a tools file that uses it is written as version 2.
- **Column order and hidden columns:** in the Labels step of a Table block each column has ↑ and ↓ buttons (the order of the list is the order of the columns) and a **Show this column** checkbox. A hidden column stays in the tool, with its path, heading and format, and is left out of the table, Copy as CSV and Save as HTML; an expanded row still shows its value among the item's other fields. At least one column stays shown. The setting is saved with the tool (`hidden: true` on the column), and a tools file that uses it is written as `version: 5`, so an older REST Runner refuses it instead of showing the column.
- **Lists in a Fields block:** in the Fields step of a Fields, Number or Status block, click a row of the sample that is a list (such as `servItems`) and it is added as one entry, shown as "List · 4 items" with a **Show as** menu. **Table in this block** (Fields blocks only) draws the list as a small table inside the block: tick the keys to use as columns (the first three plain keys start ticked; a column whose value is a list shows "N items"), type another path if you need one, and set **Rows shown** (5 to start; a **Show 100 more (N left)** button shows the rest, and Save as HTML keeps every row). The Labels step then has a heading and a format for each column. **Joined values** puts one key of every item on one line (with the separator between them), **How many** shows the count, **Its own Table block** adds a separate Table block on the same list next to this one, **One item's fields** opens the first item so you can click its keys, and **JSON** is the plain field. Table and Joined values both take **Only where…**. A list of records starts as Table, a list of plain values as Joined values; you can switch at any time. A tool saved before this keeps its plain list field exactly as it was and is only changed when you pick a choice for it; in Use mode such a field is drawn as a table (or joined) instead of raw JSON.
- **Use lists instead:** a call with **Ask me to pick a row** shows **Use lists instead**. It turns the pick into one list set to **Ask me to pick** and rewrites what reads that call so every value stays the same. It is only ever done when you click it, it lands in the draft, and **Discard** undoes it. A call has either lists or **Ask me to pick a row**, so the checkbox is off for a call that has lists.
- **Block page (right):** a 12-column grid with optional sections (see [Layout](#layout)). Type `/` in the bar at the bottom ("Type / to add a block") and pick a block type from the list. **Connect…** stays visible on blocks that need a source and appears on hover, focus or selection elsewhere. The **⋯** menu also appears on hover, focus or selection and holds Move left/right/up/down, Wider/Narrower/Auto width, Duplicate and Delete. Move a block by dragging its handle, from that menu, or with **Alt + arrow keys** while the block is focused; resize it by dragging its right edge, using **← / →** on its resize handle, or with **Shift + ← / →** on the block. **Connect** opens the dialog that asks which request fills the block, which value fills each placeholder, which fields to show, and the label, format and colour rules (formats: text, number, money, date, yes/no, percent, file size, duration, time ago, link). Steps move with **Back** and **Next**; **Done** appears on the last step, and once the block is valid **Save and close** is offered on earlier steps. The connected request's method and URL show once, in the step bar.
- **Suggested views:** once a call has a sample response (**Run with sample**), Connect looks at its shape and offers the three views that fit it best as cards, each with a short reason ("List of 42 orders"). One click makes the block, already connected, with its fields chosen, labelled and formatted, and closes the dialog; **Set up by hand** hides the cards and continues with the steps. A list of records (the response, or its first list up to two keys down) is a **Table** of up to 6 plain columns, `id` and name-like keys first (and, when it has 3 or more items with a date or position column and numbers to plot, also a **Chart**); one record is **Fields** with up to 8; a single number, or a total, count or balance field, is a **Number**; a `status`, `state` or `health` text is a **Status**; text and HTML are **Text**; an image is **Image**; CSV and XML read as their parsed value. Anything else offers the plain **JSON** block. Labels come from the key (`createdAt` is "Created at", `customerId` is "Customer ID"). Formats are guessed: an ISO date or a number under a date-like key is a date, a number under amount, price, total, balance or similar is money, a true/false is yes/no, and ids and counts are never money. The cards show for a block that has no fields and no title yet (when you pick the block type, the card for that type comes first), and for a call no block shows yet. A call in the Calls column that has run and has no block shows **Suggest views…**, which opens the same cards, so a request added with **Add request** or by drag gets them after its first sample run. They are not offered for write calls or calls set to **Ask me to pick a row**.
- **Deleting a block** (Delete or Backspace on the block, or **Delete** in its ⋯ menu) removes it at once and shows a toast with **Undo** for about 6 seconds. **Undo**, or Ctrl/Cmd + Z when focus is not in a text field, puts the block back in its row and place with its settings and connection. Only the last delete can be undone, and Backspace inside a field of a block never deletes the block.
- **Editing a block in place:** small changes need no Connect dialog (which stays for choosing another request, filling values and adding fields). A small pencil shows beside each field of a Fields block, each column heading of a Table block, and the value of a Number or Status block, when the pointer is over it or it has keyboard focus (Tab reaches it). It opens a popover with **Label** (**Heading** for a column), **Format** (the same formats as the Format step; not shown for a list shown as a small table, whose columns have their own), **Colour rules** (Fields, Table and Number blocks) and **Remove**. Enter, or clicking away, applies; Escape cancels; Tab stays inside the popover, and focus goes back to the pencil when it closes. **Remove** takes the field out of the block, and the last one leaves the block as "No fields picked." (a Number or Status block shows a dash). The block's **title** is edited the same way: click it, or press Enter on it, then type; an empty title shows the request's name. Pencils appear once the block shows an answer (after **Run with sample**). Every edit goes into the draft like any other Build change, so it shows as **Unsaved changes**, is kept by **Save** and dropped by **Discard**. Use mode has no pencils.
- **Run with sample** runs the lookup with the sample values typed in Build, so every block fills with a real answer and **Connect** can offer values to click. Sample runs are never saved to history, and write calls are not sent by Look up or Run with sample. Action buttons in Build can be pressed too; they use the sample answers and the same production confirm.
- On a coloured environment, **Run with sample** names the environment and uses its colour. If the environment is marked as production and **Confirm production requests** is on in Settings, REST Runner asks before sending. **Retry** and **Run lookup again** in Build ask too, on a card and on one item.
- **Settings** (button in the Build header): see below.

### Tool settings

- **About:** name and description.
- **Inputs:** name, label, kind (text, dropdown, number, date, date range, switch, or dropdown from a request, each with its own extra settings) and default. Changing the kind keeps the default only if it fits the new kind, and takes away the mappings that a date range's parts had.
- **Derived values:** see [Inputs and derived values](#inputs-and-derived-values). Renaming an input or a derived value updates the mappings and the later expressions that use it.
- **Lookups:** **Look up when the tool is opened**, **Refresh by itself** (Off, or every 30 s, 1 min, 5 min or 15 min) and **Keep recent lookups**.
- **Layout:** **Show sections as tabs in Use mode** (available once the tool has at least one section).

## History and privacy

Lookups are kept for 30 days. The **newest 20** of a tool are listed under **Recent lookups** on the left. Click one to see its answers and the inputs it was made with. Below 1100 px, switch tools from the title in the top bar and open **Recent** there for saved lookups, **Keep recent lookups**, or **Clear history**, which also removes the ones the list does not show. Lookups are stored on your computer in the same database as all saved runs. Response bodies are cut at 1 MB and secret environment values are masked with the same rules as other saved runs; the request is stored without its headers, so credentials do not end up in history.

- **Clear history** removes all of the open tool's saved lookups. A toast says "Removed N saved lookups" with **Undo**; the lookups are deleted for good when it goes away.
- **Keep recent lookups** off is the keep-nothing switch (the sidebar says "Off: lookups aren't kept" under it): the tool stores no lookups, and the ones it has are removed once the Undo toast goes away. **Undo** restores them and turns the switch back on. The answers on screen are still there until you leave the tool.
- Deleting a tool removes its lookups, and the readings kept by [Keep history](#trends-and-alerts), when the Undo toast goes away, unless a tool with that id is back by then. A toast pushed out by newer ones ends at once. **Clear history** and **Keep recent lookups** off leave those readings alone.

## Export and import

- **Export** (in the Tools sidebar or compact title bar for all tools, or **Export tool** in the tool's ⋯ menu) writes a `.json` file with the saved tools **and the saved requests they use**, together with the collection and folder they sat in. Unsaved Build changes are not in the file.
- **Import** reads such a file. A tool or saved request with the same id **replaces** the one you have; everything else is added, and requests go back into a collection and folder with the same names (made if missing). A toast stays up for a minute (or until dismissed) and says what changed, such as "Added 2 tools and 5 requests; updated 1 tool (Billing)"; replaced tools are named when there are three or fewer. You can reach Import with the keyboard in the Tools sidebar or compact title bar, and in the Flows and Testing sidebars. Unsaved Build edits of a tool that was replaced are discarded, since they were made against the old version. Imports are checked, and anything that cannot be read as a tool is skipped.
- **Export workspace…** includes tools (a workspace whose tools use lists is marked `toolsVersion` 2 or 3, one with a Text or Image block, a paginated call, a hidden table column or a list with Transform steps `toolsVersion` 5, one with a colour rule, a newer format, a Refresh setting, a Chart block, a field that keeps history or has an alert, an input of a kind other than text or dropdown, a derived value, or flexible layout (block widths, sections, or tabs) `toolsVersion` 6, one with a Reuse answers time `toolsVersion` 7, and an older REST Runner refuses it with "This file needs a newer REST Runner" instead of dropping the list fields), and importing a workspace file in the Import dialog lists its tools, and you choose which to bring in and what to do when a name already exists. Older workspace files without tools leave your tools alone.

### Sharing a tool (share bundle)

An exported tools file is a portable copy of the tool's configuration: the tool definition (its saved layout, block widths, sections and tabs, number, date, range, switch and from-a-call dropdown inputs, and derived values), the saved requests its calls use, the **names** of the environment variables the requests need, and optionally sample answers. It never carries a secret value.

- **Required variables.** The file lists every `{{name}}` the requests use that the tool does not fill itself (not an input, a derived value, a page variable, or a mapped field or fixed value), with the calls that use it and whether any of your environments keeps a variable of that name secret. Only names go in. A file that lists variables or carries sample answers is written as `version: 6`.
- **Sample answers.** **Export with sample answers** in the tool's ⋯ menu also writes the last successful (2xx) answer of each call, from the tool's saved lookups. Cookies, `Authorization` and API-key headers, the request that was sent (it holds your addresses) and raw bytes are left out; the app's own redaction masks your stored secret values in what remains. REST Runner skips images, answers over 256 KB, and JSON answers with recognized credential fields such as access tokens or passwords. Samples also require saved requests. REST Runner skips samples when a tool supplies authentication values from an input, a fixed mapping, or another call. The export notice reports omitted answers.
- **Import.** Choosing a tools file that lists variables or has samples (**Import** in the Tools sidebar or compact title bar) opens the Import dialog on it. For each tool it shows "This tool needs …", lets you pick an environment, make a new one, or import the tool as it is, shows which variables that environment already has, and takes a value for each missing one. A blank value is not added; a value for a secret variable goes in as a secret variable, so saving the environment sends it to the keychain. Samples become the tool's saved lookup, labelled as a sample from the file, so its blocks have something to show before the first real lookup; they are not kept when the tool keeps no history. Importing a plain tools file with no needs or samples works as before.
- **What's in the file.** The export carries the tool configuration, its saved requests, and any requested sample answers. Metric readings, other recent lookups, and environment values stay on your computer.
- **What survives.** Layout, widths, sections, tabs, inputs, derived values and the other version 6 fields are read back as exported; invalid parts are dropped as on any import.

## Used by tools

In Requests, a saved request that tools use shows **Used by 2 tools** at the top of its context menu (hover for the names). Deleting a request, folder or collection that tools use asks first and names those tools; if you delete anyway, their calls show "Request missing" until you pick another request in Build mode.

## Quick open and the status bar

- **Quick open** (`Mod + K`) lists your tools; picking one switches to Tools and opens it. **New tool** is a command (type `>new tool`).
- The Tools tab on the status bar shows an accent dot while a lookup runs (and the activity slot says "Tools running"), and `✕` when a lookup that finished while you were in another section had calls that ended with an error status or no response, until you open Tools.
