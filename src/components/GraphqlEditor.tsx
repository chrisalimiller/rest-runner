import { useId, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { findGraphqlProblem, graphqlOperations } from "../lib/graphqlFormat";
import { findJsonProblem } from "../lib/jsonFormat";
import { CodeEditor } from "./CodeEditor";
import { useVariables } from "./variables/VariablesContext";

interface Props {
  query: string;
  variables: string;
  operationName: string;
  onQueryChange: (query: string) => void;
  onVariablesChange: (variables: string) => void;
  onOperationNameChange: (name: string) => void;
  /** A 200 response with an `errors` array fails the call. Defaults to on. */
  errorsFail?: boolean;
  onErrorsFailChange?: (fail: boolean) => void;
  lineNumbers?: boolean;
}

/** "line X, column Y" for an offset, for the problem message. */
function lineCol(text: string, offset: number): string {
  const before = text.slice(0, offset);
  return `line ${before.split("\n").length}, column ${offset - before.lastIndexOf("\n")}`;
}

/** The GraphQL body: the query on top, the variables (JSON) below, a draggable divider between them. */
export function GraphqlEditor({ query, variables, operationName, onQueryChange, onVariablesChange, onOperationNameChange, errorsFail = true, onErrorsFailChange, lineNumbers = false }: Props) {
  const hover = useVariables();
  const variableHover = hover ? { show: hover.hoverShow, leave: hover.hoverLeave, open: hover.hoverOpen } : undefined;
  const box = useRef<HTMLDivElement>(null);
  const [split, setSplit] = useState(0.62);
  const listId = useId();
  const failId = useId();
  const queryProblem = useMemo(() => findGraphqlProblem(query), [query]);
  const variablesProblem = variables.trim() === "" ? null : findJsonProblem(variables);
  const operations = useMemo(() => graphqlOperations(query), [query]);
  const named = operations.filter((n) => n !== "");
  const needsName = operations.length > 1;
  const nameUnknown = operationName.trim() !== "" && !operationName.includes("{{") && !named.includes(operationName.trim());
  const clamp = (n: number) => Math.min(0.85, Math.max(0.15, n));

  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect || rect.height === 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => setSplit(clamp((ev.clientY - rect.top) / rect.height));
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };

  return (
    <div className="graphql-editor" ref={box}>
      <section className="graphql-pane" style={{ flex: `${split} 1 0` }} aria-label="GraphQL query">
        <div className="graphql-label">
          <span>Query</span>
          {needsName && (
            <div className="graphql-operation flex items-center gap-1.5">
              <Label htmlFor={`${listId}-op`} className="text-xs font-normal text-muted-foreground">Operation</Label>
              <Input
                id={`${listId}-op`}
                value={operationName}
                onChange={(e) => onOperationNameChange(e.target.value)}
                list={listId}
                placeholder={named[0] ?? "name"}
                spellCheck={false}
                aria-label="Operation name"
                aria-invalid={nameUnknown || undefined}
                title="This query holds several operations. Name the one to run."
                className="h-6 w-36 text-xs"
              />
              <datalist id={listId}>
                {named.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </div>
          )}
        </div>
        <div className="code-editor-frame overflow-hidden rounded-md border border-border bg-card">
          <CodeEditor
            value={query}
            onChange={onQueryChange}
            graphql
            lineNumbers={lineNumbers}
            variableHover={variableHover}
            ariaLabel="GraphQL query"
            placeholder={"query Example($id: ID!) {\n  user(id: $id) {\n    name\n  }\n}"}
          />
        </div>
        {queryProblem && (
          <p className="warning small graphql-note">
            Query problem at {lineCol(query, queryProblem.from)}: {queryProblem.message}
          </p>
        )}
        {needsName && operationName.trim() === "" && <p className="warning small graphql-note">This query has several operations. Name the one to run, or the server may refuse it.</p>}
        {nameUnknown && <p className="warning small graphql-note">No operation named “{operationName.trim()}” in the query.</p>}
      </section>
      <div
        className="graphql-divider"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize query and variables"
        aria-valuemin={15}
        aria-valuemax={85}
        aria-valuenow={Math.round(split * 100)}
        tabIndex={0}
        onPointerDown={drag}
        onDoubleClick={() => setSplit(0.62)}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") setSplit((s) => clamp(s - 0.05));
          else if (e.key === "ArrowDown") setSplit((s) => clamp(s + 0.05));
          else return;
          e.preventDefault();
        }}
      />
      <section className="graphql-pane" style={{ flex: `${1 - split} 1 0` }} aria-label="GraphQL variables">
        <div className="graphql-label">
          <span>Variables</span>
          {variables.trim() !== "" && (
            <Badge
              variant={variablesProblem ? "destructive" : "success"}
              className={cn("json-status", variablesProblem ? "bad" : "ok")}
              role="status"
            >
              {variablesProblem ? "Invalid JSON" : "Valid JSON"}
            </Badge>
          )}
        </div>
        <div className="code-editor-frame overflow-hidden rounded-md border border-border bg-card">
          <CodeEditor
            value={variables}
            onChange={onVariablesChange}
            json
            variableHover={variableHover}
            ariaLabel="GraphQL variables"
            placeholder={'{"id": "{{userId}}"}'}
          />
        </div>
        {variablesProblem && (
          <p className="warning small graphql-note">
            Variables problem at {lineCol(variables, variablesProblem.from)}: {variablesProblem.message}
          </p>
        )}
      </section>
      <div
        className="graphql-toggle flex items-center gap-2"
        title="GraphQL servers usually answer 200 even when the query failed, with the problems in an errors list. Turn off to treat those responses as passed; the errors are still shown."
      >
        <Checkbox id={failId} checked={errorsFail} onCheckedChange={(c) => onErrorsFailChange?.(c === true)} />
        <Label htmlFor={failId} className="cursor-pointer text-xs font-normal text-muted-foreground">
          Treat GraphQL errors as a failure
        </Label>
      </div>
    </div>
  );
}
