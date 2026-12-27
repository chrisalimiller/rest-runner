// A full workspace file from REST Runner 0.3.10 arrives whole, and is still whole after a restart. The text below was written by
// 0.3.10's own export code (tag v0.3.10, toWorkspaceFile), which also keeps every value in it. It uses the newest parts
// of each format: file version 7 (GraphQL, loop settings, captures) and tools version 7, with the environment a tool had then.
import { expect, test, type App } from "../check";
import { asWindows } from "../desktop";

const text = String.raw`{
  "app": "rest-runner", "kind": "workspace", "version": 7, "toolsVersion": 7, "exportedAt": "2026-12-20T12:00:00.000Z",
  "collections": [{"id":"c1","name":"Made-up API", "items": [
    {"kind":"folder","id":"fo1","name":"Outer","items":[{"kind":"folder","id":"fo2","name":"Inner","items":[{"kind":"request","id":"r-list","request":{"id":"r-list","name":"List people","method":"GET","url":"{{baseUrl}}/people","params":[{"id":"p1","key":"limit","value":"5","enabled":true},{"id":"p2","key":"debug","value":"1","enabled":false}],"headers":[{"id":"h1","key":"X-Trace","value":"{{trace}}","enabled":true}],"bodyMode":"none","body":"","formBody":[{"id":"r-list-f","key":"","value":"","enabled":true}],"auth":{"type":"bearer","token":"{{token}}"},"preScript":"rr.variables.set('trace', 't1');","postScript":"rr.test('ok', () => rr.expect(rr.response.status).toBe(200));"},"examples":[{"id":"ex1","name":"Second page","request":{"id":"ex1","name":"List people","method":"GET","url":"{{baseUrl}}/people","params":[{"id":"p1","key":"limit","value":"10","enabled":true}],"headers":[{"id":"h1","key":"X-Trace","value":"{{trace}}","enabled":true}],"bodyMode":"none","body":"","formBody":[{"id":"r-list-f","key":"","value":"","enabled":true}],"auth":{"type":"bearer","token":"{{token}}"},"preScript":"rr.variables.set('trace', 't1');","postScript":"rr.test('ok', () => rr.expect(rr.response.status).toBe(200));"},"response":{"status":200,"statusText":"OK","headers":[["content-type","application/json"]],"body":"{\"people\":[]}"}}]}]},{"kind":"request","id":"r-add","request":{"id":"r-add","name":"Add person","method":"POST","url":"{{baseUrl}}/people","params":[{"id":"r-add-p","key":"","value":"","enabled":true}],"headers":[{"id":"r-add-h","key":"","value":"","enabled":true}],"bodyMode":"json","body":"{\"name\":\"{{name}}\"}","formBody":[{"id":"r-add-f","key":"","value":"","enabled":true}],"auth":{"type":"basic","username":"ada","password":"{{pw}}"},"noCertificate":true},"examples":[]}]},
    {"kind":"request","id":"r-form","request":{"id":"r-form","name":"Send form","method":"PUT","url":"{{baseUrl}}/people","params":[{"id":"r-form-p","key":"","value":"","enabled":true}],"headers":[{"id":"r-form-h","key":"","value":"","enabled":true}],"bodyMode":"urlencoded","body":"","formBody":[{"id":"f1","key":"a","value":"1","enabled":true},{"id":"f2","key":"b","value":"2","enabled":false}],"auth":{"type":"apikey","key":"X-Key","value":"{{apiKey}}","addTo":"query"}},"examples":[]},
    {"kind":"request","id":"r-gql","request":{"id":"r-gql","name":"Query people","method":"POST","url":"{{baseUrl}}/graphql","params":[{"id":"r-gql-p","key":"","value":"","enabled":true}],"headers":[{"id":"r-gql-h","key":"","value":"","enabled":true}],"bodyMode":"graphql","body":"query People { people { id } }","formBody":[{"id":"r-gql-f","key":"","value":"","enabled":true}],"auth":{"type":"none"},"graphqlVariables":"{\"n\": 1}","graphqlOperationName":"People","graphqlErrorsFail":false},"examples":[]}
  ]}, {"id":"c2","name":"Empty collection", "items": [

  ]}],
  "environments": [
    {"id":"e-dev","name":"Dev","color":"green","isProduction":false,"vars":[{"id":"v1","key":"baseUrl","value":"http://api.example.test/dev","enabled":true},{"id":"v2","key":"unused","value":"x","enabled":false},{"id":"v3","key":"token","value":"made-up-secret","enabled":true,"secret":true}]},
    {"id":"e-prod","name":"Prod","color":"red","isProduction":true,"vars":[{"id":"v4","key":"baseUrl","value":"http://api.example.test/prod","enabled":true}]}
  ],
  "suites": [{"id":"s1","name":"Made-up suite","description":"Checks people","options":{"mode":"parallel-iterations","concurrency":3,"delayMs":50,"repeat":2,"stopOnFailure":true,"httpErrorsFail":false,"scriptTimeoutMs":2000},"data":{"name":"people.csv","text":"name\nAda\nGrace\n"}, "cases": [
    {"id":"k1","name":"Sign in","enabled":true,"request":{"id":"k1-r","name":"Add person","method":"POST","url":"{{baseUrl}}/people","params":[{"id":"r-add-p","key":"","value":"","enabled":true}],"headers":[{"id":"r-add-h","key":"","value":"","enabled":true}],"bodyMode":"json","body":"{\"name\":\"{{name}}\"}","formBody":[{"id":"r-add-f","key":"","value":"","enabled":true}],"auth":{"type":"basic","username":"ada","password":"{{pw}}"},"noCertificate":true},"sourceRequestId":"r-add","preScript":"","postScript":"rr.variables.set('pw', 'x');","assertions":[{"id":"a1","enabled":true,"source":"status","property":"","op":"lt","expected":"300"}],"runs":"before"},
    {"id":"k2","name":"List","enabled":true,"request":{"id":"k2-r","name":"List people","method":"GET","url":"{{baseUrl}}/people","params":[{"id":"p1","key":"limit","value":"5","enabled":true},{"id":"p2","key":"debug","value":"1","enabled":false}],"headers":[{"id":"h1","key":"X-Trace","value":"{{trace}}","enabled":true}],"bodyMode":"none","body":"","formBody":[{"id":"r-list-f","key":"","value":"","enabled":true}],"auth":{"type":"bearer","token":"{{token}}"},"preScript":"rr.variables.set('trace', 't1');","postScript":"rr.test('ok', () => rr.expect(rr.response.status).toBe(200));"},"sourceRequestId":"ex1","preScript":"rr.log('hi');","postScript":"","assertions":[{"id":"a2","enabled":true,"source":"json","property":"$.people","op":"isType","expected":"array"},{"id":"a3","enabled":false,"source":"header","property":"content-type","op":"contains","expected":"json"}],"retry":{"times":2,"delayMs":250}},
    {"id":"k3","name":"Clean up","enabled":false,"request":{"id":"k3-r","name":"Send form","method":"PUT","url":"{{baseUrl}}/people","params":[{"id":"r-form-p","key":"","value":"","enabled":true}],"headers":[{"id":"r-form-h","key":"","value":"","enabled":true}],"bodyMode":"urlencoded","body":"","formBody":[{"id":"f1","key":"a","value":"1","enabled":true},{"id":"f2","key":"b","value":"2","enabled":false}],"auth":{"type":"apikey","key":"X-Key","value":"{{apiKey}}","addTo":"query"}},"preScript":"","postScript":"","assertions":[],"runs":"after"}
  ]}],
  "flows": [{"id":"w1","name":"Made-up flow","description":"Every kind of step", "nodes": [
    {"id":"n1","type":"start","position":{"x":0,"y":0}},
    {"id":"n2","type":"schedule","position":{"x":0,"y":100},"schedule":{"kind":"weekdays","time":"07:30","days":[1,3]},"enabled":true,"environmentId":"e-prod","label":"Weekday mornings"},
    {"id":"n2b","type":"schedule","position":{"x":0,"y":200},"schedule":{"kind":"interval","minutes":15},"enabled":true},
    {"id":"n3","type":"set-var","position":{"x":100,"y":0},"name":"who","value":"{{name}}"},
    {"id":"n4","type":"run-case","position":{"x":200,"y":0},"suiteId":"s1","caseId":"k2","retry":{"times":1,"delayMs":10}},
    {"id":"n5","type":"run-suite","position":{"x":300,"y":0},"suiteId":"s1","retry":{"times":0,"delayMs":1000}},
    {"id":"n6","type":"if","position":{"x":400,"y":0},"condition":{"source":"json","property":"$.people[0].id","op":"exists","expected":""}},
    {"id":"n7","type":"parallel","position":{"x":500,"y":0}},
    {"id":"n8","type":"wait","position":{"x":600,"y":0},"ms":5},
    {"id":"n9","type":"wait","position":{"x":600,"y":100},"ms":6},
    {"id":"n10","type":"join","position":{"x":700,"y":0}},
    {"id":"n11","type":"loop","position":{"x":800,"y":0},"data":{"name":"rows.csv","text":"id\n1\n2\n3\n","rows":[[0,1]],"delayMs":20,"stopOnFail":true},"captures":[{"id":"cap1","label":"Name","path":"$.name","sourceNodeId":"n12"}]},
    {"id":"n12","type":"run-request","position":{"x":900,"y":0},"requestId":"r-list","retry":{"times":0,"delayMs":1000},"httpErrorsFail":false,"assertions":[{"id":"a4","enabled":true,"source":"time","property":"","op":"lt","expected":"900"}]},
    {"id":"n13","type":"end-row","position":{"x":1000,"y":0},"result":"skipped","reason":"No {{id}}"},
    {"id":"n14","type":"note","position":{"x":0,"y":300},"text":"Read me","width":200,"height":90}
  ], "edges": [
    {"id":"w0","source":"n1","sourceHandle":"next","target":"n3"},
    {"id":"w1","source":"n2","sourceHandle":"next","target":"n3"},
    {"id":"w2","source":"n3","sourceHandle":"next","target":"n4"},
    {"id":"w3","source":"n4","sourceHandle":"passed","target":"n5"},
    {"id":"w4","source":"n5","sourceHandle":"passed","target":"n6"},
    {"id":"w5","source":"n6","sourceHandle":"true","target":"n7"},
    {"id":"w6","source":"n7","sourceHandle":"branches","target":"n8"},
    {"id":"w7","source":"n7","sourceHandle":"branches","target":"n9"},
    {"id":"w8","source":"n8","sourceHandle":"next","target":"n10"},
    {"id":"w9","source":"n9","sourceHandle":"next","target":"n10"},
    {"id":"w10","source":"n10","sourceHandle":"passed","target":"n11"},
    {"id":"w11","source":"n11","sourceHandle":"row","target":"n12"},
    {"id":"w12","source":"n12","sourceHandle":"failed","target":"n13"}
  ]}],
  "tools": [{"id":"u1","name":"Tool set to Dev","description":"Looks up people","derived":[{"name":"from","expr":"daysAgo(days)"}],"settings":{"environmentId":"e-dev","runOnOpen":true,"keepHistory":false},"refresh":{"everySeconds":300},"layout":{"sections":[{"id":"x1","title":"Main"},{"id":"x2","title":"More"}],"tabs":true}, "inputs": [
    {"name":"id","label":"Person","kind":"text","default":"7"},
    {"name":"size","label":"Size","kind":"dropdown","options":["S","L"],"default":"S"},
    {"name":"days","label":"Days","kind":"number","min":1,"max":9,"step":2,"default":"3"},
    {"name":"day","label":"Day","kind":"date"},
    {"name":"dates","label":"Dates","kind":"date-range"},
    {"name":"all","label":"All","kind":"toggle","onText":"yes","offText":"no","default":"true"},
    {"name":"pick","label":"Pick","kind":"select-from-call","source":{"callId":"t1","listPath":"$.people","labelPath":"$.name","valuePath":"$.id"}}
  ], "calls": [
    {"id":"t1","name":"People","requestId":"r-list","mappings":{},"write":false,"cacheSeconds":60,"paginate":{"kind":"page","param":"page","start":1,"size":5,"itemsPath":"$.people","maxPages":3},"lists":[{"id":"l1","name":"People","path":"$.people","labelPath":"$.name","choose":{"kind":"ask"},"autoPickSingle":false,"transforms":[{"kind":"sort","path":"$.name","dir":"asc"},{"kind":"limit","count":4}]}]},
    {"id":"t2","name":"Person","requestId":"ex1","mappings":{"id":{"input":"id","fixed":"1"},"name":{"call":{"callId":"t1","path":"$.name","list":{"listId":"l1"}}}},"write":false},
    {"id":"t3","name":"Add","requestId":"r-add","mappings":{"name":{"input":"id"}},"write":true}
  ], "blocks": [
    {"id":"b1","type":"fields","title":"Person","callId":"t2","fields":[{"path":"$.score","label":"Score","format":"number","rules":[{"when":{"op":"lt","value":"5"},"tone":"critical"}],"track":true,"alert":true}],"row":0,"span":6,"sectionId":"x1"},
    {"id":"b2","type":"table","title":"People","callId":"t1","listId":"l1","expandable":true,"fields":[{"path":"$.name","label":"Name","format":"text"},{"path":"$.seen","label":"Seen","format":"relative","hidden":true}],"row":1,"sectionId":"x1"},
    {"id":"b3","type":"chart","title":"Scores","callId":"t1","fields":[],"chart":{"kind":"bar","stacked":true,"source":{"kind":"list","listId":"l1","x":{"path":"$.name","label":"Name","format":"text"},"y":[{"path":"$.score","label":"Score","format":"number","slot":2}]}},"row":0,"sectionId":"x2"},
    {"id":"b4","type":"note","title":"Note","fields":[],"text":"Made up","row":1,"sectionId":"x2"},
    {"id":"b5","type":"action","title":"Add person","callId":"t3","fields":[],"text":"Adds a person.","row":2,"sectionId":"x2"}
  ]}, {"id":"u2","name":"Tool without environment","description":"Looks up people","derived":[{"name":"from","expr":"daysAgo(days)"}],"settings":{"environmentId":null,"runOnOpen":true,"keepHistory":false},"refresh":{"everySeconds":300},"layout":{"sections":[{"id":"x1","title":"Main"},{"id":"x2","title":"More"}],"tabs":true}, "inputs": [
    {"name":"id","label":"Person","kind":"text","default":"7"},
    {"name":"size","label":"Size","kind":"dropdown","options":["S","L"],"default":"S"},
    {"name":"days","label":"Days","kind":"number","min":1,"max":9,"step":2,"default":"3"},
    {"name":"day","label":"Day","kind":"date"},
    {"name":"dates","label":"Dates","kind":"date-range"},
    {"name":"all","label":"All","kind":"toggle","onText":"yes","offText":"no","default":"true"},
    {"name":"pick","label":"Pick","kind":"select-from-call","source":{"callId":"t1","listPath":"$.people","labelPath":"$.name","valuePath":"$.id"}}
  ], "calls": [
    {"id":"t1","name":"People","requestId":"r-list","mappings":{},"write":false,"cacheSeconds":60,"paginate":{"kind":"page","param":"page","start":1,"size":5,"itemsPath":"$.people","maxPages":3},"lists":[{"id":"l1","name":"People","path":"$.people","labelPath":"$.name","choose":{"kind":"ask"},"autoPickSingle":false,"transforms":[{"kind":"sort","path":"$.name","dir":"asc"},{"kind":"limit","count":4}]}]},
    {"id":"t2","name":"Person","requestId":"ex1","mappings":{"id":{"input":"id","fixed":"1"},"name":{"call":{"callId":"t1","path":"$.name","list":{"listId":"l1"}}}},"write":false},
    {"id":"t3","name":"Add","requestId":"r-add","mappings":{"name":{"input":"id"}},"write":true}
  ], "blocks": [
    {"id":"b1","type":"fields","title":"Person","callId":"t2","fields":[{"path":"$.score","label":"Score","format":"number","rules":[{"when":{"op":"lt","value":"5"},"tone":"critical"}],"track":true,"alert":true}],"row":0,"span":6,"sectionId":"x1"},
    {"id":"b2","type":"table","title":"People","callId":"t1","listId":"l1","expandable":true,"fields":[{"path":"$.name","label":"Name","format":"text"},{"path":"$.seen","label":"Seen","format":"relative","hidden":true}],"row":1,"sectionId":"x1"},
    {"id":"b3","type":"chart","title":"Scores","callId":"t1","fields":[],"chart":{"kind":"bar","stacked":true,"source":{"kind":"list","listId":"l1","x":{"path":"$.name","label":"Name","format":"text"},"y":[{"path":"$.score","label":"Score","format":"number","slot":2}]}},"row":0,"sectionId":"x2"},
    {"id":"b4","type":"note","title":"Note","fields":[],"text":"Made up","row":1,"sectionId":"x2"},
    {"id":"b5","type":"action","title":"Add person","callId":"t3","fields":[],"text":"Adds a person.","row":2,"sectionId":"x2"}
  ]}],
  "certificates": [
    {"id":"z1","name":"Made-up client","enabled":true,"patterns":["api.example.test","*.example.test:8443/v1"],"client":{"format":"pkcs12","separateKey":false,"hasPassphrase":true,"keyUnencrypted":false,"details":{"subject":"CN=demo","issuer":"CN=demo CA","notBefore":1700000000,"notAfter":2000000000,"sha256":"abababababababababababababababababababababababababababababababab"}}},
    {"id":"z2","name":"Made-up CA","enabled":false,"patterns":["ca.example.test"],"ca":{"count":2,"details":{"subject":"CN=demo","issuer":"CN=demo CA","notBefore":1700000000,"notAfter":2000000000,"sha256":"cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd"}},"caOnly":true}
  ]
}`;

