import { useRef } from "react";
import { Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useSlidingUnderline } from "../useTabMotion";
import type { DetailsTab } from "../../lib/requestSummary";

export const TAB_LABELS: Record<DetailsTab, string> = { params: "Params", auth: "Auth", headers: "Headers", body: "Body", scripts: "Scripts" };

interface Props {
  /** Tabs to show, in order. Body is left out for methods that send none. */
  tabs: readonly DetailsTab[];
  active: DetailsTab;
  onTab: (tab: DetailsTab) => void;
  /** The element the active tab controls (the panel under the strip). */
  panelId: string;
  /** Text after a tab name: a count, a body type, or a dot. Empty for nothing. */
  marks: Record<DetailsTab, React.ReactNode>;
  /** Tabs to flag in amber, with the reason shown as a tooltip. */
  warnings?: Partial<Record<DetailsTab, string>>;
  changed?: Partial<Record<DetailsTab, boolean>>;
  /** Right end of the strip (certificate chip, a note). */
  end?: React.ReactNode;
}

export const tabDomId = (panelId: string, tab: DetailsTab) => `${panelId}-tab-${tab}`;

/** Params, Auth, Headers, Body and Scripts as one row of tabs under the URL, with what each holds on the tab. */
export function RequestTabs({ tabs, active, onTab, panelId, marks, warnings, changed, end }: Props) {
  const strip = useRef<HTMLDivElement>(null);
  useSlidingUnderline(strip, active);

  return (
    <div className="req-tabs">
      <Tabs variant="underline" value={active} onValueChange={(v) => onTab(v as DetailsTab)} className="h-full gap-0">
        <TabsList
          ref={strip}
          className="tabs slide h-full w-fit border-b-0"
          aria-label="Request"
        >
          {tabs.map((t) => (
            <TabsTrigger
              key={t}
              value={t}
              id={tabDomId(panelId, t)}
              aria-controls={panelId}
              className={active === t ? "active" : undefined}
            >
              {TAB_LABELS[t]}
              {marks[t] &&
                (typeof marks[t] === "string" || typeof marks[t] === "number" ? (
                  <Badge
                    variant={warnings?.[t] ? "warning" : "secondary"}
                    className={`req-details-mark mark-${t} ${warnings?.[t] ? "warn" : ""} border-0 bg-secondary/70 px-1.5 py-0 text-[10px] leading-tight text-muted-foreground`}
                    title={warnings?.[t]}
                  >
                    {marks[t]}
                  </Badge>
                ) : (
                  <span
                    className={`req-details-mark mark-${t} mark-dot ${warnings?.[t] ? "warn" : ""}`}
                    title={warnings?.[t]}
                  >
                    {marks[t]}
                  </span>
                ))}
              {changed?.[t] && (
                <span className="req-details-mark changed" title="Changed in this case">
                  <Pencil className="size-2.5" aria-hidden />
                  <span className="visually-hidden"> changed in this case</span>
                </span>
              )}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {end && <div className="req-tabs-end">{end}</div>}
    </div>
  );
}
