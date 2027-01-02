import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { PasswordInput } from "./PasswordInput";
import {
  expiryState,
  findDuplicatePatterns,
  formatFingerprint,
  loadCertificates,
  matchCertificate,
  patternError,
  saveCertificates,
  subscribeCertificates,
  type CertDetails,
  type CertificateEntry,
} from "../lib/certificates";
import { fingerprintOf } from "../lib/certificatesFile";
import { deleteCertificateFiles, importCertificate, setCertificatePassphrase } from "../lib/certificatesNative";
import { isTauri } from "../lib/http";
import { newId } from "../lib/ids";
import { useToast } from "./shell/Toast";
import "./certificates.css";
import { formatDate } from "../lib/format";

interface Props {
  /** Open on this entry. */
  entryId: string | null;
  onClose: () => void;
}

/** Pass to openCertificates() to open the dialog on its add form. */
export const ADDING = "__add__";

export function useCertificates(): CertificateEntry[] {
  return useSyncExternalStore(subscribeCertificates, loadCertificates);
}

/** Expiry badge for a certificate: amber within 30 days, red once expired. */
export function ExpiryBadge({ notAfter }: { notAfter: number }) {
  const state = expiryState(notAfter);
  if (state === "ok") return null;
  return (
    <Badge variant={state === "expired" ? "destructive" : "warning"} className={`cert-badge ${state} px-1.5 py-0 text-[10px]`}>
      {state === "expired" ? "Expired" : "Expires soon"}
    </Badge>
  );
}

