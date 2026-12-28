# GraphQL

REST Runner sends GraphQL queries and mutations as ordinary HTTP requests. **GraphQL** is a body type next to Raw JSON, so everything else works as it does for any request: environments, auth, headers, certificates, scripts, CSV batch runs, suites, flows, tools and reports.

Under the hood the app sends the JSON that GraphQL servers expect, `{"query": …, "variables": …, "operationName": …}`, with `Content-Type: application/json`. **Show cURL** and the request views in reports show exactly that JSON.

## Writing a query

1. In a request, open the **Body** tab and pick **GraphQL** from the body type menu. If the method was GET it becomes POST, as it does for JSON.
2. Type the query in the **Query** box. The **Variables** box below it takes a JSON object. Drag the divider between them to resize, or use the arrow keys on it.
3. Press **Send**.

What the editor gives you:

- **Colors and brackets.** Keywords, fields, variables, strings and `#` comments are coloured, brackets match, and rainbow brackets work like in other editors.
- **Format** (or `Shift + Alt + F`, Option + Shift + F on a Mac) indents the query, keeps your comments, and formats the Variables JSON too. It only checks that brackets and strings are balanced. The app has no copy of the server's schema, so it cannot tell you a field does not exist.
- **Variables status.** The Variables box shows "Valid JSON" or "Invalid JSON", and comments are allowed there like in JSON bodies.
- **Operation.** When the query holds more than one operation, an **Operation** field appears. Name the one to run. A note appears if the name is missing or matches no operation. With a single operation you can leave it empty.
- The Body tab is labelled **GraphQL**, and the request summary and the **earlier sends** picker count changes to the variables or operation name as body changes.

## Placeholders and CSV columns

`{{name}}` works in the query, the variables and the operation name, with the same sources as everywhere else: the CSV row, then the selected environment, then script variables. See [Placeholders and variables](requests.md#placeholders-and-variables).

The **Variables box is the recommended place** for values that change per call, for example a CSV with a `userId` column:

```
query User($id: ID!, $name: String) { user(id: $id) { name } }
```

```json
{"id": "{{userId}}", "name": "{{name}}"}
```

- **Inside quotes** (`"{{name}}"`) a value is escaped, so quotes and line breaks in a CSV cell cannot break the JSON.
- **Outside quotes** (`{{age}}`) a value is inserted as written, so numbers, `true`/`false` and `null` keep their type.

Placeholders in the query text work too. A value placed inside a `"string"` is escaped, one inside a `"""block string"""` has any `"""` escaped, and `# comment` lines are left alone. Elsewhere in the query a value is inserted as written, which lets a column supply a field name or a number, so only use it for values you trust. Variables are not filled by name automatically: a CSV column called `id` does not fill `$id` unless the Variables box says `{"id": "{{id}}"}`.

If the variables are not valid JSON after filling, the call is **not sent**. In Send you see "GraphQL variables are not valid JSON" with the reason, and in a batch the row fails with the same note. A placeholder with no value is left as written, as for any request.

## When the server says 200 but the query failed

GraphQL servers usually answer **200 OK** even when the query failed, and put the problems in an `errors` list in the response. REST Runner treats a response with a non-empty `errors` list as a **failed call**, so a batch of 500 bad queries no longer finishes green.

- The **Treat GraphQL errors as a failure** checkbox under the Variables box is on by default. Turn it off for a request where errors are expected (for example, one that tests a rejected query). The errors are still shown, and the call counts as passed.
- If the response also had `data`, some of the query worked. It still fails (when the checkbox is on), and the note says "Partial data was returned too".
- A **GraphQL errors** strip appears above the response body of a send, in the run explorer and in reports. It lists each message with its path (`user.orders.0.total`) and `extensions.code` when the server sent them, and shows the operation name and type (query or mutation) in the response header. The strip is red when the call fails and amber when the errors are accepted. Secret values stay masked in it.
- Only a JSON response with a non-empty `errors` array counts. Real HTTP errors still follow the usual 4xx/5xx rule.

How each part of the app applies the rule:

| Where | What happens |
| --- | --- |
| Requests | The strip is shown above the response body, and the call's notes say whether the errors count as a failure |
| [CSV batch runs](batch-runs.md) | The row fails and its notes quote the first messages. **Send 3 failed rows again** includes it. **Stop at the first failure** applies |
| [Testing](testing.md) | A check **No GraphQL errors** is added to the case (unless the request accepts errors), next to "Status is below 400". It applies even when the case has its own status assertion. For finer checks, `$.errors` with "does not exist" and `$.data…` JSON-path assertions work as for any JSON |
| [Flows](flows.md) | Steps that run a case, suite or saved request fail and follow the **failed** wire, with retries as usual |
| [Tools](tools.md) | A block shows **GraphQL errors** with the messages in the failure state, like an error status, instead of an empty result |

## Reports

HTML reports (batch and flow) show the errors strip under each GraphQL call. CSV reports for a run that contains at least one GraphQL call get an extra `graphql_errors` column right after the call columns, with one error per line. Runs without GraphQL keep their usual columns.

## Importing

- **Postman** collections: a GraphQL body comes in as a real GraphQL body with the query and variables as written. Importing the same collection again replaces the old JSON-wrapped version.
- **Bruno** and **Insomnia**: their GraphQL bodies come across as GraphQL bodies. Insomnia GraphQL requests (`application/graphql` JSON bodies) are read the same way.
- **Pasted cURL commands**: a JSON body whose only keys are `query`, with optionally `variables` and `operationName`, is imported as a GraphQL body. The banner says "The body has the shape of a GraphQL request (query, variables), so it was imported as one." with a **Keep as JSON** button, and **Undo** puts back what the tab held. A body with `extensions`, an array of queries, other keys, or numbers with more than 15 digits stays Raw JSON. GET and HEAD requests are never turned into GraphQL. See [Paste a cURL command](curl-import.md).

## Exporting as a script

[Export script…](batch-runs.md#exporting-a-batch-as-a-script) for a GraphQL request with rows builds the same JSON body in the Python or Bash script and applies the same error rule, controlled by a **`GRAPHQL_ERRORS_FAIL`** setting at the top of the script next to the HTTP error setting. It is `True` unless the request accepts errors. The export notes explain it. Two limits in the **Bash** script: it shows the error messages only when `jq` is installed (without it, errors still fail the row but no message is printed), and it does not check that the variables are valid JSON, so the server answers with its own error.

## Files and older versions

A file that holds no GraphQL request is written exactly as before. When one does, the file is written with a newer version number: workspace files as version 5, flows files as version 2, tools files as version 4. Older versions of REST Runner refuse such a file with "This file needs a newer REST Runner", rather than quietly turning the query into an empty body. Update before importing a file that contains GraphQL requests. See [Where your data is stored](data-and-storage.md).

## What is not supported

- **Subscriptions** (they need WebSockets). A request that sends a subscription is a normal POST and will not stream.
- **GET queries** (the query in the URL). GraphQL requests are always sent as POST with a JSON body.
- **Schema introspection**, so no schema browser, autocomplete, or checks that fields and argument types exist.
- Persisted queries and `extensions`, batched arrays of queries, and multipart file uploads. Use Raw JSON or a form body for those.
