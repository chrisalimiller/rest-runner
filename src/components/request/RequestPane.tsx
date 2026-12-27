import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { BatchPane } from "../BatchPane";
import { CurlBanner } from "./CurlBanner";
import { RequestEditor } from "./RequestEditor";
import { SendButton } from "./SendButton";
import { RequestCrumb } from "./RequestCrumb";
import { UnsavedBar } from "./UnsavedBar";
import { UseIn } from "../library/UseIn";
import { UsedByBar } from "../library/UsedByBar";
import { WhereUsed } from "../library/WhereUsed";
import { ResponsePane } from "../ResponsePane";
import { EarlierSendsSelect } from "./EarlierSendsSelect";
import { RunExplorer } from "../RunExplorer";
import { MOD_KEY } from "../shell/TopBar";
import {
locate
} from "../../lib/collections";
import { earlierSends } from "../../lib/earlierSends";
import { graphqlToJsonRequest } from "../../lib/graphql";
import { guardFor, guardStyle, type Environment } from "../../lib/environments";
import { matchCertificate } from "../../lib/certificates";
import { convertLiteralToVariable, isAuthSecretPath } from "../../lib/literalToVariable";
import { setRequestStatus } from "../../lib/requestStatus";
import { csvItem } from "../../lib/runs/jobs/csv";
import { sendItem } from "../../lib/runs/jobs/send";
import { stop } from "../../lib/runs/registry";
import { EARLIER_SENDS_PAGE, listSendsOf } from "../../lib/sendStore";
import { csvPlaceholderMarkers } from "../../lib/batchContext";
import { maskSentUrl, requestTarget, resolvedUrl } from "../../lib/requestSummary";
import { unresolvedPlaceholders } from "../../lib/request";
import { storedSecrets } from "../../lib/secrets";
import type { Vars } from "../../lib/template";
import { readableUrl } from "../../lib/quickOpen";
import { libraryStore } from "../../lib/library/libraryStore";
import { usedBy } from "../../lib/library/usedBy";
import {
updateTabDef,
type RequestTab
} from "../../lib/library/tabs";
import { load, save } from "../../lib/storage";
import { matchesShortcut } from "../../lib/shortcuts";
import "../panelsSidebarMotion.css";
import { ConfirmProductionDialog } from "../shell/ConfirmProductionDialog";
import type { HistoryEntry, RequestDef } from "../../lib/types";
import { nextResponseHidden, tabRowNeededWidth, unfoldedRequestWidth } from "../../lib/responseFold";
import { DotIcon } from "../shell/Icons";

import type { Requests } from "./useRequests";
import { rowKey, rowsAbove } from "../../lib/library/libraryTree";
import { reveal, expand } from "../../lib/library/treeView";
import { INITIAL_RUNTIME, sentSample, type TabRuntime } from "./useRequests";
import { useRun } from "../useRuns";

/** What quick open can ask of the request on screen. */
export const requestActions: { current: { send: () => void; openBatch: () => void } | null } = { current: null };

const DETAILS_KEY = "rest-runner.request-details";
const SPLIT_KEY = "rest-runner.split";
const MIN_COLUMN = 380;

/** One tab's BatchPane. Its callbacks stay the same between renders, which BatchPane's effects rely on. */
function TabBatch({
  tab,
  envVars,
  scriptVars,
  environment,
  onScreen,
  patchRuntime,
  onOpenRun,
}: {
  tab: RequestTab;
  envVars: Vars;
  scriptVars: Vars;
  environment: Environment | null;
  onScreen: boolean;
  patchRuntime: (id: string, p: Partial<TabRuntime>) => void;
  onOpenRun: (id: string) => void;
}) {
  const id = tab.id;
  const onColumnsChange = useCallback((batchColumns: readonly string[]) => patchRuntime(id, { batchColumns }), [id, patchRuntime]);
  const onWideChange = useCallback((batchWide: boolean) => patchRuntime(id, { batchWide }), [id, patchRuntime]);
  return <BatchPane tabId={id} onColumnsChange={onColumnsChange} def={tab.def} envVars={envVars} scriptVars={scriptVars} environment={environment} onScreen={onScreen} onWideChange={onWideChange} onOpenRun={onOpenRun} />;
}

