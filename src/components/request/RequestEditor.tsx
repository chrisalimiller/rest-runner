import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Check } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePanelFade } from "../useTabMotion";
import { findLiteralSecrets } from "../../lib/redactStorage";
import { requestToCurl, type CurlShell } from "../../lib/curl";
import { applyGraphqlTemplate, buildGraphqlBody, graphqlWithoutComments } from "../../lib/graphql";
import { formatGraphql, findGraphqlProblem } from "../../lib/graphqlFormat";
import { findJsonProblem, formatJson, stripJsonComments } from "../../lib/jsonFormat";
import { unresolvedPlaceholders } from "../../lib/request";
import { authConfigured, BODY_LABELS, bodyModePatch, loadEditorTab, methodPatch, resolvedUrl, rowCounts, splitPlaceholders, type DetailsTab } from "../../lib/requestSummary";
import { currentMasker } from "../../lib/secrets";
import { load, save } from "../../lib/storage";
import { applyJsonTemplate, applyTemplate, findPlaceholders, type Vars } from "../../lib/template";
import { type CopyPayload } from "../../lib/copyFormats";
import { MethodSelect } from "../MethodSelect";
import { HTTP_METHODS, type BodyMode, type RequestDef } from "../../lib/types";
import { AuthEditor } from "../AuthEditor";
import { BodyEditor } from "../BodyEditor";
import { CopyMenu } from "../CopyMenu";
import { PencilIcon } from "../shell/Icons";
import { KeyValueEditor } from "../KeyValueEditor";
import { ScriptEditor } from "../testing/ScriptEditor";
import { OverflowMenu, type MenuItem } from "../shell/OverflowMenu";
import { useToast } from "../shell/Toast";
import { useCertificates } from "../CertificatesDialog";
import type { RequestPart } from "../../lib/testing/requestSame";
import { CertificateChip } from "./CertificateChip";
import { CurlPanel } from "./CurlPanel";
import { RequestTabs, tabDomId } from "./RequestDetails";
import { usesPostman } from "../../lib/postmanScripts";
import { UrlInput } from "./UrlInput";

interface Props {
  def: RequestDef;
  onChange: (patch: Partial<RequestDef>) => void;
  envVars: Vars;
  /** Presentation-only variables, including any placeholders supplied by an active CSV. */
  placeholderVars?: Vars;
  /** Name of the environment the values come from, or undefined for none. */
  envName?: string;
  /** Moves a plain-text auth credential into a secret variable of the active environment (path from findLiteralSecrets). */
  onConvertLiteral?: (path: string) => void;
  /** Enter in the URL box. */
  onEnter?: () => void;
  /** Where the selected tab is remembered. */
  detailsKey: string;
  urlPlaceholder?: string;
  /** Variables set by scripts on earlier sends, shown under the script editor. */
  scriptVars?: Vars;
  /** Extra line under the script editor, e.g. how request scripts mix with a test case's. */
  scriptsNote?: string;
  /** Opens the Variables sidebar (the unfilled-placeholder dot and the Scripts tab link to it). */
  /** Opens the Variables sidebar; "all" lists every variable (script variables included) instead of only the ones this request uses. */
  onOpenVariables?: (show?: "all") => void;
  /** The Send button, shown at the right of the URL row. Left out where the request is not sent from here. */
  sendSlot?: React.ReactNode;
  /** Items at the top of the ⋯ menu next to Send (Save and the like). The URL and cURL items follow. Without them there is no ⋯ menu. */
  menuItems?: MenuItem[];
  /** A curl command was pasted into the URL box. Return true when it was used (the text is then not pasted). */
  onPasteCurl?: (text: string) => boolean;
  /** Shown under the URL row, e.g. what a cURL import did. */
  banner?: React.ReactNode;
  /** The parts that a test case changes from its saved request. */
  changed?: ReadonlySet<RequestPart>;
  /** Adds "Replace from cURL…" to the ⋯ menu. */
  onReplaceFromCurl?: () => void;
}

const POSTMAN_WARNING = "Uses Postman pm.* calls; this script will not run until they are converted";

