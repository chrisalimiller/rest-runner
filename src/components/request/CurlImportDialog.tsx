import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Terminal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import type { CertificateEntry } from "../../lib/certificates";
import { detectDialect, parseCurl, type CurlCommand, type CurlDialect, type CurlParse } from "../../lib/curlImport";
import { matchVariables, type VarSwap } from "../../lib/curlVariables";
import { type Collection, type Destination } from "../../lib/collections";
import type { Environment } from "../../lib/environments";
import { currentMasker } from "../../lib/secrets";
import { tokenPreview } from "../../lib/secretsUi";
import type { KeyValue, RequestDef } from "../../lib/types";
import { destKey, DestinationPicker, NEW_COLLECTION, parseKey, type DestinationChoice } from "../CollectionDialogs";
import { RevealButton } from "../shell/RevealButton";
import { WithPlaceholders } from "./RequestEditor";
import "./curlImport.css";
import { formatDate } from "../../lib/format";

/** What the person chose in the dialog. App turns it into tabs and saved requests. */
export interface CurlImportChoice {
  /** The commands to create, with any name changes applied. */
  commands: CurlCommand[];
  useVars: boolean;
  /** One command: a new tab or the current tab, and whether to also save it. */
  openIn: "new" | "active";
  save: DestinationChoice | null;
  /** Several commands: separate new tabs, or saved in a collection (inside a new folder when `folderName` is not empty). */
  place: "tabs" | "collection";
  destination: DestinationChoice;
  folderName: string;
}

interface Props {
  initialText: string;
  initialOpenIn: "new" | "active";
  /** Pre-selects Save to; `saveTicked` also ticks it. */
  initialDest: Destination | null;
  saveTicked: boolean;
  collections: Collection[];
  environment: Environment | null;
  certificates: readonly CertificateEntry[];
  onCreate: (choice: CurlImportChoice) => void;
  onClose: () => void;
  onEdit: () => void;
}

type ReadAs = "auto" | CurlDialect;

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function defaultFolderName(now = new Date()): string {
  return `Pasted ${formatDate(now, { year: false })}`;
}

function rowsText(rows: KeyValue[], sep: string, mask: (s: string) => string): string[] {
  return rows.filter((r) => r.key !== "").map((r) => mask(`${r.key}${sep}${r.value}`));
}

function bodyText(def: RequestDef): React.ReactNode {
  if (def.bodyMode === "none") return <span className="muted">None</span>;
  if (def.bodyMode === "urlencoded") return `Form · ${def.formBody.filter((r) => r.key !== "").length} fields`;
  if (def.bodyMode === "text") return `Text · ${def.body.length} characters`;
  let valid = true;
  try {
    JSON.parse(def.body.replace(/\{\{[^}]*\}\}/g, '"x"'));
  } catch {
    valid = false;
  }
  return (
    <>
      Raw JSON · <span className={valid ? "curl-ok" : "curl-bad"}>{valid ? "valid" : "not valid JSON"}</span>
    </>
  );
}

function Preview({ def, command, name, onName, mask }: { def: RequestDef; command: CurlCommand; name: string; onName: (n: string) => void; mask: (s: string) => string }) {
  const params = rowsText(def.params, " = ", mask);
  const headers = rowsText(def.headers, ": ", mask);
  const auth = def.auth;
  // Holds the token that was revealed, so editing the command hides the next one again.
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const tokenShown = auth.type === "bearer" && auth.token === revealedToken;
  const token = auth.type === "bearer" ? tokenPreview(auth.token, tokenShown) : null;
  return (
    <>
      <div className="curl-name">
        <Label htmlFor="curl-req-name" className="w-12 shrink-0 text-muted-foreground font-normal">
          Name
        </Label>
        <Input
          id="curl-req-name"
          value={name}
          onChange={(e) => onName(e.target.value)}
          aria-label="Request name"
          className="flex-1 h-8"
        />
      </div>
      <div className="curl-url mono">
        <span className={`method m-${def.method.toLowerCase()}`}>{def.method}</span>
        <span className="curl-url-text">
          <WithPlaceholders text={mask(def.url)} />
        </span>
      </div>
      <dl className="curl-facts">
        <dt>Params</dt>
        <dd className="mono">{params.length ? params.map((p) => <div key={p}>{p}</div>) : <span className="muted">None</span>}</dd>
        <dt>Auth</dt>
        <dd>
          {token && (
            <div className="curl-token">
              Bearer · <span className="mono">{token.text}</span>
              {token.canReveal && <RevealButton shown={tokenShown} onToggle={() => setRevealedToken(tokenShown || auth.type !== "bearer" ? null : auth.token)} subject="token" />}
            </div>
          )}
          {auth.type === "basic" && <>Basic · <span className="mono">{mask(auth.username)}</span> / ••••••</>}
          {auth.type === "none" && <span className="muted">None</span>}
          {auth.type === "apikey" && <>API key</>}
        </dd>
        <dt>Headers</dt>
        <dd className="mono">{headers.length ? headers.map((h) => <div key={h}>{h}</div>) : <span className="muted">None</span>}</dd>
        <dt>Body</dt>
        <dd>{bodyText(def)}</dd>
      </dl>
      <CommandNotes command={command} />
    </>
  );
}

