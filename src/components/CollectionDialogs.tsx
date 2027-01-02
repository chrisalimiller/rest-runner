import type { DestinationChoice } from "../lib/requestSaves";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { destinations, type Collection, type Destination } from "../lib/collections";

export const NEW_COLLECTION = "__new__";

export function destKey(d: Destination): string {
  return `${d.collectionId}|${d.folderId ?? ""}`;
}

export function parseKey(key: string): Destination {
  const [collectionId, folderId] = key.split("|");
  return { collectionId, folderId: folderId || null };
}

function SmallModal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="small-modal sm:max-w-md" aria-label={title}>
        <DialogHeader className="modal-head">
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

/** Picks a collection or folder, with an option to type a new collection name. `compact` is a one-line dropdown for toolbars. */
export function DestinationPicker({
  collections,
  value,
  onChange,
  newName,
  onNewNameChange,
  allow = () => true,
  compact = false,
  disabled = false,
}: {
  collections: Collection[];
  value: string;
  onChange: (key: string) => void;
  newName: string;
  onNewNameChange: (name: string) => void;
  allow?: (d: Destination) => boolean;
  compact?: boolean;
  disabled?: boolean;
}) {
  if (compact) {
    return (
      <>
        <Select value={value} onValueChange={onChange} disabled={disabled}>
          <SelectTrigger aria-label="Save to" className="h-7 w-auto min-w-[160px] text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {destinations(collections).map((d) => (
              <SelectItem key={destKey(d.dest)} value={destKey(d.dest)} disabled={!allow(d.dest)}>
                {d.label.replace(/ \/ /g, " › ")}
              </SelectItem>
            ))}
            <SelectItem value={NEW_COLLECTION}>+ New collection…</SelectItem>
          </SelectContent>
        </Select>
        {value === NEW_COLLECTION && (
          <Input value={newName} onChange={(e) => onNewNameChange(e.target.value)} placeholder="Collection name" aria-label="Collection name" disabled={disabled} className="h-7 w-40 text-xs" />
        )}
      </>
    );
  }
  return (
    <>
      <div className="field flex flex-col gap-1.5">
        <Label htmlFor="dest-picker-select" className="text-xs text-muted-foreground">Save to</Label>
        <Select value={value} onValueChange={onChange} disabled={disabled}>
          <SelectTrigger id="dest-picker-select" aria-label="Save to" className="w-full text-[13px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {destinations(collections).map((d) => (
              <SelectItem key={destKey(d.dest)} value={destKey(d.dest)} disabled={!allow(d.dest)}>
                {d.depth === 0 ? d.label : d.label.replace(/ \/ /g, " › ")}
              </SelectItem>
            ))}
            <SelectItem value={NEW_COLLECTION}>+ New collection…</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {value === NEW_COLLECTION && (
        <div className="field flex flex-col gap-1.5">
          <Label className="text-xs text-muted-foreground">Collection name</Label>
          <Input value={newName} onChange={(e) => onNewNameChange(e.target.value)} autoFocus placeholder="e.g. Users API" />
        </div>
      )}
    </>
  );
}

/** Where to put something. `newFolder` (Move only) creates a folder with that name inside `dest` and puts the item there. */
export type { DestinationChoice };

interface SaveProps {
  collections: Collection[];
  initialName: string;
  initialDest: Destination | null;
  onSave: (name: string, choice: DestinationChoice) => void;
  onClose: () => void;
  onEdit: () => void;
}

/** Asks where to save a request that is not in a collection yet. */
export function SaveRequestDialog({ collections, initialName, initialDest, onSave, onClose, onEdit }: SaveProps) {
  const first = initialDest ?? (collections[0] ? { collectionId: collections[0].id, folderId: null } : null);
  const [name, setName] = useState(initialName);
  const [target, setTarget] = useState(first ? destKey(first) : NEW_COLLECTION);
  const [newName, setNewName] = useState(collections.length === 0 ? "My requests" : "");
  const valid = name.trim() !== "" && (target !== NEW_COLLECTION || newName.trim() !== "");

  const submit = () => {
    if (!valid) return;
    onSave(name.trim(), target === NEW_COLLECTION ? { newCollection: newName.trim() } : { dest: parseKey(target) });
  };

  return (
    <SmallModal title="Save request" onClose={onClose}>
      <form
        className="dialog-body flex flex-col gap-3"
        onChange={onEdit}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="field flex flex-col gap-1.5">
          <Label className="text-xs text-muted-foreground">Request name</Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus onFocus={(e) => e.target.select()} />
        </div>
        <DestinationPicker collections={collections} value={target} onChange={setTarget} newName={newName} onNewNameChange={setNewName} />
        <div className="dialog-actions flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={!valid}>
            Save
          </Button>
        </div>
      </form>
    </SmallModal>
  );
}

