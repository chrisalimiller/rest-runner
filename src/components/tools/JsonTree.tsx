import { useEffect, useMemo, useState } from "react";
import { buildTree, type TreeNode } from "../../lib/tools/builder";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ChevronDownIcon, ChevronRightIcon, CheckIcon } from "../shell/Icons";

interface Props {
  /** The sample response (or one row of it). */
  sample: unknown;
  /** Whether a path is already picked. */
  isPicked: (path: string) => boolean;
  /** A click on a value. */
  onPick: (path: string) => void;
  /** Name of the whole sample in the first line. */
  rootLabel?: string;
  /** Whether the whole sample can be picked (a JSON block, or a pick-a-row list). */
  rootPickable?: boolean;
  /** Names the first line for a screen reader, e.g. "Pick the fields to show". */
  label: string;
  /** Opens this path and the rows above it. A new object (even for the same path) opens it again. */
  reveal?: { path: string };
}

/** A sample response as a tree. Click a value to pick it; the paths it produces are the ones readPath reads. */
export function JsonTree({ sample, isPicked, onPick, rootLabel = "Whole response", rootPickable = false, label, reveal }: Props) {
  const root = useMemo(() => buildTree(sample), [sample]);
  return (
    <div className="json-tree rounded-md border border-border bg-background/80 p-1.5" role="tree" aria-label={label}>
      <TreeRow node={root} depth={0} isPicked={isPicked} onPick={onPick} rootLabel={rootLabel} rootPickable={rootPickable} reveal={reveal} />
    </div>
  );
}

interface RowProps {
  node: TreeNode;
  depth: number;
  isPicked: (path: string) => boolean;
  onPick: (path: string) => void;
  rootLabel: string;
  rootPickable: boolean;
  reveal?: { path: string };
}

/** Whether `path` is this node or inside it. */
function onTheWayTo(node: string, path: string): boolean {
  return path === node || path.startsWith(`${node}.`) || path.startsWith(`${node}[`);
}

function TreeRow({ node, depth, isPicked, onPick, rootLabel, rootPickable, reveal }: RowProps) {
  const [open, setOpen] = useState(depth < 2);
  useEffect(() => {
    if (reveal && onTheWayTo(node.path, reveal.path)) setOpen(true);
  }, [reveal, node.path]);
  const branch = node.kind === "object" || node.kind === "array";
  const isRoot = depth === 0;
  const pickable = node.pickable && (!isRoot || rootPickable || !branch);
  const picked = pickable && isPicked(node.path);
  const name = isRoot ? rootLabel : node.key;
  const hidden = node.kind === "array" && node.total !== undefined && node.total > node.children.length ? node.total - node.children.length : 0;
  return (
    <div role="treeitem" aria-expanded={branch ? open : undefined} aria-selected={picked} className="json-node">
      <div
        className={cn(
          picked ? "json-line picked bg-primary/12 text-foreground" : "json-line hover:bg-accent/60",
          "rounded-[4px] transition-colors duration-100",
        )}
        style={{ paddingLeft: depth * 14 }}
      >
        {branch ? (
          <Button type="button" variant="ghost" size="icon-xs" className="json-twisty h-5 w-4 shrink-0 text-muted-foreground hover:text-foreground" onClick={() => setOpen(!open)} aria-label={open ? `Collapse ${name}` : `Expand ${name}`}>
            <span aria-hidden="true">{open ? <ChevronDownIcon size={10} /> : <ChevronRightIcon size={10} />}</span>
          </Button>
        ) : (
          <span className="json-twisty" aria-hidden="true" />
        )}
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="json-pick h-auto flex-1 justify-start gap-1.5 rounded-none px-1 py-0.5 text-left font-normal"
          disabled={!pickable}
          onClick={() => onPick(node.path)}
          title={pickable ? `${picked ? "Remove" : "Use"} ${node.path}` : node.pickable ? "Open it to pick a value inside" : "This name cannot be written as a path"}
          data-path={node.path}
        >
          <span className="json-key">{name}</span>
          <span className={`json-val kind-${node.kind}`}>{node.preview}</span>
          {picked && (
            <span className="json-check text-primary" aria-hidden="true">
              <CheckIcon size={11} />
            </span>
          )}
        </Button>
      </div>
      {branch && open && (
        <div role="group">
          {node.children.map((c) => (
            <TreeRow key={`${c.path}:${c.key}`} node={c} depth={depth + 1} isPicked={isPicked} onPick={onPick} rootLabel={rootLabel} rootPickable={rootPickable} reveal={reveal} />
          ))}
          {hidden > 0 && (
            <div className="json-more muted small text-muted-foreground" style={{ paddingLeft: (depth + 1) * 14 + 22 }}>
              {hidden} more like these
            </div>
          )}
        </div>
      )}
    </div>
  );
}