/** The dot after a script tab name; amber when the script still uses Postman calls. */
function scriptMark(script: string | undefined) {
  if (!(script ?? "").trim()) return null;
  return usesPostman(script ?? "") ? (
    <span className="req-details-mark mark-dot warn" title={POSTMAN_WARNING}>
      <span className="inline-block size-1.5 shrink-0 rounded-full bg-[var(--warn)]" aria-hidden />
    </span>
  ) : (
    <span className="req-details-mark mark-dot">
      <span className="inline-block size-1.5 shrink-0 rounded-full bg-[var(--accent)]" aria-hidden />
    </span>
  );
}

/** The Scripts tab: Pre-request / Post-response switch, the editor, and the variables scripts have set. */
function ScriptsPanel({ def, onChange, scriptVars, onOpenVariables, scriptsNote }: Pick<Props, "def" | "onChange" | "scriptVars" | "onOpenVariables" | "scriptsNote">) {
  const [phase, setPhase] = useState<"pre" | "post">(() => ((def.preScript ?? "").trim() === "" && (def.postScript ?? "").trim() !== "" ? "post" : "pre"));
  const varNames = Object.keys(scriptVars ?? {});
  // An emptied script is removed so the request matches its saved copy again.
  const set = (key: "preScript" | "postScript", value: string) => onChange({ [key]: value.trim() === "" ? undefined : value });
  return (
    <div className="req-scripts">
      <Tabs variant="segmented" size="sm" value={phase} onValueChange={(v) => setPhase(v as "pre" | "post")} className="gap-0">
        <TabsList aria-label="Script">
          <TabsTrigger value="pre">
            Pre-request{scriptMark(def.preScript)}
          </TabsTrigger>
          <TabsTrigger value="post">
            Post-response{scriptMark(def.postScript)}
          </TabsTrigger>
        </TabsList>
      </Tabs>
      {phase === "pre" ? (
        <ScriptEditor key="pre" context="request" phase="pre" value={def.preScript ?? ""} onChange={(v) => set("preScript", v)} />
      ) : (
        <ScriptEditor key="post" context="request" phase="post" value={def.postScript ?? ""} onChange={(v) => set("postScript", v)} />
      )}
      {scriptsNote && <p className="muted small">{scriptsNote}</p>}
      {scriptVars && onOpenVariables && (
        <p className="small script-vars">
          <span className="muted">{varNames.length === 0 ? "No script variables yet." : `${varNames.length} script variable${varNames.length === 1 ? "" : "s"}.`}</span>{" "}
          <Button variant="link" size="xs" className="h-auto p-0" onClick={() => onOpenVariables("all")}>
            Open Variables
          </Button>
        </p>
      )}
    </div>
  );
}

