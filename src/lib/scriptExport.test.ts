/// <reference types="node" />
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_BATCH_OPTIONS } from "./batch";
import { parseCsv } from "./csv";
import { prepareRequest } from "./request";
import { buildScript, scriptExportNotes, scriptFileName, scriptRunCommand, type ScriptExportInput, type ScriptLanguage } from "./scriptExport";
import type { KeyValue, RequestDef } from "./types";

const pythonEnv = { ...process.env };
for (const key of Object.keys(pythonEnv)) {
  if (["PYTHONIOENCODING", "PYTHONUTF8"].includes(key.toUpperCase())) delete pythonEnv[key];
}

function has(cmd: string, args: string[], env?: NodeJS.ProcessEnv): boolean {
  return spawnSync(cmd, args, { stdio: "ignore", env }).status === 0;
}
const windows = process.platform === "win32";
const python = (windows ? ["python3", "python", "py"] : ["python3", "python"])
  .find((cmd) => has(cmd, ["--version"], pythonEnv));
const bash = process.platform !== "win32" && has("bash", ["--version"]) ? "bash" : null;
const curl = has("curl", ["--version"]);
const hasJq = has("jq", ["--version"]);
const LANGS = [
  { lang: "python", cmd: python },
  { lang: "bash", cmd: bash },
] as const;

let n = 0;
const kv = (key: string, value: string, enabled = true): KeyValue => ({ id: `kv${n++}`, key, value, enabled });

function request(overrides: Partial<RequestDef>): RequestDef {
  return {
    id: "r1",
    name: "Create user",
    method: "GET",
    url: "",
    params: [],
    headers: [],
    bodyMode: "none",
    body: "",
    formBody: [],
    auth: { type: "none" },
    ...overrides,
  };
}

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "rr-script-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** What --dry-run prints, built with the app's own request code. */
function expectedDryRun(lang: ScriptLanguage, input: ScriptExportInput, csv: string): string {
  const output = parseCsv(csv)
    .rows.map((row, i) => {
      const p = prepareRequest(input.def, { ...input.defaults, ...row });
      const lines = [`${p.method} ${p.url}`, ...p.headers.map(([k, v]) => `${k}: ${v}`)];
      if (p.body) lines.push("", p.body);
      return `Row ${i + 1}\n${lines.join("\n")}\n\n`;
    })
    .join("");
  return lang === "python" && process.platform === "win32" ? output.replace(/\n/g, "\r\n") : output;
}

/** Changes settings at the top of a script, like a user would. */
function withSettings(lang: ScriptLanguage, script: string, settings: Record<string, string | boolean>): string {
  for (const [name, value] of Object.entries(settings)) {
    const literal = lang === "python" ? (typeof value === "boolean" ? (value ? "True" : "False") : JSON.stringify(value)) : typeof value === "boolean" ? (value ? "1" : "0") : `'${value}'`;
    const line = new RegExp(`^${name} ?= ?.*$`, "m");
    expect(script).toMatch(line);
    script = script.replace(line, `${name}${lang === "python" ? " = " : "="}${literal}`);
  }
  return script;
}

function writeScript(lang: ScriptLanguage, input: ScriptExportInput, csv: string, csvName = "data.csv", settings: Record<string, string | boolean> = {}) {
  const sub = mkdtempSync(join(dir, `${lang}-`));
  const script = join(sub, scriptFileName(input.def, lang));
  writeFileSync(script, withSettings(lang, buildScript(lang, input), settings));
  writeFileSync(join(sub, csvName), csv);
  return { sub, script };
}

const TRICKY_CSV =
  "﻿id;name;note;n;name\r\n" +
  '1;"Ann ""the cat"" O\'Brien";"line one\nline two\\ \t$(echo hi) `x` %s";42;dup\r\n' +
  "\r\n" +
  "2;Zoë 😀 & co;a=b&c?d#e;3.5\r\n" +
  '3;"semi;colon";back\\slash\\n;-1;x;extra\r\n';

const TRICKY_DEF = request({
  method: "POST",
  url: "{{ base }}/users/{{id}}?x=1",
  params: [kv("q", "{{name}}"), kv("off", "nope", false), kv(" note ", "{{note}} {{missing}}")],
  headers: [kv("X-Id", "{{id}}"), kv("X-Empty", "")],
  bodyMode: "json",
  body: '{"name": "{{name}}", "n": {{n}}, "note": "{{note}}", "env": "{{token}}", "literal": "\\"{{id}}\\"", "unknown": "{{nope}}"}',
  auth: { type: "basic", username: "{{name}}", password: "p@ss:{{id}}" },
});

