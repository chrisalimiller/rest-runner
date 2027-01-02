import { useState } from "react";
import type { Project } from "../../lib/library/projects";
import { Button } from "@/components/ui/button";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface Props {
  projects: readonly Project[];
  /** The project it is in. */
  from: string | undefined;
  itemName: string;
  onMove: (to: { id: string } | { newProject: string }) => void;
  onClose: () => void;
}

const NEW = "__new_project__";

/** Picks another project for a collection, suite, flow or tool. */
export function MoveToProjectDialog({ projects, from, itemName, onMove, onClose }: Props) {
  const others = projects.filter((p) => p.id !== from);
  const [target, setTarget] = useState(others[0]?.id ?? NEW);
  const [name, setName] = useState("");
  const valid = target !== NEW || name.trim() !== "";
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[420px]" aria-label={`Move "${itemName}"`}>
        <DialogHeader>
          <DialogTitle>Move "{itemName}"</DialogTitle>
          <DialogDescription>
            Everything that uses it goes on working: requests of any project can be used everywhere.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) onMove(target === NEW ? { newProject: name.trim() } : { id: target });
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="move-project-select">Project</Label>
            <Select value={target} onValueChange={setTarget}>
              <SelectTrigger id="move-project-select" autoFocus>
                <SelectValue placeholder="Choose a project" />
              </SelectTrigger>
              <SelectContent>
                {others.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
                <SelectItem value={NEW}>+ New project…</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {target === NEW && (
            <div className="grid gap-1.5">
              <Label htmlFor="move-project-name">Project name</Label>
              <Input
                id="move-project-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Billing"
              />
            </div>
          )}
          <DialogFooter className="pt-1">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="secondary" disabled={!valid}>
              Move
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
