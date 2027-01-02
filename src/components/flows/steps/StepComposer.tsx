import { Search } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandItem, CommandList } from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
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
import { ClockIcon, FlowsIcon, RetryIcon, TestingIcon } from "../../shell/Icons";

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
  const listRef = useRef<HTMLDivElement>(null);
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
            <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
              <span>Variable name</span>
              <Input
                autoFocus
                className="mono h-7 text-xs"
                value={promptFields.name ?? ""}
                placeholder="e.g. token"
                aria-invalid={Boolean(promptError)}
                spellCheck={false}
                onChange={(e) => updateField("name", e.target.value)}
              />
            </Label>
            <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
              <span>Value</span>
              <Input
                className="mono h-7 text-xs"
                value={promptFields.value ?? ""}
                placeholder="Value or {{variable}}"
                spellCheck={false}
                onChange={(e) => updateField("value", e.target.value)}
              />
            </Label>
          </div>
        )}
        {promptType === "loop" && (
          <>
            <div className="step-inline-editor-row">
              <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
                <span>CSV name</span>
                <Input
                  className="h-7 text-xs"
                  value={promptFields.name ?? "rows.csv"}
                  placeholder="rows.csv"
                  onChange={(e) => updateField("name", e.target.value)}
                />
              </Label>
              <Button type="button" variant="secondary" size="sm" onClick={() => fileRef.current?.click()}>
                Load CSV file...
              </Button>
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
            <Label className="step-inline-field flex-col items-stretch gap-1 font-normal">
              <span>CSV rows (first line is headers)</span>
              <CsvTextBox value={promptFields.text ?? ""} placeholder={"id,name\n1,Ada\n2,Alan"} invalid={Boolean(promptError)} onChange={(text) => updateField("text", text)} />
            </Label>
          </>
        )}
        {promptType === "run-case" && (
          <div className="step-inline-editor-row">
            <div className="step-inline-field">
              <Label className="text-[11px] text-muted-foreground">Suite</Label>
              <Select
                value={promptFields.suiteId || "__none__"}
                onValueChange={(v) => {
                  const suiteId = v === "__none__" ? "" : v;
                  const firstCase = items.suites.find((s) => s.id === suiteId)?.cases[0]?.id ?? "";
                  const next = { suiteId, caseId: firstCase };
                  setPromptFields(next);
                  setPromptError(null);
                  setPromptFieldsSilent(flowId, next, null);
                }}
              >
                <SelectTrigger size="sm" className="text-xs">
                  <SelectValue placeholder="Pick a suite..." />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">Pick a suite...</SelectItem>
                  {items.suites.map((s) => (
                    <SelectItem key={s.id} value={s.id}>{s.name || "(unnamed)"}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="step-inline-field">
              <Label className="text-[11px] text-muted-foreground">Case</Label>
              <Select
                value={promptFields.caseId || "__none__"}
                onValueChange={(v) => updateField("caseId", v === "__none__" ? "" : v)}
              >
                <SelectTrigger size="sm" className="text-xs">
                  <SelectValue placeholder="Pick a case..." />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">Pick a case...</SelectItem>
                  {(selectedSuite?.cases ?? []).map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name || "(unnamed)"}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        )}
        {promptError && <p className="step-inline-error" role="status">{promptError}</p>}
        <div className="step-inline-actions flex items-center gap-1.5">
          <Button type="button" variant="secondary" size="sm" onClick={closePrompt}>Cancel</Button>
          <Button type="button" size="sm" onClick={commitPrompt}>Add step</Button>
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
      <div className="step-composer-box rounded-md border border-border bg-background/80 transition-colors focus-within:border-ring focus-within:ring-1 focus-within:ring-ring/30">
        <Search className="size-3.5 shrink-0 text-muted-foreground" />
        <Input
          ref={inputRef}
          type="text"
          className="step-composer-input h-auto border-0 bg-transparent px-0 py-1.5 shadow-none focus-visible:ring-0"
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
          <Button type="button" variant="link" size="xs" className="link-btn h-auto p-0" onClick={onCancel}>
            Close
          </Button>
        )}
      </div>
      {open && !locked && (
        <Command
          ref={listRef}
          shouldFilter={false}
          className="step-suggestions rounded-md border border-border bg-popover p-1 shadow-lg shadow-black/25"
        >
          <CommandList id={listId} tabIndex={-1} aria-label="Step suggestions" className="max-h-[280px]">
            {suggestions.length === 0 ? (
              <CommandEmpty className="step-suggestions-empty py-3 text-xs text-muted-foreground">
                No matching step, request or suite.
              </CommandEmpty>
            ) : (
              suggestions.map((s, i) => (
                <CommandItem
                  key={`${s.kind}-${s.label}-${i}`}
                  id={`${listId}-${i}`}
                  value={`${s.kind}-${s.label}-${i}`}
                  aria-selected={i === activeIndex}
                  data-selected={i === activeIndex ? "true" : "false"}
                  className={cn(
                    "step-suggestion flex w-full cursor-pointer items-center gap-2.5 rounded-[4px] px-2.5 py-1.5 text-left text-[13px] transition-colors",
                    i === activeIndex && "active bg-accent text-accent-foreground",
                  )}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActiveIndex(i)}
                  onSelect={() => pick(s)}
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
                </CommandItem>
              ))
            )}
          </CommandList>
        </Command>
      )}
    </div>
  );
}