function CommandNotes({ command }: { command: CurlCommand }) {
  if (command.notes.length === 0) return null;
  return (
    <ul className="curl-notes">
      {command.notes.map((n, i) => (
        <li key={i}>
          <span className={`curl-mark ${n.level === "warn" ? "warn" : "muted"}`}>{n.level === "warn" ? "!" : "·"}</span> {n.text}
        </li>
      ))}
    </ul>
  );
}

function errorFor(parsed: CurlParse, text: string): { title: string; body: string } | null {
  if (parsed.ok) return null;
  if (parsed.line !== undefined) return { title: "Can't read the command", body: parsed.error };
  const first = text.trim().split(/\s+/, 1)[0] ?? "";
  const fetchLike = /^(fetch|await|Invoke-WebRequest|Invoke-RestMethod|\$)/i.test(first);
  return {
    title: "Not a curl command",
    body: `This doesn't start with curl.${fetchLike ? ' In DevTools use Copy › Copy as cURL (bash or cmd), not "Copy as fetch" or "Copy as PowerShell".' : ""}`,
  };
}

/** Import from cURL: paste text, see the request it makes, then open it, replace the current tab, or save it. Several commands show a list. */
export function CurlImportDialog({ initialText, initialOpenIn, initialDest, saveTicked, collections, environment, certificates, onCreate, onClose, onEdit }: Props) {
  const [text, setText] = useState(initialText);
  const [readAs, setReadAs] = useState<ReadAs>("auto");
  const [useVars, setUseVars] = useState(true);
  const [openIn, setOpenIn] = useState<"new" | "active">(initialOpenIn);
  const [place, setPlace] = useState<"tabs" | "collection">("collection");
  const [save, setSave] = useState(saveTicked);
  const firstDest = initialDest ?? (collections[0] ? { collectionId: collections[0].id, folderId: null } : null);
  const [target, setTarget] = useState(firstDest ? destKey(firstDest) : NEW_COLLECTION);
  const [newCollection, setNewCollection] = useState(collections.length === 0 ? "My requests" : "");
  const [folderName, setFolderName] = useState(defaultFolderName);
  const [editing, setEditing] = useState(false);
  const [names, setNames] = useState<Record<number, string>>({});
  const [skipped, setSkipped] = useState<Record<number, boolean>>({});
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const debounced = useDebounced(text, 150);
  const detected = useMemo(() => detectDialect(debounced), [debounced]);
  const parsed = useMemo<CurlParse | null>(
    () => (debounced.trim() === "" ? null : parseCurl(debounced, { dialect: readAs === "auto" ? undefined : readAs, certificates })),
    [debounced, readAs, certificates],
  );
  useEffect(() => {
    setNames({});
    setSkipped({});
  }, [parsed]);

  const entries = parsed?.ok ? parsed.commands : [];
  const mask = useMemo(() => currentMasker(), [parsed]);
  const env = environment;
  const swapsFor = (c: CurlCommand) => (env ? matchVariables(c.def, env.vars) : { def: c.def, swaps: [] as VarSwap[] });
  const okCommands = entries.map((e, i) => ({ e, i })).filter((x): x is { e: CurlCommand; i: number } => x.e.ok);
  const multi = entries.length > 1;
  const showList = multi && !editing;
  const anySwaps = okCommands.some(({ e }) => swapsFor(e).swaps.length > 0);
  const chosen = okCommands.filter(({ i }) => !skipped[i]);
  const error = errorFor(parsed ?? { ok: true, dialect: "bash", commands: [], skipped: [] }, text);
  const singleFail = parsed?.ok && entries.length === 1 && !entries[0].ok ? (entries[0] as { error: string }).error : null;

  const destChoice = (): DestinationChoice => (target === NEW_COLLECTION ? { newCollection: newCollection.trim() } : { dest: parseKey(target) });
  const destValid = target !== NEW_COLLECTION || newCollection.trim() !== "";
  const saveActive = multi ? place === "collection" : save && openIn === "new";
  const canCreate = chosen.length > 0 && (!saveActive || destValid);

  const submit = () => {
    if (!canCreate) return;
    onCreate({
      commands: chosen.map(({ e, i }) => (names[i] === undefined ? e : { ...e, def: { ...e.def, name: names[i].trim() || e.def.name } })),
      useVars: useVars && anySwaps,
      openIn,
      save: !multi && save && openIn === "new" ? destChoice() : null,
      place: multi ? place : "tabs",
      destination: destChoice(),
      folderName: folderName.trim(),
    });
  };

  const single = okCommands.length === 1 && !multi ? okCommands[0] : null;
  const singleView = single ? swapsFor(single.e) : null;
  const singleDef = single && singleView ? (useVars ? singleView.def : single.e.def) : null;
  const dialectLabel = detected === "cmd" ? "cmd" : "Bash";
  const envName = env?.name || "the selected environment";

  const varsBox =
    anySwaps && env ? (
      <div className="curl-vars">
        <Label className="check-row cursor-pointer font-normal">
          <Checkbox checked={useVars} onCheckedChange={(c) => setUseVars(c === true)} />
          <strong>Use {envName} variables where the values match</strong>
        </Label>
        {useVars && (
          <ul className="curl-swaps mono">
            {[...new Map(okCommands.flatMap(({ e }) => swapsFor(e).swaps).map((s) => [s.name, s])).values()].map((s) => (
              <li key={s.name}>
                <span className="muted curl-swap-from">{s.secret ? "••••••" : mask(s.value)}</span>{" "}
                <ArrowRight className="inline size-3 text-muted-foreground" aria-label="→" />{" "}
                <span className="curl-var">{`{{${s.name}}}`}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="muted small">Only whole values or a URL's start are matched. Untick to keep everything literal.</div>
      </div>
    ) : null;

  const footer = (
    <div className="curl-foot">
      {multi ? (
        <>
          <span className="text-xs text-muted-foreground">Put them</span>
          <Tabs variant="segmented" size="sm" value={place} onValueChange={(v) => { onEdit(); setPlace(v as "tabs" | "collection"); }} className="gap-0">
            <TabsList aria-label="Put them">
              <TabsTrigger value="tabs" className="px-2">
                In {chosen.length} new tab{chosen.length === 1 ? "" : "s"}
              </TabsTrigger>
              <TabsTrigger value="collection" className="px-2">
                In a collection
              </TabsTrigger>
            </TabsList>
          </Tabs>
          {place === "collection" && (
            <>
              <DestinationPicker compact collections={collections} value={target} onChange={setTarget} newName={newCollection} onNewNameChange={setNewCollection} />
              <span className="text-xs text-muted-foreground">folder</span>
              <Input value={folderName} onChange={(e) => setFolderName(e.target.value)} aria-label="New folder name" className="curl-folder h-7 text-xs" placeholder="(none)" />
            </>
          )}
        </>
      ) : (
        <>
          <span className="text-xs text-muted-foreground">Open in</span>
          <Tabs variant="segmented" size="sm" value={openIn} onValueChange={(v) => { onEdit(); setOpenIn(v as "new" | "active"); }} className="gap-0">
            <TabsList aria-label="Open in">
              <TabsTrigger value="new" className="px-2">
                New tab
              </TabsTrigger>
              <TabsTrigger value="active" className="px-2">
                This tab
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <span className="curl-foot-sep" aria-hidden="true" />
          <Label className="check-row cursor-pointer text-xs font-normal" title={openIn === "active" ? "Pick New tab to also save the request" : undefined}>
            <Checkbox checked={save && openIn === "new"} disabled={openIn === "active"} onCheckedChange={(c) => setSave(c === true)} /> Save to
          </Label>
          <DestinationPicker compact disabled={!save || openIn === "active"} collections={collections} value={target} onChange={setTarget} newName={newCollection} onNewNameChange={setNewCollection} />
        </>
      )}
      <span className="curl-foot-gap" />
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" size="sm" className="curl-create-btn" onClick={submit} disabled={!canCreate}>
          {multi ? `Create ${chosen.length} request${chosen.length === 1 ? "" : "s"}` : "Create request"}
        </Button>
      </div>
    </div>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="curl-modal w-[min(1120px,96vw)] sm:max-w-[1120px] h-[min(560px,84vh)] p-0 flex flex-col gap-0 overflow-hidden"
        aria-label="Import from cURL"
        onChange={onEdit}
        onOpenAutoFocus={(e) => {
          if (!showList) {
            e.preventDefault();
            textareaRef.current?.focus();
          }
        }}
      >
        <DialogHeader className="flex-row items-center gap-3.5 px-5 py-3.5 pr-12 border-b border-border/80 space-y-0">
          <DialogTitle className="shrink-0">Import from cURL</DialogTitle>
          {multi ? (
            <Badge variant="secondary" className="shrink-0">
              {entries.length} commands found
            </Badge>
          ) : (
            <DialogDescription className="border-l border-border/80 pl-3.5 text-xs truncate">
              Paste one or more curl commands. Bash and Windows cmd styles both work.
            </DialogDescription>
          )}
          <span className="curl-foot-gap" />
          {multi && (
            <Button variant="outline" size="sm" onClick={() => setEditing((e) => !e)}>
              {editing ? "Show list" : "Edit text"}
            </Button>
          )}
        </DialogHeader>

        {showList ? (
          <div className="flex-1 min-h-0 overflow-auto flex flex-col gap-3 px-5 py-4">
            <span className="curl-label">Each command becomes one request</span>
            <div className="rounded-md border border-border overflow-hidden">
              <Table className="text-xs">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10">
                      <Checkbox
                        aria-label="Select all"
                        checked={okCommands.length > 0 && chosen.length === okCommands.length}
                        onCheckedChange={(c) => setSkipped(Object.fromEntries(okCommands.map(({ i }) => [i, c !== true])))}
                      />
                    </TableHead>
                    <TableHead className="w-20">Method</TableHead>
                    <TableHead>URL</TableHead>
                    <TableHead className="w-52">Name</TableHead>
                    <TableHead className="w-20">Notes</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {entries.map((e, i) =>
                    e.ok ? (
                      <TableRow key={i}>
                        <TableCell>
                          <Checkbox
                            aria-label={`Include ${i + 1}`}
                            checked={!skipped[i]}
                            onCheckedChange={(c) => setSkipped((s) => ({ ...s, [i]: c !== true }))}
                          />
                        </TableCell>
                        <TableCell className={`mono method m-${e.def.method.toLowerCase()}`}>{e.def.method}</TableCell>
                        <TableCell className="mono curl-cell-url" title={e.def.url}>
                          <WithPlaceholders text={mask((useVars ? swapsFor(e).def : e.def).url)} />
                        </TableCell>
                        <TableCell>
                          <Input
                            value={names[i] ?? e.def.name}
                            onChange={(ev) => setNames((n) => ({ ...n, [i]: ev.target.value }))}
                            aria-label={`Name ${i + 1}`}
                            className="h-7 text-xs"
                          />
                        </TableCell>
                        <TableCell className={e.notes.some((n) => n.level === "warn") ? "curl-note-count" : "muted"}>
                          {e.notes.filter((n) => n.level === "warn").length > 0 ? `${e.notes.filter((n) => n.level === "warn").length} note${e.notes.filter((n) => n.level === "warn").length === 1 ? "" : "s"}` : "–"}
                        </TableCell>
                      </TableRow>
                    ) : (
                      <TableRow key={i} className="curl-row-bad">
                        <TableCell />
                        <TableCell colSpan={4} className="curl-bad">
                          Line {e.line}: {e.error}
                        </TableCell>
                      </TableRow>
                    ),
                  )}
                </TableBody>
              </Table>
            </div>
            <div className="curl-multi-lower">
              <div className="curl-card">
                {okCommands.some(({ e }) => e.notes.some((n) => n.level === "warn")) ? (
                  okCommands
                    .filter(({ e }) => e.notes.some((n) => n.level === "warn"))
                    .map(({ e, i }) => (
                      <div key={i}>
                        <strong>{names[i] ?? e.def.name} · notes</strong>
                        <CommandNotes command={{ ...e, notes: e.notes.filter((n) => n.level === "warn") }} />
                      </div>
                    ))
                ) : (
                  <span className="muted">No notes.</span>
                )}
              </div>
              {varsBox && <div className="curl-card">{varsBox}</div>}
            </div>
            {parsed?.ok && parsed.skipped.length > 0 && (
              <div className="muted small">
                Skipped lines between the commands: <span className="mono">{parsed.skipped.join("  ·  ")}</span>
              </div>
            )}
            <div className="muted small">
              Commands are split where a new line starts with <span className="mono">curl</span>. Shell lines between them (like <span className="mono">export TOKEN=…</span> or comments) are skipped.
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex curl-split">
            <div className="curl-pane">
              <div className="curl-pane-head">
                <span className="curl-label">Command</span>
                <span className="curl-foot-gap" />
                <span className="text-xs text-muted-foreground">Read as</span>
                <Tabs variant="segmented" size="sm" value={readAs} onValueChange={(v) => { onEdit(); setReadAs(v as ReadAs); }} className="gap-0">
                  <TabsList aria-label="Read as">
                    <TabsTrigger value="auto" className="px-2">
                      Auto · {dialectLabel}
                    </TabsTrigger>
                    <TabsTrigger value="bash" className="px-2">
                      Bash
                    </TabsTrigger>
                    <TabsTrigger value="cmd" className="px-2">
                      cmd
                    </TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>
              <Textarea
                ref={textareaRef}
                className={`curl-text mono flex-1 min-h-[160px] resize-none text-xs leading-relaxed ${error ? "bad border-destructive" : ""}`}
                value={text}
                onChange={(e) => setText(e.target.value)}
                aria-label="cURL command"
                spellCheck={false}
                autoFocus
                placeholder={"curl 'https://api.example.com/v1/items' \\\n  -H 'Accept: application/json'"}
              />
              <div className="muted small">Tip: in Chrome or Edge DevTools, right-click a request and choose Copy › Copy as cURL.</div>
            </div>
            <div className="curl-pane curl-preview">
              {error ? (
                <div className="curl-error" role="alert">
                  <strong>{error.title}</strong>
                  <span>{error.body}</span>
                </div>
              ) : singleFail ? (
                <div className="curl-error" role="alert">
                  <strong>Can't use this command</strong>
                  <span>{singleFail}</span>
                </div>
              ) : single && singleDef ? (
                <>
                  <span className="curl-label">Preview: the request that will be created</span>
                  <Preview def={singleDef} command={single.e} name={names[single.i] ?? single.e.def.name} onName={(n) => setNames({ [single.i]: n })} mask={mask} />
                  {varsBox}
                </>
              ) : multi ? (
                <div className="muted text-sm">
                  {entries.length} commands found.{" "}
                  <Button variant="link" size="xs" className="h-auto p-0" onClick={() => setEditing(false)}>
                    Show list
                  </Button>
                </div>
              ) : (
                <div className="curl-empty">
                  <Terminal className="size-5 text-muted-foreground/75 mb-1" aria-hidden />
                  <strong className="curl-empty-title">Request preview</strong>
                  <span className="muted small">Paste a cURL command to inspect the request here.</span>
                </div>
              )}
            </div>
          </div>
        )}
        {footer}
      </DialogContent>
    </Dialog>
  );
}
