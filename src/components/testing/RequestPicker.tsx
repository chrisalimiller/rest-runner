import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";
import { listPickableRequests, type PickableRequest } from "../../lib/testing/requestSources";

interface Props {
  onPick: (requests: PickableRequest[]) => void;
  onClose: () => void;
  single?: boolean;
  /** Words for a pick of one request that is not for a test case. */
  words?: { title: string; note: string; button: string };
}

/** Lists saved requests (and their examples) so they can be added to a suite as test cases. */
export function RequestPicker({ onPick, onClose, single = false, words }: Props) {
  const all = useMemo(() => listPickableRequests(), []);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const q = query.trim().toLowerCase();
  const shown = all.filter((r) => !q || `${r.path.join(" ")} ${r.request.method} ${r.request.url}`.toLowerCase().includes(q));
  const toggle = (id: string) => setPicked((p) => (single ? [id] : p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="picker max-w-[680px] sm:max-w-[680px] gap-3 p-0" aria-label={words ? words.title : single ? "Choose a saved request" : "Add saved requests"}>
        <DialogHeader className="border-b border-border px-4 py-3">
          <DialogTitle className="text-sm font-semibold">
            {words ? words.title : single ? "Choose the request of this case" : "Add saved requests as test cases"}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            {words ? words.note : single ? "The case follows the request you choose, and keeps its own changes." : "Each case follows its saved request. A change you make in a case stays in that case."}
          </DialogDescription>
        </DialogHeader>
        <div className="picker-body px-4">
          <Input
            className="search h-8 text-xs"
            type="search"
            placeholder="Search name, folder or URL"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
          />
          {all.length === 0 && (
            <p className="muted small py-3">No saved requests yet. Save requests in the Library first{single ? "." : ", or add a blank case."}</p>
          )}
          <ul className="picker-list mt-2 max-h-[360px] overflow-y-auto rounded-md border border-border">
            {(() => {
              const rows = shown.map((r) => {
                const selected = picked.includes(r.id);
                return (
                  <li key={r.id} className="border-b border-border/60 last:border-b-0">
                    <Label
                      className={cn(
                        "flex cursor-pointer items-center gap-2.5 px-3 py-2 text-xs font-normal transition-colors hover:bg-accent/50",
                        selected && "active bg-primary/10",
                      )}
                      onClick={(e) => {
                        if (!single) return;
                        e.preventDefault();
                        toggle(r.id);
                      }}
                    >
                      {single ? (
                        <RadioGroupItem value={r.id} />
                      ) : (
                        <Checkbox checked={selected} onCheckedChange={() => toggle(r.id)} />
                      )}
                      <Badge variant="outline" className={cn("method shrink-0 rounded-sm px-1.5 py-0 font-mono text-[10px]", `m-${r.request.method.toLowerCase()}`)}>
                        {r.request.method}
                      </Badge>
                      <span className="picker-name min-w-0 flex-1 truncate">
                        {r.path.slice(0, -1).map((p, i) => (
                          <span key={i} className="muted">
                            {p} ›{" "}
                          </span>
                        ))}
                        {r.isExample && <span className="muted">example: </span>}
                        <span className="font-medium text-foreground">{r.path[r.path.length - 1]}</span>
                      </span>
                      <span className="muted small picker-url max-w-[220px] truncate font-mono" title={r.request.url}>
                        {r.request.url}
                      </span>
                    </Label>
                  </li>
                );
              });
              return single ? (
                <RadioGroup value={picked[0] ?? ""} onValueChange={(id) => toggle(id)} className="gap-0">
                  {rows}
                </RadioGroup>
              ) : (
                rows
              );
            })()}
            {all.length > 0 && shown.length === 0 && (
              <li className="px-3 py-4 text-center text-xs text-muted-foreground">No requests match your search.</li>
            )}
          </ul>
        </div>
        <DialogFooter className="border-t border-border px-4 py-3">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={picked.length === 0}
            onClick={() => onPick(picked.map((id) => all.find((r) => r.id === id)!).filter(Boolean))}
          >
            {words ? words.button : single ? "Use this request" : `Add ${picked.length || ""} case${picked.length === 1 ? "" : "s"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
