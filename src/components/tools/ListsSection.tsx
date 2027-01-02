import { useState } from "react";
import { callBody } from "../../lib/tools/engine";
import { addFoundList, addListByPath, addListTable, findLists, listOutline, pickHasNoTable, removeList, updateList, type FoundList, type ListNode } from "../../lib/tools/listBuilder";
import type { CallResult, Tool, ToolCall } from "../../lib/tools/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TrashIcon } from "../shell/Icons";
import { RuleEditor } from "./ListControls";

interface Props {
  tool: Tool;
  call: ToolCall;
  result: CallResult | undefined;
  onChange: (tool: Tool) => void;
}

/**
 * The Lists section of a call's options: the lists the sample response holds, each with its size and the rule that says which item
 * it hands on. Lists can be renamed; the text that names an item is guessed from the first item.
 */
export function ListsSection({ tool, call, result, onChange }: Props) {
  const json = result?.state === "done" ? callBody(result) : undefined;
  const found = findLists(json);
  const outline = listOutline(call, found);
  const [path, setPath] = useState("");
  const hasSample = result?.state === "done";

  const add = (f: FoundList, parent?: string) => onChange(addFoundList(tool, call.id, f, parent).tool);

  return (
    <div className="call-lists" role="group" aria-label={`Lists in ${call.name}`}>
      <h5 className="text-xs font-semibold text-foreground">Lists</h5>
      {outline.nodes.length === 0 && outline.suggestions.length === 0 && (
        <p className="small muted text-muted-foreground">{hasSample ? "The answer has no lists." : "Look up to find the lists in the answer."}</p>
      )}
      {outline.nodes.length > 0 && (
        <ul className="list-tree">
          {outline.nodes.map((n) => (
            <ListItem key={n.list.id} tool={tool} call={call} node={n} onChange={onChange} onAdd={add} />
          ))}
        </ul>
      )}
      {outline.suggestions.length > 0 && (
        <div className="list-found flex flex-wrap items-center gap-1.5">
          <span className="muted small text-muted-foreground">Found in the answer:</span>
          {outline.suggestions.map((f) => (
            <Button key={f.path} type="button" variant="link" size="xs" className="link-btn small" onClick={() => add(f)} title={`Add the list at ${f.path}`}>
              + {f.name} ({f.size})
            </Button>
          ))}
        </div>
      )}
      <form
        className="list-add-path flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const r = addListByPath(tool, call.id, path);
          if (r.list) {
            onChange(r.tool);
            setPath("");
          }
        }}
      >
        <Input type="text" className="mono h-8 text-xs" value={path} placeholder="Or type a path, e.g. $.devices" aria-label={`Path of a list in ${call.name}`} spellCheck={false} onChange={(e) => setPath(e.target.value)} />
        <Button type="submit" variant="secondary" size="sm" className="secondary" disabled={!path.trim()}>
          Add
        </Button>
      </form>
    </div>
  );
}

function ListItem({ tool, call, node, onChange, onAdd }: { tool: Tool; call: ToolCall; node: ListNode; onChange: (t: Tool) => void; onAdd: (f: FoundList, parent?: string) => void }) {
  const { list, found } = node;
  const patch = (p: Partial<typeof list>) => onChange(updateList(tool, call.id, list.id, p));
  const items = found ? [found.first] : [];
  return (
    <li className="list-card rounded-md border border-border bg-card/60 p-2.5">
      <div className="list-head flex items-center gap-2">
        <Input className="list-name h-7 text-xs font-medium" type="text" value={list.name} aria-label="List name" onChange={(e) => patch({ name: e.target.value })} spellCheck={false} />
        <Badge variant={found ? "secondary" : "outline"} className="muted small list-size shrink-0 text-[10px]" title={found ? `Read from ${list.path || "$"}` : "This path is not a list in the answer"}>
          {found ? `${found.size} ${found.size === 1 ? "item" : "items"}` : "not in the answer"}
        </Badge>
        <Button type="button" variant="ghost" size="icon-xs" className="icon-btn" aria-label={`Remove list ${list.name}`} title="Remove this list. Values that read it show as missing." onClick={() => onChange(removeList(tool, call.id, list.id))}>
          <TrashIcon />
        </Button>
      </div>
      <div className="list-path mono small muted text-muted-foreground">{list.parentListId ? `in each item: ${list.path || "$"}` : list.path || "$"}</div>
      <div className="list-rule">
        <span className="small muted text-muted-foreground">Item to use</span>
        <RuleEditor ctx={{ tool, callId: call.id, items }} rule={list.choose} label={list.name} onChange={(choose) => patch({ choose })} />
      </div>
      {pickHasNoTable(tool, call, list.id) && (
        <p className="small tone-warn list-no-table" role="status">
          Nothing shows this list, so a lookup would wait for a row you cannot pick.{" "}
          <Button type="button" variant="link" size="xs" className="link-btn small" onClick={() => onChange(addListTable(tool, call.id, list.id))}>
            Add a table for {list.name}
          </Button>
        </p>
      )}
      <Label className="field small list-label flex-col items-stretch gap-1">
        Shown when choosing
        <Input type="text" className="mono h-7 text-xs" value={list.labelPath} placeholder="$.name" aria-label={`Shown when choosing in ${list.name}`} spellCheck={false} onChange={(e) => patch({ labelPath: e.target.value })} />
      </Label>
      {(node.children.length > 0 || node.suggestions.length > 0) && (
        <div className="list-inner">
          {node.children.length > 0 && (
            <ul className="list-tree">
              {node.children.map((c) => (
                <ListItem key={c.list.id} tool={tool} call={call} node={c} onChange={onChange} onAdd={onAdd} />
              ))}
            </ul>
          )}
          {node.suggestions.length > 0 && (
            <div className="list-found flex flex-wrap items-center gap-1.5">
              <span className="muted small text-muted-foreground">Inside each {list.name.toLowerCase()} item:</span>
              {node.suggestions.map((f) => (
                <Button key={f.path} type="button" variant="link" size="xs" className="link-btn small" onClick={() => onAdd(f, list.id)}>
                  + {f.name}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}
    </li>
  );
}
