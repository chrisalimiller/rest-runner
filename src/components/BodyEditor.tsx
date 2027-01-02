import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";
import { findJsonProblem, formatJson } from "../lib/jsonFormat";
import type { BodyMode, KeyValue } from "../lib/types";
import { CodeEditor } from "./CodeEditor";
import { useVariables } from "./variables/VariablesContext";
import type { Vars } from "../lib/template";
import { KeyValueEditor } from "./KeyValueEditor";
import { GraphqlEditor } from "./GraphqlEditor";

interface Props {
  mode: BodyMode;
  body: string;
  formBody: KeyValue[];
  /** Highlights placeholders in form values. */
  placeholderVars?: Vars;
  methodAllowsBody: boolean;
  onModeChange: (mode: BodyMode) => void;
  onBodyChange: (body: string) => void;
  onFormChange: (rows: KeyValue[]) => void;
  /** GraphQL mode: the variables and operation name, which live next to the query (the body). */
  graphqlVariables?: string;
  graphqlOperationName?: string;
  onGraphqlVariablesChange?: (variables: string) => void;
  onGraphqlOperationNameChange?: (name: string) => void;
  graphqlErrorsFail?: boolean;
  onGraphqlErrorsFailChange?: (fail: boolean) => void;
  /** Show the mode choice, JSON status and Format link. Off when a section header shows them instead. */
  toolbar?: boolean;
  /** Line numbers in the text and JSON editor. */
  lineNumbers?: boolean;
}

const MODES: [BodyMode, string][] = [
  ["none", "none"],
  ["json", "raw JSON"],
  ["text", "raw text"],
  ["urlencoded", "x-www-form-urlencoded"],
  ["graphql", "GraphQL"],
];

/** Converts a character offset into "line X, column Y" for the error message. */
function lineCol(text: string, offset: number): string {
  const before = text.slice(0, offset);
  const line = before.split("\n").length;
  const col = offset - before.lastIndexOf("\n");
  return `line ${line}, column ${col}`;
}

export function BodyEditor({ mode, body, formBody, placeholderVars, methodAllowsBody, onModeChange, onBodyChange, onFormChange, graphqlVariables = "", graphqlOperationName = "", onGraphqlVariablesChange, onGraphqlOperationNameChange, graphqlErrorsFail, onGraphqlErrorsFailChange, toolbar = true, lineNumbers = false }: Props) {
  const variables = useVariables();
  const problem = mode === "json" ? findJsonProblem(body) : null;

  const format = () => {
    const formatted = formatJson(body);
    if (formatted !== null) onBodyChange(formatted);
  };

  return (
    <div className="body-editor">
      {toolbar && (
        <div className="body-modes flex flex-wrap items-center gap-3">
          <RadioGroup
            value={mode}
            onValueChange={(v) => onModeChange(v as BodyMode)}
            className="flex flex-wrap items-center gap-3"
          >
            {MODES.map(([value, label]) => {
              const id = `body-mode-${value}`;
              return (
                <div key={value} className="flex items-center gap-1.5">
                  <RadioGroupItem value={value} id={id} />
                  <Label htmlFor={id} className="radio cursor-pointer text-xs font-normal text-foreground">
                    {label}
                  </Label>
                </div>
              );
            })}
          </RadioGroup>
          {mode === "json" && (
            <>
              {body.trim() !== "" && (
                <Badge
                  variant={problem ? "destructive" : "success"}
                  className={cn("json-status", problem ? "bad" : "ok")}
                >
                  {problem ? "Invalid JSON" : "Valid JSON"}
                </Badge>
              )}
              <Button
                type="button"
                variant="link"
                size="xs"
                className="link-btn"
                onClick={format}
                disabled={problem !== null || body.trim() === ""}
                title="Format (Shift+Alt+F)"
              >
                Format
              </Button>
            </>
          )}
        </div>
      )}

      {!methodAllowsBody && mode !== "none" && (
        <p className="warning small">GET and HEAD requests are sent without a body.</p>
      )}

      {mode === "none" && <p className="muted small">This request does not have a body.</p>}

      {(mode === "json" || mode === "text") && (
        <>
          <div className="code-editor-frame overflow-hidden rounded-md border border-border bg-card">
            <CodeEditor
              value={body}
              onChange={onBodyChange}
              json={mode === "json"}
              lineNumbers={lineNumbers}
              variableHover={variables ? { show: variables.hoverShow, leave: variables.hoverLeave, open: variables.hoverOpen } : undefined}
              ariaLabel="Request body"
              placeholder={mode === "json" ? 'Paste or type JSON, e.g. {"name": "{{name}}"}' : ""}
            />
          </div>
          {problem && (
            <p className="warning small">
              JSON problem at {lineCol(body, problem.from)}: {problem.message}
            </p>
          )}
        </>
      )}

      {mode === "graphql" && (
        <GraphqlEditor
          query={body}
          variables={graphqlVariables}
          operationName={graphqlOperationName}
          onQueryChange={onBodyChange}
          onVariablesChange={(v) => onGraphqlVariablesChange?.(v)}
          onOperationNameChange={(n) => onGraphqlOperationNameChange?.(n)}
          errorsFail={graphqlErrorsFail !== false}
          onErrorsFailChange={onGraphqlErrorsFailChange}
          lineNumbers={lineNumbers}
        />
      )}

      {mode === "urlencoded" && <KeyValueEditor rows={formBody} onChange={onFormChange} placeholderVars={placeholderVars} />}
    </div>
  );
}