const file = JSON.parse(text) as Record<string, any[]>;

/** The first two cases hold copies of saved requests. The second was changed since it was copied. */
const [, copied] = file.suites[0].cases;
const links: Record<string, object> = { k1: { requestId: "r-add", overrides: {} }, k2: { requestId: "ex1", overrides: { params: copied.request.params } } };

const expected = {
  collections: file.collections,
  "test-suites": file.suites.map((s) => ({ ...s, cases: s.cases.map(({ sourceRequestId: _source, ...c }: { sourceRequestId?: string; id: string; request: object }) => ({ ...c, request: links[c.id] ? { kind: "linked", ...links[c.id] } : { kind: "own", request: c.request } })) })),
  // Secret values go to the keychain.
  environments: file.environments.map((e) => ({ ...e, vars: e.vars.map((v: { secret?: boolean }) => (v.secret ? { ...v, value: "" } : v)) })),
  // Schedules arrive off.
  flows: file.flows.map((f) => ({ ...f, nodes: f.nodes.map((n: { type: string }) => (n.type === "schedule" ? { ...n, enabled: false } : n)) })),
  // 0.3.10 kept an environment per tool. One that had an environment is locked to it, one that had none follows the app.
  tools: file.tools.map((t) => {
    const { environmentId, ...settings } = t.settings;
    return { ...t, settings: { ...settings, environment: environmentId ? { kind: "locked", environmentId } : { kind: "follow" } } };
  }),
};