/** Certificates are kept by the desktop app, so every file operation is disabled in a plain browser. */
export function CertificatesDialog({ entryId, onClose }: Props) {
  const entries = useCertificates();
  const [selectedId, setSelectedId] = useState<string | null>(() => entryId ?? loadCertificates()[0]?.id ?? ADDING);
  const selected = entries.find((e) => e.id === selectedId) ?? null;
  const duplicates = useMemo(() => findDuplicatePatterns(entries), [entries]);
  const desktop = isTauri();

  useEffect(() => {
    if (selectedId !== ADDING && !selected) setSelectedId(entries[0]?.id ?? ADDING);
  }, [selectedId, selected, entries]);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-label="Certificates" className="certs-modal max-w-4xl sm:max-w-4xl gap-0 overflow-hidden p-0">
        <div className="modal-head border-b border-border px-5 py-3.5">
          <DialogTitle className="text-[15px] font-semibold">Certificates</DialogTitle>
        </div>
        {!desktop && <p className="cert-note warn mx-5 mt-3">Certificates only apply in the desktop app. Importing is turned off here.</p>}
        <div className="env-layout">
          <div className="env-list border-r border-border bg-card/50 p-2">
            {entries.map((e) => (
              <Button
                key={e.id}
                type="button"
                variant={e.id === selectedId ? "secondary" : "ghost"}
                size="sm"
                className={cn(
                  "h-auto w-full justify-start gap-1.5 rounded-md px-2.5 py-1.5 text-left text-xs font-normal",
                  e.id === selectedId && "active bg-accent font-medium text-foreground",
                )}
                onClick={() => setSelectedId(e.id)}
              >
                <span className={cn("truncate", !e.enabled && "muted")}>{e.name || "(unnamed)"}</span>
                {e.needsFile && <Badge variant="warning" className="cert-badge soon px-1.5 py-0 text-[10px]">Needs file</Badge>}
                {e.client && <ExpiryBadge notAfter={e.client.details.notAfter} />}
              </Button>
            ))}
            <Button
              type="button"
              variant="link"
              size="xs"
              className={cn("link-btn mt-1 justify-start", selectedId === ADDING && "active")}
              onClick={() => setSelectedId(ADDING)}
              disabled={!desktop}
            >
              + Add certificate
            </Button>
          </div>
          <div className="env-edit p-5">
            {selectedId === ADDING ? (
              <ImportForm
                onImported={(entry) => {
                  // Importing the same certificate an exported entry was waiting for completes that entry.
                  const fp = fingerprintOf(entry);
                  const waiting = loadCertificates().find((e) => e.needsFile && fp !== null && fingerprintOf(e) === fp);
                  const finished = waiting ? { ...waiting, id: entry.id, client: entry.client, ca: entry.ca, enabled: true, needsFile: undefined } : entry;
                  saveCertificates(waiting ? loadCertificates().map((e) => (e === waiting ? finished : e)) : [...loadCertificates(), entry]);
                  setSelectedId(finished.id);
                }}
                disabled={!desktop}
                firstOne={entries.length === 0}
                hasWaiting={entries.some((e) => e.needsFile)}
              />
            ) : selected ? (
              <EntryEditor key={selected.id} entry={selected} duplicates={duplicates[selected.id]} entries={entries} desktop={desktop} />
            ) : null}
            <UrlTester entries={entries} />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ImportForm({ onImported, disabled, firstOne, hasWaiting }: { onImported: (entry: CertificateEntry) => void; disabled: boolean; firstOne: boolean; hasWaiting: boolean }) {
  const [name, setName] = useState("");
  const [certPath, setCertPath] = useState("");
  const [keyPath, setKeyPath] = useState("");
  const [caPath, setCaPath] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [patterns, setPatterns] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isPfx = /\.(p12|pfx)$/i.test(certPath);
  const lines = patterns.split("\n").map((l) => l.trim()).filter(Boolean);
  const patternProblems = lines.map(patternError).filter((p): p is string => p !== null);

  const browse = async (what: "cert" | "key" | "ca") => {
    const filters =
      what === "cert"
        ? [{ name: "Certificates", extensions: ["pem", "crt", "cer", "pfx", "p12"] }]
        : what === "key"
          ? [{ name: "Private keys", extensions: ["key", "pem"] }]
          : [{ name: "CA certificates", extensions: ["pem", "crt", "cer"] }];
    const picked = await open({ multiple: false, directory: false, filters });
    if (typeof picked !== "string") return;
    if (what === "cert") {
      setCertPath(picked);
      if (!name.trim()) setName(picked.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, "") ?? "");
    } else if (what === "key") setKeyPath(picked);
    else setCaPath(picked);
  };

  const canImport = !disabled && !busy && (certPath || caPath) && (lines.length > 0 || hasWaiting) && patternProblems.length === 0;

  const submit = async () => {
    setBusy(true);
    setError(null);
    const id = newId();
    try {
      const imported = await importCertificate({
        id,
        certPath: certPath || undefined,
        keyPath: !isPfx && keyPath ? keyPath : undefined,
        caPath: caPath || undefined,
        passphrase: passphrase || undefined,
      });
      onImported({
        id,
        name: name.trim() || (imported.client?.details.subject ?? imported.ca?.details.subject ?? "Certificate"),
        enabled: true,
        patterns: lines,
        client: imported.client,
        ca: imported.ca,
      });
    } catch (e) {
      setError(typeof e === "string" ? e : e instanceof Error ? e.message : "Could not import the certificate.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="cert-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (canImport) void submit();
      }}
    >
      <h4>Add a certificate</h4>
      {firstOne && (
        <p className="muted small">
          A certificate is sent automatically with every request, test and flow step whose HTTPS address matches one of its patterns. Files are copied into the app, so moving the originals later does not break anything.
        </p>
      )}
      <div className="cert-field">
        <Label className="text-xs text-muted-foreground">Name</Label>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme staging mTLS" />
      </div>
      <FileField label="Client certificate" hint=".pem .crt .cer .pfx .p12" value={certPath} onBrowse={() => browse("cert")} onClear={() => setCertPath("")} disabled={disabled} />
      {certPath && !isPfx && <FileField label="Private key" hint="only if it is not inside the certificate file" value={keyPath} onBrowse={() => browse("key")} onClear={() => setKeyPath("")} disabled={disabled} />}
      {certPath && (
        <div className="cert-field">
          <Label className="text-xs text-muted-foreground">Passphrase</Label>
          <PasswordInput value={passphrase} onChange={(e) => setPassphrase(e.target.value)} placeholder={isPfx ? ".pfx/.p12 passphrase" : "only if the key is encrypted"} autoComplete="off" />
          <small className="muted">Kept in your system keychain, not in the app's files.</small>
        </div>
      )}
      <FileField label="CA certificate (optional)" hint="trust a private or self-signed server" value={caPath} onBrowse={() => browse("ca")} onClear={() => setCaPath("")} disabled={disabled} />
      <div className="cert-field">
        <Label className="text-xs text-muted-foreground">Use for these addresses (one per line){hasWaiting ? ". Can stay empty when finishing an entry that needs its file." : ""}</Label>
        <Textarea value={patterns} onChange={(e) => setPatterns(e.target.value)} rows={3} spellCheck={false} placeholder={"api.acme.com\n*.staging.acme.com\napi.acme.com:8443/v2"} className="font-mono text-xs" />
        {patternProblems.length > 0 && <small className="cert-error">{patternProblems[0]}</small>}
      </div>
      {error && <p className="cert-error">{error}</p>}
      <div className="cert-actions">
        <Button type="submit" size="sm" disabled={!canImport}>
          {busy ? "Importing…" : "Import"}
        </Button>
      </div>
    </form>
  );
}