interface MoveProps {
  collections: Collection[];
  itemName: string;
  allow: (d: Destination) => boolean;
  onMove: (choice: DestinationChoice) => void;
  onClose: () => void;
}

/** Picks a new collection or folder for a request or folder. */
export function MoveDialog({ collections, itemName, allow, onMove, onClose }: MoveProps) {
  const firstAllowed = destinations(collections).find((d) => allow(d.dest));
  const [target, setTarget] = useState(firstAllowed ? destKey(firstAllowed.dest) : NEW_COLLECTION);
  const [newName, setNewName] = useState("");
  const [folderName, setFolderName] = useState("");
  const valid = target === NEW_COLLECTION ? newName.trim() !== "" : allow(parseKey(target));
  return (
    <SmallModal title={`Move "${itemName}"`} onClose={onClose}>
      <form
        className="dialog-body flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          if (target === NEW_COLLECTION) onMove({ newCollection: newName.trim() });
          else onMove({ dest: parseKey(target), newFolder: folderName.trim() || undefined });
        }}
      >
        <DestinationPicker collections={collections} value={target} onChange={setTarget} newName={newName} onNewNameChange={setNewName} allow={allow} />
        {target !== NEW_COLLECTION && (
          <div className="field flex flex-col gap-1.5">
            <Label className="text-xs text-muted-foreground">New folder inside it (optional)</Label>
            <Input value={folderName} onChange={(e) => setFolderName(e.target.value)} placeholder="Leave empty to move it straight there" />
          </div>
        )}
        <div className="dialog-actions flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={!valid}>
            Move
          </Button>
        </div>
      </form>
    </SmallModal>
  );
}

interface ExampleProps {
  requestName: string;
  initialName: string;
  /** Whether there is a sent response to keep, and whether the request was changed since. */
  choice: "none" | "same" | "differs";
  responseLabel: string;
  onSave: (name: string, keepResponse: boolean) => void;
  onClose: () => void;
  onEdit: () => void;
}

/** Names a new example. With a response to keep, it holds the request that got it; only a changed request asks which to keep. */
export function ExampleDialog({ requestName, initialName, choice, responseLabel, onSave, onClose, onEdit }: ExampleProps) {
  const [name, setName] = useState(initialName);
  const [keepResponse, setKeepResponse] = useState(true);
  return (
    <SmallModal title={`New example of "${requestName}"`} onClose={onClose}>
      <form
        className="dialog-body flex flex-col gap-3"
        onChange={onEdit}
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onSave(name.trim(), keepResponse && choice !== "none");
        }}
      >
        <p className="muted small text-xs text-muted-foreground">
          An example keeps a copy of the URL, params, headers, body and auth under the same request, so you can keep sample payloads
          side by side.
        </p>
        <div className="field flex flex-col gap-1.5">
          <Label className="text-xs text-muted-foreground">Example name</Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus onFocus={(e) => e.target.select()} placeholder="e.g. Missing email" />
        </div>
        {choice === "differs" ? (
          <fieldset className="field radio-group flex flex-col gap-2">
            <legend className="mb-1 text-xs font-medium text-foreground">The request changed since it was sent. Which should the example keep?</legend>
            <RadioGroup value={keepResponse ? "response" : "edits"} onValueChange={(v) => setKeepResponse(v === "response")} className="gap-2">
              <div className="flex items-center gap-2">
                <RadioGroupItem value="response" id="example-keep-response" />
                <Label htmlFor="example-keep-response" className="cursor-pointer text-xs font-normal text-foreground">
                  The request as sent, with its response ({responseLabel})
                </Label>
              </div>
              <div className="flex items-center gap-2">
                <RadioGroupItem value="edits" id="example-keep-edits" />
                <Label htmlFor="example-keep-edits" className="cursor-pointer text-xs font-normal text-foreground">
                  Your current edits, without a response
                </Label>
              </div>
            </RadioGroup>
          </fieldset>
        ) : (
          <p className="muted small text-xs text-muted-foreground">
            {choice === "same" ? `The last response (${responseLabel}) is kept as its sample.` : "No response to keep yet. Send the request first to save its response too."}
          </p>
        )}
        <div className="dialog-actions flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={!name.trim()}>
            Save example
          </Button>
        </div>
      </form>
    </SmallModal>
  );
}

