import { useRef, useState } from "react";
import { ChevronRight, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface Props {
  /** Collection, then folders, then (for an example) the request it belongs to. Empty when the request is not saved. */
  crumbs: string[];
  name: string;
  /** The storage status when it is not already shown in the save bar. */
  status: "Saved" | "Not saved" | null;
  /** Optional control at the right end of the strip (e.g. "+ Use this request in..."). */
  end?: React.ReactNode;
  /** Open the collections sidebar at a segment: the index into `crumbs`. */
  onReveal: (index: number) => void;
  renaming: boolean;
  onRenamingChange: (renaming: boolean) => void;
  onRename: (name: string) => void;
}

/**
 * Where the open request is saved, as a path above the URL bar: Collection › Folder › Request name.
 * Every segment opens the sidebar at that collection or folder; the name renames in place (double-click, the pencil, or F2).
 * Saved requests show their status at the right end.
 */
export function RequestCrumb({ crumbs, name, status, end, onReveal, renaming, onRenamingChange, onRename }: Props) {
  const title = name || "Untitled request";
  return (
    <nav className="request-crumb" aria-label="Where this request is saved">
      <ol>
        {crumbs.length === 0 ? (
          <li>
            <span className="crumb-unsaved-where">Not in a collection</span>
            <span className="crumb-sep" aria-hidden>
              <ChevronRight className="size-3 text-muted-foreground/60" />
            </span>
          </li>
        ) : (
          crumbs.map((c, i) => (
            <li key={i}>
              <Button variant="ghost" size="xs" className="crumb-seg h-5.5 px-1.5 font-normal text-muted-foreground hover:text-foreground" onClick={() => onReveal(i)} title={`Show ${c} in the sidebar`}>
                {c}
              </Button>
              <span className="crumb-sep" aria-hidden>
                <ChevronRight className="size-3 text-muted-foreground/60" />
              </span>
            </li>
          ))
        )}
        {renaming ? (
          <li className="crumb-cur editing">
            <RenameField
              initial={name}
              onDone={(next) => {
                onRenamingChange(false);
                if (next !== null && next.trim() !== "") onRename(next.trim());
              }}
            />
          </li>
        ) : (
          <li className="crumb-cur" aria-current="page">
            <span className="crumb-name" title={`${title}. Double-click or press F2 to rename.`} onDoubleClick={() => onRenamingChange(true)}>
              {title}
            </span>
            <Button variant="ghost" size="icon-xs" className="crumb-pencil size-5" onClick={() => onRenamingChange(true)} aria-label="Rename request" title="Rename (F2)">
              <Pencil className="size-3" aria-hidden />
            </Button>
          </li>
        )}
      </ol>
      {status && (
        <span className={`crumb-status inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-muted-foreground ${status === "Not saved" ? "unsaved" : ""}`}>
          {status === "Not saved" && <span className="size-1.5 rounded-full bg-amber-400" aria-hidden />}
          {status}
        </span>
      )}
      {end}
    </nav>
  );
}

function RenameField({ initial, onDone }: { initial: string; onDone: (name: string | null) => void }) {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const finish = (name: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(name);
  };
  return (
    <Input
      className="crumb-rename h-6 w-auto min-w-[120px] px-1.5 py-0 text-xs"
      autoFocus
      value={value}
      size={Math.max(12, value.length + 1)}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(value);
        if (e.key === "Escape") {
          e.preventDefault();
          finish(null);
        }
      }}
      aria-label="Request name"
    />
  );
}