const TRICKY_INPUT: ScriptExportInput = {
  def: TRICKY_DEF,
  options: DEFAULT_BATCH_OPTIONS,
  defaults: { base: "example.test", token: "t'o\"k$en", id: "ignored-because-csv-wins" },
  envName: "Dev",
  csvName: "data.csv",
};

const OTHER_DEFS: { label: string; def: RequestDef; csv: string }[] = [
  {
    label: "urlencoded form, bearer auth, comma CSV",
    def: request({
      method: "PUT",
      url: "https://api.test/items",
      bodyMode: "urlencoded",
      formBody: [kv("name", "{{name}}"), kv("tags", "a b+c")],
      auth: { type: "bearer", token: "{{tok}}" },
    }),
    csv: 'name,tok\n"Bob, Jr.",abc\n,\nÅsa,"x""y"\n',
  },
  {
    label: "text body, api key in query, tab CSV",
    def: request({
      method: "PATCH",
      url: "localhost:8080/a#frag",
      bodyMode: "text",
      body: "Hello {{who}}!\n{{ who }}",
      auth: { type: "apikey", key: "api_key", value: "{{key}}", addTo: "query" },
      headers: [kv("content-type", "text/csv")],
    }),
    csv: "who\tkey\nworld\ts3cr3t\n\"multi\nline\"\t\n",
  },
  {
    label: "GET with api key header and pipe CSV",
    def: request({
      url: "http://h/{{a}}",
      params: [kv("b", "{{b}}")],
      bodyMode: "json",
      body: '{"ignored": true}',
      auth: { type: "apikey", key: "X-Key", value: "{{b}}", addTo: "header" },
    }),
    csv: "a|b\n1|x y\n2|\n",
  },
];

describe("script export", () => {
  it("names files after the request", () => {
    expect(scriptFileName(request({ name: "Create user (v2)" }), "python")).toBe("create-user-v2-batch.py");
    expect(scriptFileName(request({ name: "" }), "bash")).toBe("request-batch.sh");
  });

  it("warns about request scripts and copied values", () => {
    const notes = scriptExportNotes({ ...TRICKY_INPUT, def: { ...TRICKY_DEF, preScript: "rr.vars.set('a', 1)" } });
    expect(notes[0]).toMatch(/pre-request script is JavaScript/);
    expect(notes[1]).toMatch(/Dev environment/);
    expect(scriptExportNotes({ ...TRICKY_INPUT, defaults: {}, options: { ...DEFAULT_BATCH_OPTIONS, concurrency: 1 } })).toEqual([]);
    expect(scriptExportNotes({ ...TRICKY_INPUT, defaults: {} })).toEqual([expect.stringMatching(/one request at a time/)]);
  });

  it("keeps the runner text out of the settings", () => {
    const text = buildScript("python", { ...TRICKY_INPUT, def: { ...TRICKY_DEF, name: "@@SETTINGS@@ test" } });
    expect(text).not.toMatch(/^@@SETTINGS@@$/m);
    expect(text).toContain("REST Runner batch script for \"@@SETTINGS@@ test\"");
  });

  for (const { lang, cmd } of LANGS) {
    describe(lang, () => {
      const env = lang === "python" ? pythonEnv : undefined;

      it.skipIf(!cmd)("builds the same requests as the app (dry run)", () => {
        const { sub, script } = writeScript(lang, TRICKY_INPUT, TRICKY_CSV, "data.csv", { DRY_RUN: true });
        const out = execFileSync(cmd!, [script], { cwd: sub, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env });
        expect(out).toBe(expectedDryRun(lang, TRICKY_INPUT, TRICKY_CSV));
      });

      for (const { label, def, csv } of OTHER_DEFS) {
        it.skipIf(!cmd)(`builds the same requests as the app: ${label}`, () => {
          const input: ScriptExportInput = { def, options: DEFAULT_BATCH_OPTIONS, defaults: {} };
          const { sub, script } = writeScript(lang, input, csv, "data.csv", { DRY_RUN: true });
          const out = execFileSync(cmd!, [script, "data.csv"], { cwd: sub, encoding: "utf8", env });
          expect(out).toBe(expectedDryRun(lang, input, csv));
        });
      }

      it.skipIf(!cmd)("explains a missing CSV", () => {
        const input: ScriptExportInput = { def: TRICKY_DEF, options: DEFAULT_BATCH_OPTIONS, defaults: {} };
        const { sub, script } = writeScript(lang, input, "");
        const r = spawnSync(cmd!, [script], { cwd: sub, encoding: "utf8", env });
        expect(r.status).toBe(2);
        expect(r.stderr).toMatch(/CSV/);
      });
    });
  }

  it.skipIf(!windows || !python)("prints Unicode with stdout redirected to NUL", () => {
    const { sub, script } = writeScript("python", TRICKY_INPUT, TRICKY_CSV, "data.csv", { DRY_RUN: true });
    // Model a legacy code page independently of the machine's default encoding.
    const launch = [
      "import runpy, sys",
      "sys.argv = sys.argv[1:]",
      'sys.stdout = open("NUL", "w", encoding="ascii")',
      "assert sys.stdout.isatty()",
      'runpy.run_path(sys.argv[0], run_name="__main__")',
    ].join("\n");
    const r = spawnSync(python!, ["-c", launch, script], { cwd: sub, env: pythonEnv, encoding: "utf8" });
    expect(r.status, r.stderr || r.error?.message).toBe(0);
  });
});

