import { useEffect, useId, useMemo, useRef, useState } from "react";
import { checkCsvFile, parseCsv } from "../../../lib/csv";
import { flowViews, setComposerTextSilent, setPromptFieldsSilent } from "../../../lib/flows/flowView";
import type { FlowItems } from "../../../lib/flows/items";
import { newNode } from "../../../lib/flows/flows";
import {
  makeLoopNode,
  placeHasFollowing,
  resolveSuggestion,
  suggestSteps,
  type StepEdit,
  type StepPlace,
  type StepSuggestion,
} from "../../../lib/flows/steps";
import type { Flow, FlowNode } from "../../../lib/flows/types";
import type { Vars } from "../../../lib/template";
import { CsvTextBox } from "./CsvTextBox";
import { ClockIcon, FlowsIcon, RetryIcon, SearchIcon, TestingIcon } from "../../shell/Icons";

interface Props {
  flowId: string;
  flow: Flow;
  composerKey: string;
  place: StepPlace;
  afterNodeId: string | null;
  items: FlowItems;
  envVars: Vars;
  environmentId?: string | null;
  locked: boolean;
  autoFocus?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  onEdit: (edit: StepEdit) => boolean;
  onOpenSide: (nodeId: string, output: "failed" | "passed") => void;
  onCancel?: () => void;
}

function methodClass(method: string): string {
  const m = method.toLowerCase();
  return m === "get" || m === "post" || m === "put" || m === "patch" || m === "delete" ? `m-${m}` : "m-other";
}

function SuggestionBadge({ suggestion }: { suggestion: StepSuggestion }) {
  if (suggestion.kind === "request") {
    return <span className={`step-chip-method ${methodClass(suggestion.method)}`}>{suggestion.method}</span>;
  }
  if (suggestion.kind === "suite") {
    return <TestingIcon size={14} />;
  }
  if (suggestion.kind === "step" && suggestion.type === "loop") return <RetryIcon size={14} />;
  if (suggestion.kind === "step" && suggestion.type === "parallel") return <FlowsIcon size={14} />;
  return <ClockIcon size={14} />;
}

/**
 * Offline, typing-driven step composer ("What happens next?").
 * Keeps its input text in local state and mirrors keystrokes silently to flowViews
 * so typing on 100-step flows stays fast while switching tabs loses nothing.
 */