interface Props {
  requests: Requests;
  tab: RequestTab;
  /** False while keys belong to something else, such as another page or a dialog. */
  active: boolean;
  /** False while another page is open. */
  onScreen: boolean;
  onOpenVariables: (show?: string) => void;
}

/** One open request: its editor, and its response or CSV run. */
export function RequestPane({ requests, tab, active, onScreen, onOpenVariables }: Props) {
  const { applyTabs, patchRuntime, showRequest, activeEnv, envVars, sendVars, scriptVars, setEnvironments, dirtyIds, history, runs, notify, toast, openSend, importCurl, openCurlDialog, curlBanners, dropCurlBanner, undoCurl, certificateList } = requests;
  const library = useSyncExternalStore(libraryStore.subscribe, libraryStore.get);
  const { collections } = library;
  const tabId = tab.id;
  const { def } = tab;
  const rt = requests.runtime[tabId] ?? INITIAL_RUNTIME;
  const { outcome, scriptRun, scriptVarsAfter, outcomeIsSample, sampleLabel, shownHistoryId, pane, compactPane, batchWide, openRun } = rt;
  const run = useRun("send", sendItem(tabId));
  const sending = run?.running ? run : null;
  const batchRunning = !!useRun("csv", csvItem(def.id))?.running;
  const setPane = (p: TabRuntime["pane"]) => patchRuntime(tabId, { pane: p });
  const setOpenRun = (id: string) => requests.openRun(tabId, id);
  const [sendsOf, setSendsOf] = useState<{ requestId: string; list: HistoryEntry[]; hasMore: boolean }>({ requestId: "", list: [], hasMore: false });
  const [sendsLimit, setSendsLimit] = useState(EARLIER_SENDS_PAGE);
  const [renamingName, setRenamingName] = useState(false);
  const [split, setSplit] = useState<number>(() => {
    const v = load<number>(SPLIT_KEY, 0.55);
    return typeof v === "number" && v > 0.1 && v < 0.9 ? v : 0.55;
  });
  const splitRef = useRef(split);
  splitRef.current = split;
  const inspectorRef = useRef<HTMLDivElement>(null);

  const located = useMemo(() => locate(collections, def.id), [collections, def.id]);
  const savedVersion = located?.kind === "request" ? located.node.request : located?.kind === "example" ? located.example.request : null;
  const savedId = savedVersion ? def.id : "";
  const directUses = useMemo(() => (savedId ? usedBy(library, savedId) : null), [library, savedId]);
  useEffect(() => setSendsLimit(EARLIER_SENDS_PAGE), [def.id]);
  useEffect(() => {
    let live = true;
    listSendsOf(def.id, sendsLimit + 1).then(
      (list) => live && setSendsOf({ requestId: def.id, list: list.slice(0, sendsLimit), hasMore: list.length > sendsLimit }),
      () => {},
    );
    return () => void (live = false);
  }, [def.id, history, sendsLimit]);
  const isDirty = !savedVersion || JSON.stringify(savedVersion) !== JSON.stringify(def);
  const crumbs =
    located?.kind === "request" || located?.kind === "example"
      ? [located.collection.name, ...located.path.map((f) => f.name), ...(located.kind === "example" ? [located.node.request.name] : [])]
      : [];

  useEffect(() => {
    save(SPLIT_KEY, split);
  }, [split]);
  const patch = (p: Partial<RequestDef>) => applyTabs((s) => updateTabDef(s, tabId, p));

  /** Banner button on a plain-text auth credential: save it as a secret variable in the active environment. */
  const convertLiteral = (path: string) => {
    if (!isAuthSecretPath(path)) return;
    const result = convertLiteralToVariable(activeEnv, def.auth, path);
    if (!result.ok) return;
    setEnvironments((cur) => cur.map((e) => (e.id === result.env.id ? result.env : e)));
    patch({ auth: result.auth });
  };

  const prodConfirm = rt.productionAsk;
  const sameTarget = prodConfirm?.environment === activeEnv && prodConfirm?.def === def;
  useEffect(() => {
    if (prodConfirm && !sameTarget) patchRuntime(tabId, { productionAsk: undefined });
  }, [prodConfirm, sameTarget, patchRuntime, tabId]);
  /** Send, after asking first when the active environment is flagged production (and the setting is on). */
  const requestSend = () =>
    requests.send(tabId, (question) => patchRuntime(tabId, {
      productionAsk: question ? { ...question, environment: activeEnv, def, target: requestTarget(def, sendVars, storedSecrets()) } : undefined,
    }));
  /** Cancels the send in the tab on screen; other tabs keep going. */
  const cancel = () => sending && stop(sending.id);

  const saveCurrent = () => requests.saveOrAsk(tabId);
  const openBatch = () => requests.openBatch(tabId);
  const sent = sentSample(rt);

  const onKeyRef = useRef((_e: KeyboardEvent): void => {});
  onKeyRef.current = (e) => {
    if (!active || openRun !== null || document.querySelector('[aria-modal="true"]')) return;
    if (matchesShortcut("send", e)) {
      e.preventDefault();
      requestSend();
    }
    if (matchesShortcut("save", e)) {
      e.preventDefault();
      saveCurrent();
    }
    if (matchesShortcut("rename", e)) {
      e.preventDefault();
      showRequest(tabId);
      setRenamingName(true);
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => onKeyRef.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // Quick open's commands act on the open request.
  useEffect(() => {
    const actions = { send: () => (def.url.trim() === "" ? notify("Enter a URL to send.") : requestSend()), openBatch };
    requestActions.current = actions;
    return () => {
      if (requestActions.current === actions) requestActions.current = null;
    };
  });

  const startSplitDrag = (e: React.PointerEvent) => {
    const el = inspectorRef.current;
    if (!el) return;
    e.preventDefault();
    const rect = el.getBoundingClientRect();
    if (rect.width < MIN_COLUMN * 2) return;
    const onMove = (ev: PointerEvent) => {
      const x = Math.min(rect.width - MIN_COLUMN, Math.max(MIN_COLUMN, ev.clientX - rect.left));
      setSplit(x / rect.width);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.classList.remove("dragging-split");
    };
    document.body.classList.add("dragging-split");
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const onSplitKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const width = inspectorRef.current?.getBoundingClientRect().width ?? 1200;
    const min = MIN_COLUMN / width;
    setSplit((s) => Math.min(1 - min, Math.max(min, s + (e.key === "ArrowLeft" ? -0.02 : 0.02))));
  };

  const batchColumns = pane === "batch" ? rt.batchColumns : undefined;
  const placeholderVars = useMemo(() => csvPlaceholderMarkers(sendVars, batchColumns), [sendVars, batchColumns]);
  const unfilled = unresolvedPlaceholders(def, sendVars);

  // The status bar shows this request's unfilled count and certificate state. Debounced like the URL bar's dot.
  const patchRef = useRef(patch);
  patchRef.current = patch;
  const skipCertificate = useCallback((skip: boolean) => patchRef.current({ noCertificate: skip || undefined }), []);
  const unfilledCount = unresolvedPlaceholders(def, placeholderVars).length;
  const skippedCertificate = !!def.noCertificate;
  const finalUrl = resolvedUrl(def, sendVars);
  useEffect(() => {
    const t = window.setTimeout(() => {
      const match = matchCertificate(finalUrl, certificateList);
      setRequestStatus({
        unfilled: unfilledCount,
        certInUse: match.client && !skippedCertificate ? match.client.name || "(unnamed)" : null,
        url: finalUrl,
        skipped: skippedCertificate,
        onSkip: skipCertificate,
      });
    }, 150);
    return () => window.clearTimeout(t);
  }, [unfilledCount, finalUrl, skippedCertificate, certificateList, skipCertificate]);
  const foldRequest = pane === "batch" && batchWide && openRun === null;

  // The request column's tab row must never overlap itself: when the column is too narrow for it, the response column is hidden.
  const [responseHidden, setResponseHidden] = useState(false);
  const measureFold = useCallback(() => {
    const el = inspectorRef.current;
    const row = el?.querySelector<HTMLElement>(".request-col .req-tabs");
    if (!el || !row || row.clientWidth === 0) return;
    const needed = tabRowNeededWidth(row);
    const stacked = getComputedStyle(el).getPropertyValue("--request-panes-stacked") === "1";
    const shown = unfoldedRequestWidth(el.getBoundingClientRect().width, splitRef.current, MIN_COLUMN, stacked);
    setResponseHidden(nextResponseHidden(needed, shown));
  }, []);
  // After every render, since the tab, the body type and the certificate chip all change what the row holds.
  useLayoutEffect(() => {
    measureFold();
  });
  useEffect(() => {
    const el = inspectorRef.current;
    if (!el) return;
    const ro = new ResizeObserver(measureFold);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measureFold]);
  const summaryTarget = foldRequest ? requestTarget(def, sendVars, storedSecrets()) : null;
  const summaryUrl = !summaryTarget ? "" : "url" in summaryTarget ? summaryTarget.url : maskSentUrl(def.url, def, storedSecrets());
  const guard = guardFor(activeEnv);
  const curlBanner = curlBanners[tabId];
  const curlBannerView =
    curlBanner && (def === curlBanner.literal || def === curlBanner.withVars) ? (
      <CurlBanner
        summary={curlBanner.summary}
        swaps={curlBanner.swaps}
        envName={curlBanner.envName}
        usingVars={def === curlBanner.withVars}
        notes={curlBanner.notes}
        onToggleVars={() => {
          const next = def === curlBanner.withVars ? curlBanner.literal : curlBanner.withVars;
          if (next) applyTabs((s) => updateTabDef(s, tabId, () => next));
        }}
        onUndo={() => undoCurl(tabId)}
        onDismiss={() => dropCurlBanner(tabId)}
        onKeepJson={() => {
          const graphqlDef = def;
          applyTabs((s) => updateTabDef(s, tabId, () => graphqlToJsonRequest(graphqlDef)));
          dropCurlBanner(tabId);
          toast.show({ message: "Kept the body as JSON", onUndo: () => applyTabs((s) => updateTabDef(s, tabId, () => graphqlDef)) });
        }}
      />
    ) : undefined;
  // The store's are complete for this request. One of this session may not be in it yet.
  const olderSends = sendsOf.requestId === def.id ? sendsOf.list : [];
  const olderIds = new Set(olderSends.map((o) => o.id));
  const requestSends = [...history.filter((h) => !olderIds.has(h.id)), ...olderSends];
  const moreSends = sendsOf.requestId === def.id && sendsOf.hasMore;
  const sends = earlierSends(requestSends, runs, def);
  const paneTabs = (showSelection: boolean) => (
    <>
      <button role="tab" aria-selected={showSelection && pane === "response"} className={showSelection && pane === "response" ? "on" : ""} onClick={() => setPane("response")}>
        Response
      </button>
      <button role="tab" aria-selected={showSelection && pane === "batch"} className={showSelection && pane === "batch" ? "on" : ""} onClick={openBatch}>
        {batchRunning && <span className="pulse-dot" aria-label="Running" />}
        Batch run
      </button>
    </>
  );
  const compactShowingRequest = compactPane === "request" && !foldRequest;
  const singlePane = foldRequest || responseHidden;
  const inspectorLayout = singlePane ? (compactShowingRequest ? "response-hidden" : "request-folded") : "";

  /**
   * Show the open request in the sidebar, opening the sidebar if it is closed. `crumb` is the index of a breadcrumb
   * segment (collection, then folders): the sidebar scrolls to that one instead of the request.
   */
  const revealActive = (crumb?: number) => {
    const found = locate(collections, def.id);
    if (found?.kind === "request" || found?.kind === "example") {
      expand(...rowsAbove(found));
      const crumbs = [rowKey("collection", found.collection.id), ...found.path.map((f) => rowKey("folder", f.id))];
      reveal((crumb !== undefined ? crumbs[crumb] : undefined) ?? rowKey(found.kind, def.id));
    } else notify("This request is not saved in a collection yet.");
  };

  return (
    <>
      {openRun !== null && (
        <main className="workspace full-view">
          <RunExplorer
            runId={openRun}
            onBack={() => requests.leaveRun(tabId)}
            onOpenRun={setOpenRun}
            onLoadRequest={requests.openRunRequest}
            onDelete={(id) => {
              requests.deleteRunWithUndo(id);
              requests.leaveRun(tabId);
            }}
          />
        </main>
      )}

      {foldRequest && (
        <div className="request-summary-bar" aria-label="Request">
          <span className={`method m-${def.method.toLowerCase()}`}>{def.method}</span>
          <strong className="request-summary-name" title={def.name}>
            {def.name || "Untitled request"}
          </strong>
          <span className="request-summary-url mono" title={summaryUrl}>
            {readableUrl(summaryUrl)}
          </span>
          <button className="secondary" onClick={() => showRequest(tabId)} title="Show the request again. The batch results stay where they are.">
            Edit request
          </button>
        </div>
      )}
      {!foldRequest && openRun === null && (
        <div className={`compact-pane-switch ${responseHidden ? "can-reveal" : ""}`}>
          <div className="segmented" role="tablist" aria-label="Request and results">
            <button role="tab" aria-selected={compactShowingRequest} className={compactShowingRequest ? "on" : ""} onClick={() => showRequest(tabId)}>
              Request
            </button>
            {paneTabs(!compactShowingRequest)}
          </div>
        </div>
      )}
      <div
        className={`inspector ${inspectorLayout} ${foldRequest ? "" : `compact-${compactPane}`}`}
        hidden={openRun !== null}
        ref={inspectorRef}
        // Percent-sized factors: with factors below 1, a column held at its minimum width would leave the rest unused.
        style={{ "--split-a": `${split * 100}fr`, "--split-b": `${(1 - split) * 100}fr` } as React.CSSProperties}
      >
        <section className="request-col" id="request-panel" role="tabpanel" aria-label="Request" tabIndex={-1}>
          <RequestCrumb
            crumbs={crumbs}
            name={def.name}
            status={dirtyIds.has(tabId) ? null : savedVersion ? "Saved" : "Not saved"}
            end={
              savedVersion && located && (located.kind === "request" || located.kind === "example") ? (
                <UseIn requestId={def.id} isExample={located.kind === "example"} projectId={located.collection.projectId} activeEnv={activeEnv} />
              ) : undefined
            }
            onReveal={(i) => revealActive(i)}
            renaming={renamingName}
            onRenamingChange={setRenamingName}
            onRename={(name) => requests.renameTab(tabId, name)}
          />
          <RequestEditor
            key={tabId}
            def={def}
            onChange={patch}
            envVars={sendVars}
            placeholderVars={placeholderVars}
            envName={activeEnv?.name}
            onConvertLiteral={convertLiteral}
            onEnter={() => void requestSend()}
            detailsKey={DETAILS_KEY}
            scriptVars={scriptVars}
            onOpenVariables={onOpenVariables}
            onPasteCurl={(text) => importCurl(text)}
            onReplaceFromCurl={() => openCurlDialog({ openIn: "active" })}
            banner={curlBannerView}
            sendSlot={
              <SendButton
                sending={!!sending}
                label={guard ? guard.send : "Send"}
                warn={unfilled.length > 0}
                guarded={!!guard}
                style={guardStyle(guard) as React.CSSProperties | undefined}
                disabled={def.url.trim() === ""}
                title={unfilled.length > 0 ? `Single send leaves ${unfilled.map((n) => `{{${n}}}`).join(", ")} as written` : "Send (Ctrl/Cmd + Enter)"}
                onSend={() => void requestSend()}
                onCancel={cancel}
              />
            }
            menuItems={[
              { label: "Save",
                mark: savedVersion && isDirty ? <DotIcon size={7} label="•" /> : undefined, hint: `${MOD_KEY} S`, onSelect: saveCurrent },
              ...(located?.kind === "request" || located?.kind === "example"
                ? [{ label: "Save as example", title: "Keep the current payload as a named example of this request", onSelect: () => requests.startExample(located.node.id) }]
                : []),
              ...(located?.kind === "example" && sent ? [{ label: "Set sample response", title: "Keep the last response as this example's sample response", onSelect: () => requests.setSample(def, sent) }] : []),
              { label: "Run with CSV…", title: "Send this request once per CSV row", onSelect: openBatch },
            ]}
          />
          {onScreen && !foldRequest && openRun === null && (
            <UnsavedBar
              key={`unsaved-${tabId}`}
              kind={dirtyIds.has(tabId) ? (savedVersion ? "changed" : "new") : null}
              shortcut={`${MOD_KEY} S`}
              onSave={saveCurrent}
              onDiscard={() => requests.discardChanges(tabId)}
              usedBy={
                directUses?.hasLiveUses ? (
                  <UsedByBar uses={directUses} projectCount={library.projects.length} disabled={!dirtyIds.has(tabId)} />
                ) : undefined
              }
            />
          )}
        </section>

        <div
          className="splitter"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize request and response columns"
          aria-valuenow={Math.round(split * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
          tabIndex={0}
          onPointerDown={startSplitDrag}
          onKeyDown={onSplitKey}
          onDoubleClick={() => setSplit(0.55)}
        />

        <section className="response-col" id="response-panel" aria-label="Response">
          <div className="pane-switch">
            <div className="segmented" role="tablist" aria-label="Response or batch run">
              {paneTabs(true)}
            </div>
          </div>
          <div className="response-main" hidden={pane !== "response"}>
            <ResponsePane
              key={tabId}
              outcome={outcome}
              sending={!!sending}
              onCancel={cancel}
              runEnvironment={sending ? sending.view.environment : rt.runEnvironment}
              currentEnvironment={activeEnv}
              isSample={outcomeIsSample}
              sampleLabel={sampleLabel}
              scripts={scriptRun}
              scriptVars={scriptVarsAfter}
              bodyNote={
                outcomeIsSample && rt.responseNotKept
                  ? "This send's response body and headers were not kept. Sends made before this version, or dropped when storage was full, keep only their status."
                  : undefined
              }
              errorHint={
                rt.runEnvironment?.environmentName
                  ? "Check that the server is reachable from this computer, or switch environments."
                  : undefined
              }
              earlier={
                sends.length > 0 ? (
                  <EarlierSendsSelect
                    items={sends}
                    currentId={shownHistoryId}
                    envName={activeEnv?.name}
                    history={requestSends}
                    hasMore={moreSends}
                    onShowMore={() => setSendsLimit((n) => n + EARLIER_SENDS_PAGE)}
                    onOpen={(item) => (item.kind === "send" ? void openSend(item.entry) : setOpenRun(item.run.id))}
                  />
                ) : undefined
              }
            />
          </div>
          {(rt.batchVisited || batchRunning) && (
            <div className="batch-main" hidden={pane !== "batch"}>
              <TabBatch tab={tab} envVars={envVars} scriptVars={scriptVars} environment={activeEnv} onScreen={onScreen} patchRuntime={patchRuntime} onOpenRun={setOpenRun} />
            </div>
          )}
        </section>
      </div>
      {!foldRequest && openRun === null && savedVersion && (
        <WhereUsed requestId={def.id} csvRuns={runs} />
      )}
      {onScreen && prodConfirm && sameTarget && (
        <ConfirmProductionDialog
          envName={prodConfirm.envName}
          what="Send"
          requestTarget={prodConfirm.target}
          onCancel={() => patchRuntime(tabId, { productionAsk: undefined })}
          onConfirm={() => {
            patchRuntime(tabId, { productionAsk: undefined });
            prodConfirm.confirm();
          }}
        />
      )}
    </>
  );
}