interface ExportProps {
  /** What to know about the rows of data in the file, or null when it has none. */
  rows: string | null;
  /** How many environment variables are marked secret and have a value. */
  secretCount: number;
  /** How many imported certificates could have their files and passphrases put in the file. */
  certificateFileCount?: number;
  onExport: (includeSecrets: boolean, includeCertificateFiles: boolean) => void;
  onClose: () => void;
}

/** Asks whether secret environment values go into the exported file. Leaving them out is the default. */
export function ExportWorkspaceDialog({ rows, secretCount, certificateFileCount = 0, onExport, onClose }: ExportProps) {
  const [include, setInclude] = useState(false);
  const [includeCertFiles, setIncludeCertFiles] = useState(false);
  return (
    <SmallModal title="Export workspace" onClose={onClose}>
      <form
        className="dialog-body flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          onExport(include, includeCertFiles);
        }}
      >
        {rows && (
          <div className="export-rows rounded-md border border-border bg-card p-3">
            <h4 className="mb-1 text-xs font-semibold text-foreground">Rows</h4>
            <p className="text-xs text-muted-foreground">{rows}</p>
          </div>
        )}
        {secretCount > 0 && (
          <fieldset className="field radio-group flex flex-col gap-2">
            <legend className="mb-1 text-xs font-medium text-foreground">Include secret values?</legend>
            <p className="muted small text-xs text-muted-foreground">
              {secretCount} environment variable{secretCount === 1 ? " is" : "s are"} marked secret.
            </p>
            <RadioGroup value={include ? "include" : "exclude"} onValueChange={(v) => setInclude(v === "include")} className="gap-2">
              <div className="flex items-start gap-2">
                <RadioGroupItem value="exclude" id="export-secrets-no" className="mt-0.5" />
                <Label htmlFor="export-secrets-no" className="cursor-pointer text-xs font-normal leading-relaxed text-foreground">
                  Leave them out (recommended). Whoever imports the file sees which values to fill in.
                </Label>
              </div>
              <div className="flex items-start gap-2">
                <RadioGroupItem value="include" id="export-secrets-yes" className="mt-0.5" />
                <Label htmlFor="export-secrets-yes" className="cursor-pointer text-xs font-normal leading-relaxed text-foreground">
                  Include them. Anyone with the file can read them.
                </Label>
              </div>
            </RadioGroup>
          </fieldset>
        )}
        {certificateFileCount > 0 && (
          <fieldset className="field radio-group flex flex-col gap-2">
            <legend className="mb-1 text-xs font-medium text-foreground">Certificates</legend>
            <p className="muted small text-xs text-muted-foreground">
              {certificateFileCount} certificate{certificateFileCount === 1 ? "" : "s"} imported. The file always has their names and address patterns.
            </p>
            <div className="flex items-start gap-2">
              <Checkbox id="export-cert-files" checked={includeCertFiles} onCheckedChange={(c) => setIncludeCertFiles(c === true)} className="mt-0.5" />
              <Label htmlFor="export-cert-files" className="cursor-pointer text-xs font-normal leading-relaxed text-foreground">
                Include the certificate files and passphrases. The file then holds private keys: anyone with it can act as you.
              </Label>
            </div>
          </fieldset>
        )}
        <div className="dialog-actions flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm">
            Export
          </Button>
        </div>
      </form>
    </SmallModal>
  );
}