function FileField({ label, hint, value, onBrowse, onClear, disabled }: { label: string; hint: string; value: string; onBrowse: () => void; onClear: () => void; disabled: boolean }) {
  return (
    <div className="cert-field">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <div className="cert-file flex items-center gap-2">
        <Input readOnly value={value} placeholder={hint} aria-label={label} title={value} />
        <Button type="button" variant="secondary" size="sm" onClick={onBrowse} disabled={disabled}>
          Choose…
        </Button>
        {value && (
          <Button type="button" variant="outline" size="sm" onClick={onClear} aria-label={`Clear ${label}`}>
            Clear
          </Button>
        )}
      </div>
    </div>
  );
}

function Details({ title, details }: { title: string; details: CertDetails }) {
  return (
    <dl className="cert-details">
      <dt>{title}</dt>
      <dd>{details.subject}</dd>
      <dt>Issuer</dt>
      <dd>{details.issuer}</dd>
      <dt>Valid</dt>
      <dd>
        {formatDate(details.notBefore * 1000)} to {formatDate(details.notAfter * 1000)} <ExpiryBadge notAfter={details.notAfter} />
      </dd>
      <dt>SHA-256</dt>
      <dd className="mono cert-fingerprint">{formatFingerprint(details.sha256)}</dd>
    </dl>
  );
}