interface Received {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: string;
}

describe.skipIf(!curl && !python)("script export against a server", () => {
  let server: Server;
  let port = 0;
  const received: Received[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        received.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, body });
        if (req.url?.startsWith("/redirect")) {
          res.writeHead(302, { Location: "/users/redirected" });
          res.end();
          return;
        }
        if (req.url?.startsWith("/big")) {
          res.writeHead(200, { "Content-Type": "text/plain" });
          res.end("=" + "x".repeat(40000));
          return;
        }
        if (req.url?.startsWith("/gql")) {
          const failing = body.includes("boom");
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(failing ? { data: null, errors: [{ message: "Boom", path: ["user", 0], extensions: { code: "BAD" } }, { message: "Two" }, { message: "Three" }] } : { data: { ok: true }, errors: [] }));
          return;
        }
        const status = req.url?.includes("/users/2") ? 500 : 201;
        res.writeHead(status, { "Content-Type": "application/json", "X-Echo": req.headers["x-id"] ?? "" });
        res.end(JSON.stringify({ got: body ? JSON.parse(body) : null }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    port = typeof addr === "object" && addr ? addr.port : 0;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const csv = 'id,name\n1,"Ann ""A"""\n2,Bob\n3,Zoë\n';

  function run(cmd: string, args: string[], cwd: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const child = spawn(cmd, args, { cwd, env: cmd === python ? pythonEnv : undefined });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8").on("data", (d) => (stdout += d));
      child.stderr.setEncoding("utf8").on("data", (d) => (stderr += d));
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stdout, stderr }));
    });
  }

  it.skipIf(!python)("Python: excludes rows with invalid GraphQL variables from the sent count", async () => {
    const def = request({ method: "POST", url: `127.0.0.1:${port}/gql`, bodyMode: "graphql", body: "{ user }", graphqlVariables: '{"id": {{id}}}' });
    const input: ScriptExportInput = { def, options: DEFAULT_BATCH_OPTIONS, defaults: {} };
    const { sub, script } = writeScript("python", input, "id\n1\nbroken\n2\n", "data.csv", { RESULTS_FILE: "out.csv" });
    const r = await run(python!, [script, "data.csv"], sub);
    expect(r.code, r.stderr).toBe(1);
    expect(r.stdout).toContain("Finished: 2 of 3 sent, 2 passed, 1 failed");
  });

  it.skipIf(!windows || !python)("writes the results CSV when started with pythonw", async () => {
    const def = request({ url: `http://127.0.0.1:${port}/users/{{id}}` });
    const input: ScriptExportInput = { def, options: DEFAULT_BATCH_OPTIONS, defaults: {} };
    const { sub, script } = writeScript("python", input, "id\n1\n3\n", "data.csv", { RESULTS_FILE: "out.csv" });
    // A detached GUI process has no standard streams, even though the test captures the launcher's output.
    const launch = [
      "import pathlib, subprocess, sys",
      'pythonw = pathlib.Path(sys.executable).with_name("pythonw.exe")',
      "sys.exit(subprocess.run([str(pythonw), *sys.argv[1:]], creationflags=subprocess.DETACHED_PROCESS).returncode)",
    ].join("\n");
    const r = await run(python!, ["-c", launch, script, "data.csv"], sub);
    expect(r.code, r.stderr).toBe(0);
    const report = parseCsv(readFileSync(join(sub, "out.csv"), "utf8"));
    expect(report.rows.map((row) => [row.row, row.result])).toEqual([["1", "PASS"], ["2", "PASS"]]);
  });

  for (const { lang, cmd } of LANGS) {
    const out = { RESULTS_FILE: "out.csv" };

    it.skipIf(!cmd || (lang === "bash" && !curl))(`${lang}: sends every row and writes the results CSV`, async () => {
      received.length = 0;
      const def = request({
        method: "POST",
        url: `127.0.0.1:${port}/users/{{id}}`,
        headers: [kv("X-Id", "{{id}}")],
        bodyMode: "json",
        body: '{"name": "{{name}}", "token": "{{token}}"}',
      });
      const input: ScriptExportInput = { def, options: DEFAULT_BATCH_OPTIONS, defaults: { token: "tok" } };
      const { sub, script } = writeScript(lang, input, csv, "data.csv", out);
      const r = await run(cmd!, [script, "data.csv"], sub);
      expect(r.code, r.stderr).toBe(1); // row 2 gets a 500
      expect(r.stdout).toMatch(/Finished: 3 of 3 sent, 2 passed, 1 failed/);

      expect(received.map((x) => JSON.parse(x.body))).toEqual([
        { name: 'Ann "A"', token: "tok" },
        { name: "Bob", token: "tok" },
        { name: "Zoë", token: "tok" },
      ]);
      expect(received.every((x) => x.method === "POST" && x.headers["content-type"] === "application/json")).toBe(true);

      const report = parseCsv(readFileSync(join(sub, "out.csv"), "utf8"));
      expect(report.headers).toEqual(["row", "result", "status", "duration_ms", "url", "request", "response", "error"]);
      expect(report.rows.map((x) => [x.row, x.result, x.status])).toEqual([
        ["1", "PASS", "201"],
        ["2", "FAIL", "500"],
        ["3", "PASS", "201"],
      ]);
      const url = `http://127.0.0.1:${port}/users/1`;
      expect(report.rows[0].url).toBe(url);
      expect(report.rows[0].request).toBe(`POST ${url}\nX-Id: 1\nContent-Type: application/json\n\n{"name": "Ann \\"A\\"", "token": "tok"}`);
      expect(report.rows[0].response).toMatch(/^HTTP 201 Created\n/);
      expect(report.rows[0].response).toMatch(/^x-echo: 1$/im);
      expect(report.rows[0].response.endsWith('\n\n{"got":{"name":"Ann \\"A\\"","token":"tok"}}')).toBe(true);
      expect(report.rows[0].error).toBe("");
    });

    it.skipIf(!cmd || (lang === "bash" && !curl))(`${lang}: sends GraphQL like the app and fails a 200 response with errors`, async () => {
      received.length = 0;
      const def = request({
        method: "POST",
        url: `127.0.0.1:${port}/gql`,
        bodyMode: "graphql",
        body: 'query Find($id: ID!) { user(id: $id, name: "{{name}}") { id } } # {{name}} stays\n{ x(note: """a {{name}} b""") }',
        graphqlVariables: '{\n  // comment\n  "id": {{id}},\n  "label": "{{name}}"\n}',
        graphqlOperationName: "Find",
      });
      const rows = 'id,name\n1,"Ann ""A"""\n2,boom\n3,"Zo\u00eb \\"\n';
      const input: ScriptExportInput = { def, options: DEFAULT_BATCH_OPTIONS, defaults: {} };

      // The body is exactly the one the app builds.
      const dry = writeScript(lang, input, rows, "data.csv", { DRY_RUN: true });
      const d = await run(cmd!, [dry.script, "data.csv"], dry.sub);
      expect(d.code, d.stderr).toBe(0);
      expect(d.stdout).toBe(expectedDryRun(lang, input, rows));

      const { sub, script } = writeScript(lang, input, rows, "data.csv", out);
      const r = await run(cmd!, [script, "data.csv"], sub);
      expect(r.code, r.stderr).toBe(1);
      expect(r.stdout).toMatch(/Finished: 3 of 3 sent, 2 passed, 1 failed/);
      expect(received.map((x) => JSON.parse(x.body).variables)).toEqual([
        { id: 1, label: 'Ann "A"' },
        { id: 2, label: "boom" },
        { id: 3, label: "Zo\u00eb \\" },
      ]);
      const report = parseCsv(readFileSync(join(sub, "out.csv"), "utf8"));
      expect(report.rows.map((x) => [x.row, x.result, x.status])).toEqual([
        ["1", "PASS", "200"],
        ["2", "FAIL", "200"],
        ["3", "PASS", "200"],
      ]);
      expect(report.rows[1].error).toMatch(/^GraphQL errors counted as a failure: /);
      if (lang === "python" || hasJq) expect(report.rows[1].error).toBe("GraphQL errors counted as a failure: Boom (at user.0) [BAD]; Two; and 1 more.");
      expect(report.rows[0].error).toBe("");
    });

    it.skipIf(!cmd || (lang === "bash" && !curl))(`${lang}: accepts GraphQL errors when the request does`, async () => {
      const def = request({ method: "POST", url: `127.0.0.1:${port}/gql`, bodyMode: "graphql", body: "{ {{name}} }", graphqlErrorsFail: false });
      const { sub, script } = writeScript(lang, { def, options: DEFAULT_BATCH_OPTIONS, defaults: {} }, "name\nboom\n", "data.csv", out);
      const r = await run(cmd!, [script, "data.csv"], sub);
      expect(r.code, r.stderr).toBe(0);
    });

    it.skipIf(!cmd || (lang === "bash" && !curl))(`${lang}: stops after a failure and reports connection errors`, async () => {
      const def = request({ url: "http://127.0.0.1:1/{{id}}" });
      const input: ScriptExportInput = { def, options: { ...DEFAULT_BATCH_OPTIONS, stopOnFailure: true }, defaults: {} };
      const { sub, script } = writeScript(lang, input, csv, "data.csv", out);
      const r = await run(cmd!, [script, "data.csv"], sub);
      expect(r.code).toBe(1);
      expect(r.stdout).toMatch(/Stopped after a failure: 1 of 3 sent, 0 passed, 1 failed/);
      const report = parseCsv(readFileSync(join(sub, "out.csv"), "utf8"));
      expect(report.rows).toHaveLength(1);
      expect(report.rows[0].status).toBe("ERR");
      expect(report.rows[0].request).toBe("GET http://127.0.0.1:1/1");
      expect(report.rows[0].response).toBe("");
      expect(report.rows[0].error).not.toBe("");
    });

    it.skipIf(!cmd || (lang === "bash" && !curl))(`${lang}: cuts cells to fit a spreadsheet`, async () => {
      const def = request({ url: `http://127.0.0.1:${port}/big` });
      const input: ScriptExportInput = { def, options: DEFAULT_BATCH_OPTIONS, defaults: {} };
      const { sub, script } = writeScript(lang, input, "x\n1\n", "data.csv", out);
      const r = await run(cmd!, [script, "data.csv"], sub);
      expect(r.code, r.stderr).toBe(0);
      const response = parseCsv(readFileSync(join(sub, "out.csv"), "utf8")).rows[0].response;
      expect(response).toMatch(/^HTTP 200 OK\n/);
      expect(response.endsWith("xxx... [cut]")).toBe(true);
      expect(response.length).toBe(32000 + "... [cut]".length);
    });

    it.skipIf(!cmd || (lang === "bash" && !curl))(`${lang}: follows redirects and keeps the final response`, async () => {
      received.length = 0;
      const def = request({ url: `http://127.0.0.1:${port}/redirect` });
      const input: ScriptExportInput = { def, options: DEFAULT_BATCH_OPTIONS, defaults: {} };
      const { sub, script } = writeScript(lang, input, "x\n1\n", "data.csv", out);
      const r = await run(cmd!, [script, "data.csv"], sub);
      expect(r.code, r.stderr).toBe(0);
      expect(received.map((x) => x.url)).toEqual(["/redirect", "/users/redirected"]);
      const report = parseCsv(readFileSync(join(sub, "out.csv"), "utf8"));
      expect(report.rows[0].status).toBe("201");
      expect(report.rows[0].response).not.toMatch(/location/i);
    });
  }
});

describe("scriptRunCommand", () => {
  it("quotes file names with spaces and falls back to data.csv", () => {
    expect(scriptRunCommand("python", "a-batch.py", "people.csv")).toBe("python3 a-batch.py people.csv");
    expect(scriptRunCommand("bash", "my batch.sh", "my people.csv")).toBe('bash "my batch.sh" data.csv');
    expect(scriptRunCommand("python", "a.py", undefined, true)).toBe("py a.py data.csv");
  });
});
