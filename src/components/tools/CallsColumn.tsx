import { useRef, useState } from "react";
import type { RequestLookup } from "../../lib/flows/flows";
import { addCall, callGives, callGroups, callNeeds, guessLabelPath, listPathOptions, removeCall, renameCall, setCallWrite, setPickRow } from "../../lib/tools/builder";
import { callBody } from "../../lib/tools/engine";
import { convertPickRow, eachPlan, itemNoun, MAX_EACH_ITEMS } from "../../lib/tools/lists";
import { listPickableRequests, type PickableRequest } from "../../lib/testing/requestSources";
import type { CallResult, Tool, ToolCall } from "../../lib/tools/types";
import { requestLine } from "../../lib/tools/view";
import { suggestionsForCall } from "../../lib/tools/suggest";
import { inputRefs } from "../../lib/tools/inputs";
import { defaultIsWrite } from "../../lib/tools/tools";
import { Collapse } from "../Collapse";
import { ChevronDownIcon, TrashIcon } from "../shell/Icons";
import { AddRequestFlyout, REQUEST_DRAG_TYPE } from "./AddRequestFlyout";
import { ListsSection } from "./ListsSection";

export { REQUEST_DRAG_TYPE };

interface Props {
  tool: Tool;
  findRequest: RequestLookup;
  results: Record<string, CallResult>;
  onChange: (tool: Tool) => void;
  onEditInputs: () => void;
  onFillIn: (callId: string) => void;
  onOpenRequest: (requestId: string) => void;
}