/** Text with {{placeholders}} drawn in the placeholder style. */
export function WithPlaceholders({ text, vars }: { text: string; vars?: Vars }) {
  return (
    <>
      {splitPlaceholders(text, vars).map((p, i) =>
        p.placeholder ? (
          <span key={i} className={p.resolved === false ? "ph missing" : "ph"} title={p.resolved === false ? "No value for this yet" : undefined}>
            {p.text}
          </span>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

function useDebounced<A, B>(a: A, b: B, ms: number): { def: A; envVars: B } {
  const [v, setV] = useState({ def: a, envVars: b });
  // Keyed on the two values themselves (not a fresh object each render), so the timer only runs after a real change.
  useEffect(() => {
    if (v.def === a && v.envVars === b) return;
    const t = setTimeout(() => setV({ def: a, envVars: b }), ms);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a, b, ms]);
  return v;
}

const BODY_MODES: BodyMode[] = ["none", "json", "text", "urlencoded", "graphql"];
const CURL_OPEN_KEY = "rest-runner.curl-open";

/**
 * The request column: the URL row (with Send and the ⋯ menu), one row of tabs (Params, Auth, Headers, Body, Scripts),
 * and the open tab filling the rest of the height. The URL row never wraps. A request tab and the suite
 * "Edit request" dialog both use it.
 */
export function RequestEditor({ def, onChange, envVars, placeholderVars = envVars, envName, onConvertLiteral, onEnter, detailsKey, urlPlaceholder, scriptVars, scriptsNote, onOpenVariables, sendSlot, menuItems, onPasteCurl, banner, changed, onReplaceFromCurl }: Props) {
  const [stored, setStored] = useState<DetailsTab>(() => loadEditorTab(load<unknown>(detailsKey, null)));
  useEffect(() => {
    save(detailsKey, { tab: stored });
  }, [detailsKey, stored]);

  const [formatted, setFormatted] = useState(false);
  const formatTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(formatTimer.current), []);
  // A new body type is a new Format button; drop the confirmation of the old one.
  useEffect(() => {
    clearTimeout(formatTimer.current);
    setFormatted(false);
  }, [def.bodyMode]);
  const confirmFormat = () => {
    setFormatted(true);
    clearTimeout(formatTimer.current);
    formatTimer.current = setTimeout(() => setFormatted(false), 1400);
  };

  const methodAllowsBody = def.method !== "GET" && def.method !== "HEAD";
  const panelId = useId();
  const summaryId = useId();
  const changedId = useId();
  const changedInBar = [changed?.has("method") && "Method", changed?.has("url") && "URL"].filter(Boolean).join(" and ");
  const panelRef = useRef<HTMLDivElement>(null);
  const tabs: readonly DetailsTab[] = methodAllowsBody ? ["params", "auth", "headers", "body", "scripts"] : ["params", "auth", "headers", "scripts"];
  // GET and HEAD send no body, so a remembered Body tab shows Params instead.
  const tab: DetailsTab = tabs.includes(stored) ? stored : "params";
  usePanelFade(panelRef, tab);

  const toast = useToast();
  const copyToClipboard = (text: string, message: string) => {
    void navigator.clipboard?.writeText(text).then(() => toast.show({ message }));
  };
  const [curlOpen, setCurlOpen] = useState(() => load<boolean>(CURL_OPEN_KEY, false) === true);
  useEffect(() => {
    save(CURL_OPEN_KEY, curlOpen);
  }, [curlOpen]);

  const certificates = useCertificates();
  const urlInputs = useDebounced(def, envVars, 150);
  const finalUrl = resolvedUrl(urlInputs.def, urlInputs.envVars);
  const placeholderInputs = useDebounced(def, placeholderVars, 150);
  const unfilled = unresolvedPlaceholders(placeholderInputs.def, placeholderInputs.envVars);
  const unfilledNames = unfilled.map((n) => `{{${n}}}`).join(", ");

  // Warn-only: credentials typed in plain text. Recomputed only when headers or auth change.
  const literal = useMemo(() => {
    const found = findLiteralSecrets({ headers: def.headers, auth: def.auth });
    const headerRows = new Set<number>();
    let auth: string | undefined;
    for (const f of found) {
      const m = /^headers\[(\d+)\]/.exec(f.path);
      if (m) headerRows.add(Number(m[1]));
      else auth = f.path;
    }
    return { headerRows, auth };
  }, [def.headers, def.auth]);

  const problem = def.bodyMode === "json" ? findJsonProblem(def.body) : null;
  const set = <span className="inline-block size-1.5 shrink-0 rounded-full bg-[var(--accent)]" aria-hidden />;
  const marks: Record<DetailsTab, React.ReactNode> = {
    params: rowCounts(def.params).on ? String(rowCounts(def.params).on) : "",
    auth: authConfigured(def.auth) ? set : "",
    headers: rowCounts(def.headers).on ? String(rowCounts(def.headers).on) : "",
    body: def.bodyMode !== "none" ? BODY_LABELS[def.bodyMode] : "",
    scripts: (def.preScript ?? "").trim() || (def.postScript ?? "").trim() ? set : "",
  };
  const postmanWarning = usesPostman(def.preScript ?? "") || usesPostman(def.postScript ?? "") ? POSTMAN_WARNING : undefined;
  const noUrl = def.url.trim() === "";
  const bashCurl = requestToCurl(urlInputs.def, urlInputs.envVars, "bash", certificates);
  const cmdCurl = requestToCurl(urlInputs.def, urlInputs.envVars, "cmd", certificates);
  // The menu shows the settled request, which can be 150 ms behind typing; copying uses the one in the editor now.
  const copyCurl = (shell: CurlShell, message: string) => {
    const { command, notes } = requestToCurl(def, envVars, shell, certificates);
    if (command) copyToClipboard(command, message);
    else toast.show({ message: notes[0] });
  };
  const fullMenu: MenuItem[] | undefined = menuItems && [
    ...menuItems,
    { label: "Copy final URL", onSelect: () => copyToClipboard(finalUrl, "Copied the URL"), disabled: !finalUrl, separated: true },
    ...(onReplaceFromCurl ? [{ label: "Replace from cURL…", title: "Fill this request from a pasted curl command", onSelect: onReplaceFromCurl }] : []),
    { label: curlOpen ? "Hide cURL" : "Show cURL", onSelect: () => setCurlOpen((o) => !o) },
    {
      label: "Copy as cURL (Bash)",
      onSelect: () => copyCurl("bash", "Copied the cURL command (Bash)"),
      disabled: noUrl || !bashCurl.command,
      title: !bashCurl.command ? bashCurl.notes[0] : undefined,
    },
    {
      label: "Copy as cURL (Windows cmd)",
      onSelect: () => copyCurl("cmd", "Copied the cURL command (Windows cmd)"),
      disabled: noUrl || !cmdCurl.command,
      title: !cmdCurl.command ? cmdCurl.notes[0] : undefined,
    },
  ];

  const bodyCopyLanguage = def.bodyMode === "json" ? "json" : def.bodyMode === "graphql" ? "graphql" : "text";
  const bodyCopyPayload: CopyPayload = {
    raw: def.body,
    language: bodyCopyLanguage,
    resolveVariables: () => {
      const checkText =
        def.bodyMode === "json"
          ? stripJsonComments(def.body)
          : def.bodyMode === "graphql"
            ? graphqlWithoutComments(def.body)
            : def.body;
      const hasPlaceholders = findPlaceholders(checkText).length > 0;
      const resolved =
        def.bodyMode === "json"
          ? applyJsonTemplate(stripJsonComments(def.body), envVars)
          : def.bodyMode === "graphql"
            ? applyGraphqlTemplate(def.body, envVars)
            : applyTemplate(def.body, envVars);
      const mask = currentMasker();
      const masked = mask(resolved);
      const hasSecrets = masked !== resolved;
      const formatted = def.bodyMode === "json" ? (formatJson(masked) ?? masked) : def.bodyMode === "graphql" ? (formatGraphql(masked) ?? masked) : masked;
      return { text: formatted, hasPlaceholders, hasSecrets };
    },
    ...(def.bodyMode === "graphql"
      ? {
          buildGraphqlPayload: () => {
            const mask = currentMasker();
            const op = applyTemplate(def.graphqlOperationName ?? "", envVars);
            const rawVars = stripJsonComments(def.graphqlVariables ?? "").trim();
            try {
              const rawJson = buildGraphqlBody({ body: def.body, graphqlVariables: def.graphqlVariables, graphqlOperationName: op }, envVars, (s) => applyJsonTemplate(s, envVars));
              const masked = mask(rawJson);
              return { json: formatJson(masked) ?? masked };
            } catch (err) {
              // If variables have unresolved {{placeholders}} yet pass placeholder-aware JSON validation as an object, build the envelope cleanly.
              if (rawVars !== "" && findJsonProblem(rawVars) === null && rawVars.startsWith("{")) {
                const filledQuery = applyGraphqlTemplate(def.body, envVars);
                const filledVars = applyJsonTemplate(rawVars, envVars).trim();
                const parts = [`"query":${JSON.stringify(filledQuery)}`, `"variables":${filledVars}`];
                if (op.trim() !== "") parts.push(`"operationName":${JSON.stringify(op.trim())}`);
                const envelope = `{${parts.join(",")}}`;
                const masked = mask(envelope);
                return { json: formatJson(masked) ?? masked };
              }
              return { json: null, error: err instanceof Error ? err.message : String(err) };
            }
          },
        }
      : {}),
  };

  return (
    <>
      <div className="url-block">
        <div className="url-row">
          <div className="url-bar">
            <MethodSelect value={def.method} options={HTTP_METHODS} onChange={(method) => onChange(methodPatch(def, method))} aria-label="Method" aria-describedby={changed?.has("method") ? changedId : undefined} />
            <UrlInput
              value={def.url}
              onChange={(e) => onChange({ url: e.target.value })}
              placeholder={urlPlaceholder ?? "https://api.example.com/users"}
              spellCheck={false}
              onPasteCurl={onPasteCurl}
              aria-label="URL"
              vars={placeholderVars}
              aria-describedby={[changed?.has("url") && changedId, finalUrl && summaryId].filter(Boolean).join(" ") || undefined}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.repeat && !e.metaKey && !e.ctrlKey && onEnter) onEnter();
              }}
            />
            {finalUrl && (
              <div className="url-summary" id={summaryId} role="tooltip">
                <span className="url-summary-label">Sends to</span>
                <WithPlaceholders text={finalUrl} vars={{}} />
              </div>
            )}
            {changedInBar && (
              <span className="changed-note" id={changedId} title={`${changedInBar} changed in this case`}>
                <PencilIcon size={11} /> {changedInBar} changed
              </span>
            )}
            {unfilled.length > 0 &&
              (onOpenVariables ? (
                <Button
                  variant="ghost"
                  size="xs"
                  className="unfilled-dot h-auto min-w-0 gap-1 rounded-full px-1.5 py-0.5"
                  onClick={() => onOpenVariables()}
                  title={`No value for ${unfilledNames}. Click to open Variables`}
                  aria-label={`No value for ${unfilledNames}. Open Variables`}
                >
                  <span className="unfilled-mark" aria-hidden />
                  {unfilled.length}
                </Button>
              ) : (
                <span className="unfilled-dot" title={`No value for ${unfilledNames}`} role="img" aria-label={`No value for ${unfilledNames}`}>
                  <span className="unfilled-mark" aria-hidden />
                  {unfilled.length}
                </span>
              ))}
          </div>
          {sendSlot}
          {fullMenu && <OverflowMenu items={fullMenu} label="More actions" />}
        </div>
      </div>

      <div className="request-editor-content">
        {banner}
        {curlOpen && fullMenu && <CurlPanel def={urlInputs.def} vars={urlInputs.envVars} envName={envName} />}

        <RequestTabs
          tabs={tabs}
          active={tab}
          onTab={setStored}
          panelId={panelId}
          marks={marks}
          warnings={postmanWarning ? { scripts: postmanWarning } : undefined}
          changed={changed && { params: changed.has("params"), auth: changed.has("auth"), headers: changed.has("headers"), body: changed.has("body"), scripts: changed.has("scripts") }}
          end={
            <>
              {!methodAllowsBody && <span className="muted pr-3 text-xs">No body for {def.method}</span>}
              <CertificateChip url={finalUrl} skipped={!!def.noCertificate} onSkip={(skip) => onChange({ noCertificate: skip || undefined })} />
              {changed?.has("noCertificate") && (
                <span className="changed-note" title="Client certificate changed in this case">
                  <PencilIcon size={11} /> Certificate changed
                </span>
              )}
            </>
          }
        />

        <div className="req-body-area" ref={panelRef} role="tabpanel" id={panelId} aria-labelledby={tabDomId(panelId, tab)}>
          <div className="req-body-block">
            {tab === "body" ? (
              <>
                <div className="editor-strip" role="toolbar" aria-label="Body tools">
                  <div className="editor-strip-start">
                    <Select value={def.bodyMode} onValueChange={(v) => onChange(bodyModePatch(def, v as BodyMode))}>
                      <SelectTrigger size="sm" className="body-mode-select w-auto min-w-[116px]" aria-label="Body type">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {BODY_MODES.map((m) => (
                          <SelectItem key={m} value={m}>
                            {BODY_LABELS[m]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="editor-strip-end">
                    {def.bodyMode === "json" && def.body.trim() !== "" && (
                      <Badge
                        variant={problem ? "destructive" : "success"}
                        className={`json-status ${problem ? "bad" : "ok"} px-1.5 py-0 text-[10px] font-medium`}
                        title={problem ? "Invalid JSON" : "Valid JSON"}
                      >
                        <span className="json-status-text">{problem ? "Invalid JSON" : "Valid"}</span>
                      </Badge>
                    )}
                    {def.bodyMode === "json" && (
                      <Button
                        variant="ghost"
                        size="xs"
                        className={`format-btn ${formatted ? "ok text-success" : ""}`}
                        onClick={() => {
                          const next = formatJson(def.body);
                          if (next !== null) {
                            onChange({ body: next });
                            confirmFormat();
                          }
                        }}
                        disabled={problem !== null || def.body.trim() === ""}
                        title="Format (Shift+Alt+F)"
                      >
                        {formatted && <Check className="size-3 text-success" aria-hidden />}
                        <span>{formatted ? "Formatted" : "Format"}</span>
                      </Button>
                    )}
                    {def.bodyMode === "graphql" && (
                      <Button
                        variant="ghost"
                        size="xs"
                        className={`format-btn ${formatted ? "ok text-success" : ""}`}
                        onClick={() => {
                          const query = formatGraphql(def.body);
                          const variables = (def.graphqlVariables ?? "").trim() === "" ? null : formatJson(def.graphqlVariables ?? "");
                          const patch: Partial<RequestDef> = {};
                          if (query !== null) patch.body = query;
                          if (variables !== null) patch.graphqlVariables = variables;
                          if (Object.keys(patch).length) {
                            onChange(patch);
                            confirmFormat();
                          }
                        }}
                        disabled={findGraphqlProblem(def.body) !== null || def.body.trim() === ""}
                        title="Format the query and the variables (Shift+Alt+F in either box)"
                      >
                        {formatted && <Check className="size-3 text-success" aria-hidden />}
                        <span>{formatted ? "Formatted" : "Format"}</span>
                      </Button>
                    )}
                    {(def.bodyMode === "json" || def.bodyMode === "text" || def.bodyMode === "graphql") && (
                      <CopyMenu payload={bodyCopyPayload} disabled={def.body === ""} label="Copy body" />
                    )}
                  </div>
                </div>
                <BodyEditor
                  toolbar={false}
                  lineNumbers
                  mode={def.bodyMode}
                  body={def.body}
                  formBody={def.formBody}
                  placeholderVars={placeholderVars}
                  methodAllowsBody={methodAllowsBody}
                  onModeChange={(bodyMode) => onChange(bodyModePatch(def, bodyMode))}
                  onBodyChange={(b) => onChange({ body: b })}
                  onFormChange={(formBody) => onChange({ formBody })}
                  graphqlVariables={def.graphqlVariables}
                  graphqlOperationName={def.graphqlOperationName}
                  onGraphqlVariablesChange={(graphqlVariables) => onChange({ graphqlVariables })}
                  onGraphqlOperationNameChange={(graphqlOperationName) => onChange({ graphqlOperationName })}
                  graphqlErrorsFail={def.graphqlErrorsFail}
                  onGraphqlErrorsFailChange={(fail) => onChange({ graphqlErrorsFail: fail ? undefined : false })}
                />
              </>
            ) : (
              <div className="req-details-body">
                {tab === "params" && <KeyValueEditor rows={def.params} onChange={(rows) => onChange({ params: rows })} placeholderVars={placeholderVars} />}
                {tab === "auth" && <AuthEditor auth={def.auth} onChange={(a) => onChange({ auth: a })} placeholderVars={placeholderVars} literalPath={literal.auth} envName={envName} onConvertLiteral={onConvertLiteral && literal.auth ? () => onConvertLiteral(literal.auth!) : undefined} />}
                {tab === "headers" && <KeyValueEditor rows={def.headers} onChange={(rows) => onChange({ headers: rows })} placeholderVars={placeholderVars} literalRows={literal.headerRows} />}
                {tab === "scripts" && <ScriptsPanel def={def} onChange={onChange} scriptVars={scriptVars} onOpenVariables={onOpenVariables} scriptsNote={scriptsNote} />}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
