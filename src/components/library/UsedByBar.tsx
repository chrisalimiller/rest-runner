import { memo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { navigate } from "../../lib/library/navigate";
import { formatUsedBySummary, type RequestUses } from "../../lib/library/usedBy";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { FlowsIcon, TestingIcon, ToolsIcon } from "../shell/Icons";
import "./whereUsed.css";

interface Props {
  uses: RequestUses;
  projectCount: number;
  disabled?: boolean;
}

/**
 * Shown in the save bar when a saved request has unsaved changes and is used elsewhere:
 * reads "Used by 2 suites, 1 flow" and opens an upward list so any use can be opened directly.
 */
export const UsedByBar = memo(function UsedByBar({ uses, projectCount, disabled }: Props) {
  const [open, setOpen] = useState(false);
  const summary = formatUsedBySummary(uses.counts);
  const showProjects = projectCount > 1;

  if (!summary) return null;

  return (
    <Popover open={open && !disabled} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="used-by-trigger h-6 px-1.5 text-xs font-medium text-muted-foreground hover:bg-[#21262d] hover:text-[#e6edf3] transition-colors duration-150"
          disabled={disabled}
          title="Saving updates these at once, with Undo. Open the list to jump to any of them."
        >
          <span className="used-by-trigger-text">{summary}</span>
          <ChevronDown className="size-3 text-muted-foreground" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={6}
        className="w-[min(360px,calc(100vw-24px))] max-h-[min(320px,calc(100vh-96px))] p-1.5 flex flex-col gap-0.5"
        aria-label={summary}
      >
        <p className="px-2 py-1 text-[11px] text-muted-foreground">
          Saving updates these at once, with Undo.
        </p>
        <Separator className="my-0.5" />
        <div className="min-h-0 overflow-y-auto overflow-x-hidden flex flex-col gap-0.5 pt-0.5">
          {uses.cases.map((c) => (
            <Button
              key={c.key}
              variant="ghost"
              size="sm"
              className="h-auto w-full min-w-0 justify-start gap-2 rounded-[4px] px-2 py-1.5 text-left text-[12px] font-normal text-foreground hover:bg-accent"
              onClick={() => {
                setOpen(false);
                navigate({ kind: "suite", id: c.suiteId, caseId: c.caseId });
              }}
            >
              <TestingIcon size={13} className="shrink-0 text-muted-foreground" />
              <span className="flex-1 min-w-0 truncate font-medium" title={c.suiteName}>
                {c.suiteName}
              </span>
              <span className="shrink-0 max-w-[140px] truncate text-[11px] text-muted-foreground">
                Case {c.caseNumber}
                {showProjects && c.projectName ? ` · ${c.projectName}` : ""}
              </span>
            </Button>
          ))}
          {uses.flowSteps.map((f) => (
            <Button
              key={f.key}
              variant="ghost"
              size="sm"
              className="h-auto w-full min-w-0 justify-start gap-2 rounded-[4px] px-2 py-1.5 text-left text-[12px] font-normal text-foreground hover:bg-accent"
              onClick={() => {
                setOpen(false);
                navigate({ kind: "flow", id: f.flowId, nodeId: f.nodeId });
              }}
            >
              <FlowsIcon size={13} className="shrink-0 text-muted-foreground" />
              <span className="flex-1 min-w-0 truncate font-medium" title={f.flowName}>
                {f.flowName}
              </span>
              <span className="shrink-0 max-w-[140px] truncate text-[11px] text-muted-foreground">
                {f.stepNumber !== null ? `Step ${f.stepNumber}` : f.stepLabel}
                {showProjects && f.projectName ? ` · ${f.projectName}` : ""}
              </span>
            </Button>
          ))}
          {uses.toolCalls.map((t) => (
            <Button
              key={t.key}
              variant="ghost"
              size="sm"
              className="h-auto w-full min-w-0 justify-start gap-2 rounded-[4px] px-2 py-1.5 text-left text-[12px] font-normal text-foreground hover:bg-accent"
              onClick={() => {
                setOpen(false);
                navigate({ kind: "tool", id: t.toolId });
              }}
            >
              <ToolsIcon size={13} className="shrink-0 text-muted-foreground" />
              <span className="flex-1 min-w-0 truncate font-medium" title={t.toolName}>
                {t.toolName}
              </span>
              <span className="shrink-0 max-w-[140px] truncate text-[11px] text-muted-foreground">
                {t.callName}
                {showProjects && t.projectName ? ` · ${t.projectName}` : ""}
              </span>
            </Button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
});