function EntryEditor({ entry, duplicates, entries, desktop }: { entry: CertificateEntry; duplicates?: string[]; entries: CertificateEntry[]; desktop: boolean }) {
  const toast = useToast();
  const [patternText, setPatternText] = useState(entry.patterns.join("\n"));
  const [passphrase, setPassphrase] = useState("");
  const [passphraseError, setPassphraseError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const update = (patch: Partial<CertificateEntry>) => saveCertificates(entries.map((e) => (e.id === entry.id ? { ...e, ...patch } : e)));
  const lines = patternText.split("\n").map((l) => l.trim()).filter(Boolean);
  const problems = lines.map((l) => [l, patternError(l)] as const).filter(([, p]) => p !== null);

  const remove = async () => {
    try {
      await deleteCertificateFiles(entry.id);
    } catch {
      // The entry goes either way; leftover files are only wasted space.
    }
    saveCertificates(entries.filter((e) => e.id !== entry.id));
    toast.show({ message: `Deleted certificate "${entry.name || "(unnamed)"}"` });
  };

  const changePassphrase = async () => {
    try {
      await setCertificatePassphrase(entry.id, passphrase);
      setPassphrase("");
      setPassphraseError(null);
      toast.show({ message: "Passphrase updated" });
    } catch (e) {
      setPassphraseError(typeof e === "string" ? e : "Could not use that passphrase.");
    }
  };

  return (
    <div className="cert-entry">
      <div className="env-edit-head flex items-center gap-2">
        <Input value={entry.name} onChange={(e) => update({ name: e.target.value })} aria-label="Certificate name" className="flex-1" />
        <div className="cert-enabled flex items-center gap-1.5">
          <Checkbox id={`cert-enabled-${entry.id}`} checked={entry.enabled} disabled={entry.needsFile} onCheckedChange={(c) => update({ enabled: c === true })} />
          <Label htmlFor={`cert-enabled-${entry.id}`} className="cursor-pointer text-xs font-normal text-foreground">Enabled</Label>
        </div>
        {confirmDelete ? (
          <Button type="button" variant="destructive" size="sm" onClick={() => void remove()}>
            Delete for good
          </Button>
        ) : (
          <Button type="button" variant="outline" size="sm" className="text-destructive hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive" onClick={() => setConfirmDelete(true)} onBlur={() => setConfirmDelete(false)}>
            Delete
          </Button>
        )}
      </div>

      {entry.needsFile && (
        <p className="cert-note warn">
          This entry came from a workspace file without the certificate files, so it is switched off. Use <strong>+ Add certificate</strong> to import the same certificate: this entry is filled in and switched on by its fingerprint.
        </p>
      )}
      <div className="cert-field">
        <Label className="text-xs text-muted-foreground">Use for these addresses (one per line)</Label>
        <Textarea
          value={patternText}
          rows={3}
          spellCheck={false}
          className="font-mono text-xs"
          onChange={(e) => {
            setPatternText(e.target.value);
            const next = e.target.value.split("\n").map((l) => l.trim()).filter(Boolean);
            if (next.every((l) => patternError(l) === null)) update({ patterns: next });
          }}
        />
        {problems.map(([line, message]) => (
          <small key={line} className="cert-error">
            {line}: {message}
          </small>
        ))}
        {lines.length === 0 && <small className="cert-error">Add at least one address, or this certificate is never used.</small>}
        {duplicates && duplicates.length > 0 && (
          <small className="cert-warn">Also used by {duplicates.join(", ")} for the same address. The one higher in the list wins.</small>
        )}
      </div>

      {entry.client && (
        <>
          <Details title={`Client certificate (${entry.client.format === "pkcs12" ? ".pfx/.p12" : "PEM"})`} details={entry.client.details} />
          {entry.client.keyUnencrypted && <p className="cert-note warn">This private key has no passphrase. It is stored in the app's data folder, readable by your user account only.</p>}
          {entry.client.hasPassphrase && desktop && (
            <div className="cert-field">
              <Label className="text-xs text-muted-foreground">Change passphrase</Label>
              <div className="cert-file flex items-center gap-2">
                <PasswordInput value={passphrase} onChange={(e) => setPassphrase(e.target.value)} placeholder="New passphrase" autoComplete="off" />
                <Button type="button" variant="secondary" size="sm" onClick={() => void changePassphrase()} disabled={!passphrase}>
                  Save
                </Button>
              </div>
              {passphraseError && <small className="cert-error">{passphraseError}</small>}
            </div>
          )}
        </>
      )}
      {entry.ca && (
        <>
          <Details title={`CA certificate${entry.ca.count > 1 ? ` (1 of ${entry.ca.count})` : ""}`} details={entry.ca.details} />
          <div className="cert-enabled flex items-center gap-2">
            <Checkbox id={`cert-ca-only-${entry.id}`} checked={!!entry.caOnly} onCheckedChange={(c) => update({ caOnly: c === true })} />
            <Label htmlFor={`cert-ca-only-${entry.id}`} className="cursor-pointer text-xs font-normal text-foreground">
              Trust only this CA for these addresses (ignore the system's trusted roots)
            </Label>
          </div>
        </>
      )}
    </div>
  );
}

/** Type a URL and see which certificate would be used, and why. */
function UrlTester({ entries }: { entries: CertificateEntry[] }) {
  const [url, setUrl] = useState("");
  const match = url.trim() ? matchCertificate(url.trim(), entries) : null;
  let result: React.ReactNode = null;
  if (match) {
    if (match.client) {
      result = (
        <>
          Uses <strong>{match.client.name || "(unnamed)"}</strong> (matched <code>{match.clientPattern}</code>)
          {match.ties.length > 0 && <span className="cert-warn"> · also matches {match.ties.map((t) => t.name).join(", ")}; the first in the list wins</span>}
        </>
      );
    } else if (match.insecure) result = "Matches, but this is an http address. Certificates are only used for https.";
    else if (match.cas.length > 0) result = `No client certificate. Trusts ${match.cas.length === 1 ? "the CA" : "the CAs"} of ${match.cas.map((c) => c.name).join(", ")}.`;
    else result = url.includes("{{") ? "Fill in the {{placeholders}} first: matching uses the final address." : "No certificate matches this address.";
  }
  return (
    <div className="cert-tester border-t border-border pt-3">
      <div className="cert-field">
        <Label className="text-xs text-muted-foreground">Test an address</Label>
        <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://api.acme.com/v2/users" spellCheck={false} className="font-mono text-xs" />
      </div>
      {result && <p className="small cert-result">{result}</p>}
    </div>
  );
}