/** The Calls column of Build mode: calls in run order, grouped Input, Step 1, Step 2... */
export function CallsColumn({ tool, findRequest, results, onChange, onEditInputs, onFillIn, onOpenRequest }: Props) {
  const groups = callGroups(tool, findRequest);
  const [picking, setPicking] = useState(false);
  const [over, setOver] = useState(false);
  const addBtn = useRef<HTMLButtonElement>(null);
  const stepOf = new Map<string, number>();
  groups.groups.forEach((g, i) => g.calls.forEach((c) => stepOf.set(c.id, i + 1)));
  const counts = new Map<string, number>();
  for (const c of tool.calls) counts.set(c.requestId, (counts.get(c.requestId) ?? 0) + 1);

  const add = (r: PickableRequest) => {
    const { tool: next } = addCall(tool, { id: r.id, name: r.request.name || r.path[r.path.length - 1], method: r.request.method });
    onChange(next);
  };
  const accepts = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes(REQUEST_DRAG_TYPE);

  return (
    <aside
      className={`build-calls ${over ? "drop-over" : ""}`}
      aria-label="Calls"
      onDragOver={(e) => {
        if (!accepts(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        setOver(false);
        if (!accepts(e)) return;
        e.preventDefault();
        const id = e.dataTransfer.getData(REQUEST_DRAG_TYPE);
        const r = listPickableRequests().find((x) => x.id === id);
        if (r) add(r);
      }}
    >
      <div className="build-col-head">
        <h3>Calls</h3>
        <button ref={addBtn} type="button" className="secondary" onClick={() => setPicking(!picking)} aria-expanded={picking} aria-haspopup="dialog" aria-controls={picking ? "add-request-flyout" : undefined}>
          Add request
        </button>
      </div>
      {picking && (
        <AddRequestFlyout
          anchor={addBtn}
          counts={counts}
          onAdd={add}
          onClose={(toButton) => {
            setPicking(false);
            if (toButton) addBtn.current?.focus();
          }}
        />
      )}
      <div className="build-calls-scroll">
        {!groups.ok && (
          <p className="build-cycle tone-bad" role="alert">
            {groups.message} Change where a value comes from, or this tool cannot be saved.
          </p>
        )}
        <section className="call-group" aria-label="Input">
          <h4>Input</h4>
          {inputRefs(tool).length === 0 ? (
            <p className="muted small">No inputs yet.</p>
          ) : (
            <ul className="call-inputs">
              {inputRefs(tool).map((r) => (
                <li key={r.ref}>
                  <span className="call-input-name">{r.label}</span>
                  <span className="muted small mono">{`{{${r.ref}}}`}</span>
                </li>
              ))}
            </ul>
          )}
          <button type="button" className="link-btn small" onClick={onEditInputs}>
            Edit inputs
          </button>
        </section>
        {tool.calls.length === 0 && (
          <p className="muted small build-calls-empty">
            Add a saved request to start. Drag one in, or use Add request. A call shows what it needs on its way in and what it gives back.
          </p>
        )}
        {groups.groups.map((g) => (
          <section key={g.label} className="call-group" aria-label={g.label}>
            <h4>{g.label}</h4>
            <ul>
              {g.calls.map((c) => (
                <CallCard key={c.id} stepOf={stepOf} tool={tool} call={c} findRequest={findRequest} result={results[c.id]} onChange={onChange} onFillIn={() => onFillIn(c.id)} onOpenRequest={onOpenRequest} inLoop={!groups.ok && groups.cycle.includes(c.id)} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </aside>
  );
}

interface CardProps {
  stepOf: Map<string, number>;
  tool: Tool;
  call: ToolCall;
  findRequest: RequestLookup;
  result: CallResult | undefined;
  onChange: (tool: Tool) => void;
  onFillIn: () => void;
  onOpenRequest: (id: string) => void;
  inLoop: boolean;
}

function CallCard({ stepOf, tool, call, findRequest, result, onChange, onFillIn, onOpenRequest, inLoop }: CardProps) {
  const def = findRequest(call.requestId);
  const line = requestLine(def);
  const needs = callNeeds(tool, call, findRequest);
  const gives = callGives(tool, call);
  const usedBy = tool.blocks.filter((b) => b.callId === call.id).length;
  const [optionsOpen, setOptionsOpen] = useState(false);
  // The options stay visible whenever either differs from its default, so the card never hides a state.
  const hasLists = (call.lists?.length ?? 0) > 0;
  const nonDefault = !!call.pickRow || hasLists || (def ? call.write !== defaultIsWrite(def.method) : call.write);
  const showOptions = optionsOpen || nonDefault;
  const rowList = result?.state === "done" ? listPathOptions(callBody(result)) : [];
  const plan = eachPlan(call);
  const planList = plan ? tool.calls.find((c) => c.id === plan.sourceId)?.lists?.find((l) => l.id === plan.listId) : undefined;
  const perItem = plan && !call.write ? (planList ? itemNoun(planList) : "item") : null;

  const togglePick = (on: boolean) => {
    if (!on) return onChange(setPickRow(tool, call.id, null));
    const json = result?.state === "done" ? callBody(result) : undefined;
    const list = rowList[0] ?? "$";
    const rows = Array.isArray(json) ? json : (json as Record<string, unknown> | undefined)?.[list.replace(/^\$\./, "")];
    onChange(setPickRow(tool, call.id, { listPath: list, labelPath: guessLabelPath(Array.isArray(rows) ? rows[0] : undefined) }));
  };

  return (
    <li className={`call-card ${inLoop ? "in-loop" : ""} ${!def ? "missing" : ""}`}>
      <div className="call-head">
        <input className="call-name" type="text" value={call.name} aria-label="Call name" onChange={(e) => onChange(renameCall(tool, call.id, e.target.value))} spellCheck={false} />
        <button
          type="button"
          className="icon-btn"
          aria-label={`Remove ${call.name || "call"}`}
          title={usedBy > 0 ? `Remove this call (${usedBy} block${usedBy === 1 ? "" : "s"} will be left without a request)` : "Remove this call"}
          onClick={() => onChange(removeCall(tool, call.id))}
        >
          <TrashIcon />
        </button>
      </div>
      {line ? (
        <button type="button" className="call-request mono" onClick={() => onOpenRequest(call.requestId)} title="Open this request in Requests">
          <span className={`method m-${line.method.toLowerCase()}`}>{line.method}</span> {line.path}
        </button>
      ) : (
        <p className="call-request tone-bad small">Request missing. It was deleted from Requests.</p>
      )}
      {needs && needs.length > 0 && (
        <dl className="call-io">
          <dt>Needs</dt>
          <dd>
            {needs.map((n) => (
              <span key={n.placeholder} className="call-chip" title={n.from.map((f) => f.text).join(", then ")}>
                {n.placeholder}{" "}
                <span className="muted">
                  ←{" "}
                  {n.from.map((f, i) => (
                    <span key={i} className={f.text === "a removed call" || f.text.includes("a removed list") ? "call-chip-missing" : undefined}>
                      {i > 0 && " / "}
                      {f.kind !== "environment" && <><span className="call-chip-kind">{kindPrefix(f.kind, call.mappings[n.placeholder]?.call?.callId, stepOf)}</span>{" "}</>}
                      {f.text}
                    </span>
                  ))}
                </span>
              </span>
            ))}
          </dd>
        </dl>
      )}
      {gives.length > 0 && (
        <dl className="call-io">
          <dt>Gives</dt>
          <dd>
            {gives.map((g) => (
              <span key={g} className="call-chip give">
                {g}
              </span>
            ))}
          </dd>
        </dl>
      )}
      {perItem && (
        <p className="small muted call-each">
          Runs once for each {perItem}, up to {MAX_EACH_ITEMS}.
        </p>
      )}
      <div className="call-options">
        <button type="button" className="link-btn small call-options-toggle" aria-expanded={showOptions} aria-controls={`opts-${call.id}`} disabled={nonDefault} onClick={() => setOptionsOpen(!optionsOpen)}>
          <span className={`call-options-chev ${showOptions ? "open" : ""}`} aria-hidden="true">
            <ChevronDownIcon size={10} />
          </span>
          Options
        </button>
        {def && (
          <button type="button" className="link-btn small" onClick={onFillIn}>
            Fill in…
          </button>
        )}
        {def && usedBy === 0 && suggestionsForCall(call, result).length > 0 && (
          <button type="button" className="link-btn small" onClick={onFillIn} title="Offers the views that fit this response">
            Suggest views…
          </button>
        )}
      </div>
      <Collapse open={showOptions}>
        <div className="call-options-body" id={`opts-${call.id}`}>
          <label className="check small" title="Write calls change data, so they run only from an Action button, never in Look up">
            <input type="checkbox" checked={call.write} onChange={(e) => onChange(setCallWrite(tool, call.id, e.target.checked))} />
            <span>Write call</span>
          </label>
          <label className="check small" title={hasLists ? "This call has lists. Set \"Ask me to pick\" on a list instead." : "When the response is a list, stop and ask which row to use"}>
            <input type="checkbox" checked={!!call.pickRow} disabled={hasLists} onChange={(e) => togglePick(e.target.checked)} />
            <span>Ask me to pick a row</span>
          </label>
          {!call.pickRow && <ListsSection tool={tool} call={call} result={result} onChange={onChange} />}
        </div>
      </Collapse>
      {call.pickRow && (
        <div className="call-pick">
          <label className="field small">
            List
            <input type="text" className="mono" list={`lists-${call.id}`} value={call.pickRow.listPath} placeholder="$.items or $" onChange={(e) => onChange(setPickRow(tool, call.id, { ...call.pickRow!, listPath: e.target.value }))} spellCheck={false} />
          </label>
          <datalist id={`lists-${call.id}`}>
            {rowList.map((l) => (
              <option key={l} value={l} />
            ))}
          </datalist>
          <label className="field small">
            Shown when choosing
            <input type="text" className="mono" value={call.pickRow.labelPath} placeholder="$.name" onChange={(e) => onChange(setPickRow(tool, call.id, { ...call.pickRow!, labelPath: e.target.value }))} spellCheck={false} />
          </label>
          <button type="button" className="secondary use-lists" onClick={() => onChange(convertPickRow(tool, call.id))} title="Turns this into a list set to Ask me to pick. Everything that reads this call keeps giving the same values. Discard undoes it.">
            Use lists instead
          </button>
        </div>
      )}
      {call.write && <p className="small muted">Runs only from an Action button.</p>}
    </li>
  );
}

/** The short mono tag before a mapped value's source. */
function kindPrefix(kind: "input" | "fixed" | "call", sourceCallId: string | undefined, stepOf: Map<string, number>): string {
  if (kind === "input") return "input";
  if (kind === "fixed") return "fixed";
  const n = sourceCallId ? stepOf.get(sourceCallId) : undefined;
  return n ? `step ${n}` : "call";
}
