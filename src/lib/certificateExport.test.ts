/// <reference types="node" />
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_BATCH_OPTIONS } from "./batch";
import type { CertificateEntry } from "./certificates";
import { requestToCurl } from "./curl";
import { newRequest } from "./defaults";
import { buildScript, scriptExportNotes, type ScriptExportInput } from "./scriptExport";

const details = { subject: "CN=x", issuer: "CN=ca", notBefore: 0, notAfter: 4_000_000_000, sha256: "ab".repeat(32) };
const pem: CertificateEntry = {
  id: "a",
  name: "Acme staging",
  enabled: true,
  patterns: ["api.acme.com"],
  client: { format: "pem", separateKey: true, hasPassphrase: true, keyUnencrypted: false, details },
  ca: { count: 1, details },
};
const pfx: CertificateEntry = { ...pem, id: "b", client: { ...pem.client!, format: "pkcs12", separateKey: false }, ca: undefined };
const def = { ...newRequest(), url: "https://api.acme.com/v2/users" };

describe("Copy as cURL with certificates", () => {
  it("adds --cert, --key, --pass and --cacert with placeholder paths (Bash)", () => {
    const { command, notes } = requestToCurl(def, {}, "bash", [pem]);
    expect(command).toContain("--cert /path/to/acme-staging.pem");
    expect(command).toContain("--key /path/to/acme-staging-key.pem");
    expect(command).toContain('--pass "$CERT_PASSPHRASE"');
    expect(command).toContain("--cacert /path/to/acme-staging-ca.pem");
    expect(notes.join(" ")).toMatch(/Acme staging/);
  });

  it("uses --cert-type P12 for a .pfx and Windows paths for cmd", () => {
    const bash = requestToCurl(def, {}, "bash", [pfx]).command;
    expect(bash).toContain("--cert /path/to/acme-staging.p12");
    expect(bash).toContain("--cert-type P12");
    expect(bash).not.toContain("--key");
    const cmd = requestToCurl(def, {}, "cmd", [pfx]).command;
    expect(cmd).toContain('"C:\\path\\to\\acme-staging.p12"');
    expect(cmd).toContain('"%CERT_PASSPHRASE%"');
  });

  it("adds nothing without a match, for http, or when the request skips the certificate", () => {
    expect(requestToCurl({ ...def, url: "https://other.test/" }, {}, "bash", [pem]).command).not.toContain("--cert");
    expect(requestToCurl({ ...def, url: "http://api.acme.com/" }, {}, "bash", [pem]).command).not.toContain("--cert");
    const skipped = requestToCurl({ ...def, noCertificate: true }, {}, "bash", [pem]).command;
    expect(skipped).not.toContain("--cert ");
    expect(skipped).toContain("--cacert");
    expect(requestToCurl(def, {}, "bash").command).not.toContain("--cert");
  });
});

describe("script exports with certificates", () => {
  const input: ScriptExportInput = { def, options: DEFAULT_BATCH_OPTIONS, defaults: {}, certificates: [pem] };
  const plain: ScriptExportInput = { ...input, certificates: [] };

  it("keeps multiline environment and certificate notes in comments when scripts run", () => {
    const dir = mkdtempSync(join(tmpdir(), "rr-comment-"));
    try {
      const python = ["python3", "python"].find((cmd) => spawnSync(cmd, ["--version"]).status === 0);
      const bash = (process.platform === "win32" ? ["C:/Program Files/Git/bin/bash.exe"] : ["bash"]).find((cmd) => spawnSync(cmd, ["--version"]).status === 0);
      for (const newline of ["\r", "\n", "\r\n"]) {
        for (const [lang, executable] of [["python", python], ["bash", bash]] as const) {
          if (!executable) continue;
          const marker = join(dir, `injected-${lang}`);
          const injection = lang === "python" ? `open(${JSON.stringify(marker)},'w').close()` : `touch '${marker.replace(/\\/g, "/")}'`;
          const malicious = `name${newline}${injection}${newline}#`;
          const script = buildScript(lang, { ...input, envName: malicious, defaults: { x: "y" }, certificates: [{ ...pem, name: malicious }] });
          const path = join(dir, `test.${lang === "python" ? "py" : "sh"}`);
          writeFileSync(path, script);
          const result = spawnSync(executable, [path], { encoding: "utf8", cwd: dir });
          expect(result.status, result.stderr).toBe(2); // no CSV given: the script got past its header and settings
          expect(result.stderr).toMatch(/Give the CSV file/);
          expect(existsSync(marker)).toBe(false);
        }
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("writes a settings block for the matching certificate", () => {
    const py = buildScript("python", input);
    expect(py).toContain('CLIENT_CERT = ""');
    expect(py).toContain('CLIENT_KEY = ""');
    expect(py).toContain("REST_RUNNER_CERT_PASSPHRASE");
    expect(py).toContain('CA_CERT = ""');
    const sh = buildScript("bash", input);
    expect(sh).toContain("CLIENT_CERT=''");
    expect(sh).toContain("CLIENT_KEY=''");
    expect(sh).toContain("CA_CERT=''");
  });

  it("leaves scripts without a matching certificate as they were", () => {
    expect(buildScript("python", plain)).not.toContain('CLIENT_CERT = ""');
    expect(buildScript("bash", plain)).not.toContain("CLIENT_CERT=''");
    const caOnly = buildScript("python", { ...input, def: { ...def, noCertificate: true } });
    expect(caOnly).not.toContain("Client certificate");
    expect(caOnly).toContain('CA_CERT = ""');
  });

  it("matches on the address with environment values filled in", () => {
    const templated = { ...input, def: { ...def, url: "https://{{host}}/v2" }, defaults: { host: "api.acme.com" } };
    expect(buildScript("python", templated)).toContain("CLIENT_CERT");
    expect(buildScript("python", { ...templated, defaults: {} })).not.toContain('CLIENT_CERT = ""');
  });

  it("explains it in the notes", () => {
    const notes = scriptExportNotes(input).join("\n");
    expect(notes).toMatch(/Acme staging/);
    expect(notes).toMatch(/REST_RUNNER_CERT_PASSPHRASE/);
    expect(notes).toMatch(/CA_CERT/);
  });

  it("still parses as Python and Bash", () => {
    const dir = mkdtempSync(join(tmpdir(), "rr-cert-script-"));
    try {
      const py = join(dir, "r.py");
      writeFileSync(py, buildScript("python", input));
      const windows = process.platform === "win32";
      const python = windows
        ? ["py", "python", "python3"].find((cmd) => spawnSync(cmd, ["--version"]).status === 0)
        : "python3";
      expect(python, "A working Python interpreter is required").toBeDefined();
      const pyCheck = spawnSync(python!, ["-m", "py_compile", py], { encoding: "utf8" });
      if (windows || pyCheck.error === undefined) {
        expect(pyCheck.status, pyCheck.stderr || pyCheck.error?.message).toBe(0);
      }
      const sh = join(dir, "r.sh");
      writeFileSync(sh, buildScript("bash", input));
      const bash = windows
        ? ["C:/Program Files/Git/bin/bash.exe", "bash"].find((cmd) => spawnSync(cmd, ["--version"]).status === 0)
        : "bash";
      expect(bash, "A working Bash interpreter is required").toBeDefined();
      const shCheck = spawnSync(bash!, ["-n", sh], { encoding: "utf8" });
      if (windows || shCheck.error === undefined) {
        expect(shCheck.status, shCheck.stderr || shCheck.error?.message).toBe(0);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