async function holdsEverything(app: App) {
  // Files of 0.3.10 know no projects: everything belongs to the one project that was open.
  const projects = await app.stored<{ id: string }[]>("projects");
  expect(projects).toHaveLength(1);
  for (const [key, value] of Object.entries(expected)) {
    const whole = key === "environments" ? value : value.map((item) => ({ ...item, projectId: projects[0].id }));
    expect.soft(await app.stored(key), key).toEqual(whole);
  }
  // Rules without their files get a new id, and wait for the files, switched off.
  const rules = await app.stored<Record<string, unknown>[]>("certificates");
  expect(rules.map(({ id: _id, ...rule }) => rule)).toEqual(file.certificates.map(({ id: _id, ...rule }) => ({ ...rule, enabled: false, needsFile: true })));
}

test("a full 0.3.10 workspace arrives whole and survives a restart", async ({ app }) => {
  await asWindows(app.page);
  await app.open({ collections: [], environments: [], environment: null, suites: [], flows: [], tools: [] });
  await app.command("Import…");
  const dialog = app.page.getByRole("dialog", { name: "Import" });
  await dialog.locator('input[type="file"]').setInputFiles({ name: "rest-runner-export.json", mimeType: "application/json", buffer: Buffer.from(text) });
  await dialog.getByRole("button", { name: "Review" }).click();
  await dialog.getByRole("button", { name: "Import 9" }).click();
  await expect(dialog.getByRole("heading", { name: "Import finished" })).toBeVisible();
  await app.shot("imported");
  await holdsEverything(app);
  await expect.poll(() => app.page.evaluate(() => (window as unknown as { __keychain: Map<string, string> }).__keychain.get("e-dev"))).toContain("made-up-secret");
  await app.start();
  await holdsEverything(app);
  for (const section of ["Testing", "Flows", "Tools"] as const) {
    await app.section(section);
    await expect(app.root.getByText({ Testing: "Made-up suite", Flows: "Made-up flow", Tools: "Tool set to Dev" }[section]).filter({ visible: true }).first()).toBeVisible();
    await app.shot(section.toLowerCase());
  }
});
