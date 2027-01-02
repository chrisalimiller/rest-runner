import { blockLabel } from "../../lib/tools/builder";
import { chartAxes } from "../../lib/tools/chartSpec";
import type { Suggestion } from "../../lib/tools/suggest";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import "./starterViews.css";

interface Props {
  views: Suggestion[];
  shownIndex: number;
  onChoose: (index: number) => void;
  onDismiss: () => void;
}

export function StarterViews({ views, shownIndex, onChoose, onDismiss }: Props) {
  return (
    <section className="cd-suggest starter-views rounded-lg border border-border bg-card/60 p-3.5" aria-label="Views that fit this answer">
      <div className="starter-views-head flex items-center justify-between gap-2">
        <p className="small text-muted-foreground">
          <strong className="text-foreground">{blockLabel(views[shownIndex].type)}</strong> is on the page, picked from the answer. Other views that fit:
        </p>
        <Button type="button" variant="link" size="xs" className="link-btn small" onClick={onDismiss}>
          Dismiss
        </Button>
      </div>
      <ul className="cd-suggest-list">
        {views.map((s, i) => (
          <li key={`${s.type}-${i}`}>
            <Button
              type="button"
              variant="outline"
              className={cn(
                "cd-suggest-card h-auto w-full flex-col items-start gap-1 rounded-md border border-border bg-background px-3 py-2.5 text-left font-normal whitespace-normal transition-colors duration-100 hover:border-border/90 hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                i === shownIndex && "border-primary/60 bg-primary/10",
              )}
              aria-pressed={i === shownIndex}
              onClick={() => i !== shownIndex && onChoose(i)}
            >
              <span className="cd-suggest-type text-foreground">
                {blockLabel(s.type)}
                {i === shownIndex ? " · on the page" : ""}
              </span>
              <span className="cd-suggest-why text-muted-foreground">{s.why}</span>
              {(s.chart ?? s.fields.length > 0) && <span className="cd-suggest-fields muted small">{(s.chart ? chartAxes(s.chart) : s.fields).map((f) => f.label).join(", ")}</span>}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
