import { useRef } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { FlowItems } from "../../../lib/flows/items";
import { describeStep, type OutlineLine } from "../../../lib/flows/steps";
import type { Flow, FlowOutput } from "../../../lib/flows/types";
import { currentMasker } from "../../../lib/secrets";

/** The path that led to a line, in the words the list uses. A plain next step has none. */
const VIA_WORDS: Partial<Record<FlowOutput, string>> = {
  passed: "If passed",
  failed: "If failed",
  true: "Then",
  false: "Otherwise",
  row: "For each row",
  done: "After the rows",
  branches: "Branch",
};

interface Props {
  flow: Flow;
  items: FlowItems;
  why: string;
  outline: OutlineLine[];
  selectedId: string | null;
  onSelect: (nodeId: string) => void;
  onSwitchToMap: () => void;
}

/**
 * Read-only outline shown in Steps when a flow cannot be edited as nested blocks
 * (e.g. crossing paths, multiple starts, or disconnected steps).
 */
export function StepsOutline({ flow, items, why, outline, selectedId, onSelect, onSwitchToMap }: Props) {
  const mask = currentMasker();
  const rowRefs = useRef(new Map<string, HTMLElement>());
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));

  const connected = outline.filter((l) => l.kind === "reference" || !l.disconnected);
  const disconnected = outline.filter((l) => l.kind === "step" && l.disconnected);

  const jumpTo = (nodeId: string) => {
    onSelect(nodeId);
    const el = rowRefs.current.get(nodeId);
    if (el) {
      el.scrollIntoView({ block: "nearest" });
      el.focus();
    }
  };

  const renderLine = (line: OutlineLine, index: number) => {
    const indent = { paddingLeft: `${line.depth * 24}px` };
    if (line.kind === "reference") {
      return (
        <li key={`ref-${line.nodeId}-${index}`} style={indent} className="steps-outline-row">
          {line.via && VIA_WORDS[line.via] && (
            <Badge variant="outline" className="steps-outline-via px-1.5 py-0 text-[10px]">
              {VIA_WORDS[line.via]}
            </Badge>
          )}
          <Button type="button" variant="link" size="xs" className="steps-outline-ref h-auto p-0" onClick={() => jumpTo(line.nodeId)}>
            {line.text}
          </Button>
        </li>
      );
    }
    const node = byId.get(line.nodeId);
    if (!node) return null;
    const sentence = describeStep(node, items, line.number);
    const text = mask(sentence.main.parts.map((p) => p.text).join(""));
    const name = mask(node.label?.trim() ?? "");
    const isSelected = selectedId === line.nodeId;
    return (
      <li key={line.nodeId} style={indent}>
        <div
          ref={(el) => {
            if (el) rowRefs.current.set(line.nodeId, el);
            else rowRefs.current.delete(line.nodeId);
          }}
          role="button"
          tabIndex={0}
          aria-pressed={isSelected}
          aria-label={`Step ${line.number}: ${line.via && VIA_WORDS[line.via] ? `${VIA_WORDS[line.via]}, ` : ""}${text}${name ? `, named ${name}` : ""}`}
          className={cn("steps-outline-row rounded-md transition-colors hover:bg-accent/50", isSelected && "selected bg-primary/10")}
          onClick={() => onSelect(line.nodeId)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onSelect(line.nodeId);
            }
          }}
        >
          <span className="step-rail-badge" aria-hidden>{line.number}</span>
          {line.via && VIA_WORDS[line.via] && (
            <Badge variant="outline" className="steps-outline-via px-1.5 py-0 text-[10px]">
              {VIA_WORDS[line.via]}
            </Badge>
          )}
          <span className="step-sentence">{text}</span>
          {name && <span className="step-name">{name}</span>}
        </div>
      </li>
    );
  };

  return (
    <section className="steps-view" aria-label="Flow steps outline (read-only)">
      <div className="steps-container">
        <Alert className="steps-outline-banner flex items-center justify-between gap-3 border-border bg-card" role="status">
          <div className="steps-outline-reason flex flex-col gap-0.5">
            <AlertTitle className="col-start-1 text-xs font-semibold text-foreground">Read-only outline</AlertTitle>
            <AlertDescription className="col-start-1 text-xs text-muted-foreground">
              {why} Edit this flow on the Map.
            </AlertDescription>
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={onSwitchToMap}>
            Switch to Map
          </Button>
        </Alert>

        <ol className="steps-list" aria-label="Connected steps">
          {connected.map(renderLine)}
        </ol>

        {disconnected.length > 0 && (
          <section className="steps-outline-disconnected" aria-label="Not connected">
            <h3>Not connected</h3>
            <ol className="steps-list">
              {disconnected.map(renderLine)}
            </ol>
          </section>
        )}
      </div>
    </section>
  );
}