export function StepComposer({
  flowId,
  flow,
  composerKey,
  place,
  afterNodeId,
  items,
  envVars,
  environmentId,
  locked,
  autoFocus = false,
  placeholder = "What happens next? Type a request, suite, wait, loop...",
  ariaLabel = "What happens next?",
  onEdit,
  onOpenSide,
  onCancel,
}: Props) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const initialDraft = flowViews.get(flowId).stepsDraft;
  const [query, setQuery] = useState(() => initialDraft.composerText[composerKey] ?? "");
  const [open, setOpen] = useState(autoFocus);
  const [activeIndex, setActiveIndex] = useState(0);

  const savedPrompt = initialDraft.prompt?.key === composerKey ? initialDraft.prompt : null;
  const [promptType, setPromptType] = useState<"set-var" | "loop" | "run-case" | null>(
    savedPrompt && savedPrompt.type !== "wrap-loop" ? savedPrompt.type : null,
  );
  const [promptFields, setPromptFields] = useState<Record<string, string>>(() => savedPrompt?.fields ?? {});
  const [promptError, setPromptError] = useState<string | null>(() => savedPrompt?.error ?? null);

  useEffect(() => {
    if (autoFocus && !locked) {
      inputRef.current?.focus();
    }
  }, [autoFocus, locked]);

  const context = useMemo(() => ({ flow, afterNodeId, envVars }), [flow, afterNodeId, envVars]);
  const suggestions = useMemo(() => (open ? suggestSteps(query, items, context, 15) : []), [open, query, items, context]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, suggestions.length]);

  // Leaving by a click closes the list only when the button is up again: closing moves the page, and the click would miss.
  const pressed = useRef(false);
  useEffect(() => {
    if (!open) return;
    const down = () => (pressed.current = true);
    const up = () => (pressed.current = false);
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      pressed.current = false;
    };
  }, [open]);

  // The list opens in the page under the box, so it is brought into view, as is the choice the arrows are on.
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (!open) return;
    listRef.current?.scrollIntoView({ block: "nearest" });
    document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex, suggestions.length, listId]);

  const updateQuery = (next: string) => {
    setQuery(next);
    setComposerTextSilent(flowId, composerKey, next);
    if (!open) setOpen(true);
  };

  const openPrompt = (type: "set-var" | "loop" | "run-case", fields: Record<string, string>) => {
    setPromptType(type);
    setPromptFields(fields);
    setPromptError(null);
    setOpen(false);
    const cur = flowViews.get(flowId).stepsDraft;
    flowViews.set(flowId, {
      stepsDraft: {
        ...cur,
        prompt: { key: composerKey, type, place, fields, error: null },
      },
    });
  };

  const closePrompt = () => {
    setPromptType(null);
    setPromptFields({});
    setPromptError(null);
    const cur = flowViews.get(flowId).stepsDraft;
    if (cur.prompt?.key === composerKey) {
      flowViews.set(flowId, { stepsDraft: { ...cur, prompt: null } });
    }
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const updateField = (name: string, val: string) => {
    const next = { ...promptFields, [name]: val };
    setPromptFields(next);
    setPromptError(null);
    setPromptFieldsSilent(flowId, next, null);
  };

  const clearComposer = () => {
    setQuery("");
    setComposerTextSilent(flowId, composerKey, "");
    setOpen(false);
  };

  const pick = (suggestion: StepSuggestion) => {
    if (locked) return;
    const resolution = resolveSuggestion(suggestion, place, placeHasFollowing(flow, place), environmentId);
    if (resolution.kind === "outcome") {
      clearComposer();
      onOpenSide(resolution.nodeId, resolution.output);
      return;
    }
    if (resolution.kind === "prompt") {
      if (resolution.type === "set-var") openPrompt("set-var", { name: "", value: "" });
      else if (resolution.type === "loop") openPrompt("loop", { name: "rows.csv", text: "" });
      else {
        const firstSuite = items.suites[0];
        const firstCase = firstSuite?.cases[0];
        openPrompt("run-case", { suiteId: firstSuite?.id ?? "", caseId: firstCase?.id ?? "" });
      }
      return;
    }
    if (onEdit(resolution.edit)) {
      clearComposer();
    }
  };

  const commitPrompt = () => {
    if (locked || !promptType) return;
    if (promptType === "set-var") {
      const name = (promptFields.name ?? "").trim();
      if (!name) {
        setPromptError("Enter a variable name.");
        setPromptFieldsSilent(flowId, promptFields, "Enter a variable name.");
        return;
      }
      const node: FlowNode = { ...(newNode("set-var") as Extract<FlowNode, { type: "set-var" }>), name, value: promptFields.value ?? "" };
      if (onEdit({ kind: "add", place, node })) {
        clearComposer();
        closePrompt();
      }
      return;
    }
    if (promptType === "loop") {
      const fileName = (promptFields.name ?? "").trim() || "rows.csv";
      const text = promptFields.text ?? "";
      if (!text.trim()) {
        setPromptError("Load a CSV file or paste CSV rows with a header row.");
        setPromptFieldsSilent(flowId, promptFields, "Load a CSV file or paste CSV rows with a header row.");
        return;
      }
      const problem = checkCsvFile(fileName, text);
      if (problem) {
        setPromptError(problem);
        setPromptFieldsSilent(flowId, promptFields, problem);
        return;
      }
      if (parseCsv(text).headers.length === 0) {
        setPromptError(`${fileName} has no header row.`);
        return;
      }
      const loopNode = makeLoopNode(fileName, text);
      const ok = onEdit({ kind: "add", place, node: loopNode });
      if (ok) {
        clearComposer();
        closePrompt();
      }
      return;
    }
    if (promptType === "run-case") {
      const suiteId = promptFields.suiteId ?? "";
      const caseId = promptFields.caseId ?? "";
      if (!suiteId || !caseId) {
        setPromptError("Pick a suite and a test case.");
        setPromptFieldsSilent(flowId, promptFields, "Pick a suite and a test case.");
        return;
      }
      const node: FlowNode = { ...(newNode("run-case") as Extract<FlowNode, { type: "run-case" }>), suiteId, caseId };
      if (onEdit({ kind: "add", place, node })) {
        clearComposer();
        closePrompt();
      }
    }
  };

  if (promptType) {
    const selectedSuite = items.suites.find((s) => s.id === promptFields.suiteId);
    return (
      <div
        className="step-inline-editor"
        role="group"
        aria-label={promptType === "set-var" ? "Add Set variable step" : promptType === "loop" ? "Add Loop over CSV step" : "Add Run case step"}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            closePrompt();
          } else if (e.key === "Enter" && (e.target as HTMLElement).tagName !== "TEXTAREA") {
            e.preventDefault();
            commitPrompt();
          }
        }}
      >
        {promptType === "set-var" && (
          <div className="step-inline-editor-row">
            <label className="step-inline-field">
              <span>Variable name</span>
              <input
                autoFocus
                className="mono"
                value={promptFields.name ?? ""}
                placeholder="e.g. token"
                aria-invalid={Boolean(promptError)}
                spellCheck={false}
                onChange={(e) => updateField("name", e.target.value)}
              />
            </label>
            <label className="step-inline-field">
              <span>Value</span>
              <input
                className="mono"
                value={promptFields.value ?? ""}
                placeholder="Value or {{variable}}"
                spellCheck={false}
                onChange={(e) => updateField("value", e.target.value)}
              />
            </label>
          </div>
        )}
        {promptType === "loop" && (
          <>
            <div className="step-inline-editor-row">
              <label className="step-inline-field">
                <span>CSV name</span>
                <input
                  value={promptFields.name ?? "rows.csv"}
                  placeholder="rows.csv"
                  onChange={(e) => updateField("name", e.target.value)}
                />
              </label>
              <button type="button" className="secondary" onClick={() => fileRef.current?.click()}>
                Load CSV file...
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".csv,.tsv,.txt,text/csv"
                hidden
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const text = await file.text();
                  const next = { name: file.name, text };
                  setPromptFields(next);
                  setPromptError(null);
                  setPromptFieldsSilent(flowId, next, null);
                  e.target.value = "";
                }}
              />
            </div>
            <label className="step-inline-field">
              <span>CSV rows (first line is headers)</span>
              <CsvTextBox value={promptFields.text ?? ""} placeholder={"id,name\n1,Ada\n2,Alan"} invalid={Boolean(promptError)} onChange={(text) => updateField("text", text)} />
            </label>
          </>
        )}
        {promptType === "run-case" && (
          <div className="step-inline-editor-row">
            <label className="step-inline-field">
              <span>Suite</span>
              <select
                autoFocus
                value={promptFields.suiteId ?? ""}
                onChange={(e) => {
                  const suiteId = e.target.value;
                  const firstCase = items.suites.find((s) => s.id === suiteId)?.cases[0]?.id ?? "";
                  const next = { suiteId, caseId: firstCase };
                  setPromptFields(next);
                  setPromptError(null);
                  setPromptFieldsSilent(flowId, next, null);
                }}
              >
                <option value="">Pick a suite...</option>
                {items.suites.map((s) => (
                  <option key={s.id} value={s.id}>{s.name || "(unnamed)"}</option>
                ))}
              </select>
            </label>
            <label className="step-inline-field">
              <span>Case</span>
              <select
                value={promptFields.caseId ?? ""}
                onChange={(e) => updateField("caseId", e.target.value)}
              >
                <option value="">Pick a case...</option>
                {(selectedSuite?.cases ?? []).map((c) => (
                  <option key={c.id} value={c.id}>{c.name || "(unnamed)"}</option>
                ))}
              </select>
            </label>
          </div>
        )}
        {promptError && <p className="step-inline-error" role="status">{promptError}</p>}
        <div className="step-inline-actions">
          <button type="button" className="secondary" onClick={closePrompt}>Cancel</button>
          <button type="button" className="secondary" onClick={commitPrompt}>Add step</button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="step-composer-wrap"
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        if (!pressed.current) return setOpen(false);
        // After the click that follows the release.
        window.addEventListener("pointerup", () => window.setTimeout(() => setOpen(false)), { once: true });
      }}
    >
      <div className="step-composer-box">
        <SearchIcon size={14} />
        <input
          ref={inputRef}
          type="text"
          className="step-composer-input"
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open && suggestions[activeIndex] ? `${listId}-${activeIndex}` : undefined}
          aria-autocomplete="list"
          placeholder={locked ? "Running, editing is paused" : placeholder}
          disabled={locked}
          value={query}
          onFocus={(e) => !locked && !e.currentTarget.dataset.quiet && setOpen(true)}
          onClick={() => !locked && setOpen(true)}
          onChange={(e) => updateQuery(e.target.value)}
          onKeyDown={(e) => {
            if (locked) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              if (!open) setOpen(true);
              else if (suggestions.length > 0) setActiveIndex((i) => (i + 1) % suggestions.length);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              if (open && suggestions.length > 0) setActiveIndex((i) => (i - 1 + suggestions.length) % suggestions.length);
            } else if (e.key === "Enter") {
              e.preventDefault();
              const chosen = suggestions[activeIndex];
              if (chosen) pick(chosen);
            } else if (e.key === "Escape") {
              e.preventDefault();
              if (open) setOpen(false);
              else onCancel?.();
            }
          }}
        />
        {onCancel && (
          <button type="button" className="link-btn small" onClick={onCancel}>
            Close
          </button>
        )}
      </div>
      {open && !locked && (
        <ul ref={listRef} id={listId} tabIndex={-1} className="step-suggestions" role="listbox" aria-label="Step suggestions">
          {suggestions.length === 0 ? (
            <li className="step-suggestions-empty">No matching step, request or suite.</li>
          ) : (
            suggestions.map((s, i) => (
              <li key={`${s.kind}-${s.label}-${i}`} role="option" id={`${listId}-${i}`} aria-selected={i === activeIndex}>
                <button
                  type="button"
                  tabIndex={-1}
                  className={`step-suggestion ${i === activeIndex ? "active" : ""}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActiveIndex(i)}
                  onClick={() => pick(s)}
                >
                  <span className="step-suggestion-kind">
                    <SuggestionBadge suggestion={s} />
                  </span>
                  <span className="step-suggestion-label">{s.label}</span>
                  {s.kind === "request" && s.takes.length > 0 && (
                    <span className="step-suggestion-takes" title={s.takes.map((t) => `${t.name}=${t.value}`).join(", ")}>
                      {s.takes.map((t) => `${t.name} = ${t.value}`).join(", ")}
                    </span>
                  )}
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
