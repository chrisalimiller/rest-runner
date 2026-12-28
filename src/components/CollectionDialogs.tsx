import type { DestinationChoice } from "../lib/requestSaves";
import { useState } from "react";
import { destinations, type Collection, type Destination } from "../lib/collections";
import { Modal } from "./shell/Modal";
import { CloseIcon } from "./shell/Icons";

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
    <Modal label={title} onClose={onClose} className="small-modal">
      <div className="modal-head">
        <h3>{title}</h3>
        <button className="icon-btn" onClick={onClose} aria-label="Close">
          <CloseIcon />
        </button>
      </div>
      {children}
    </Modal>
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
        <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Save to" disabled={disabled}>
          {destinations(collections).map((d) => (
            <option key={destKey(d.dest)} value={destKey(d.dest)} disabled={!allow(d.dest)}>
              {d.label.replace(/ \/ /g, " › ")}
            </option>
          ))}
          <option value={NEW_COLLECTION}>+ New collection…</option>
        </select>
        {value === NEW_COLLECTION && <input value={newName} onChange={(e) => onNewNameChange(e.target.value)} placeholder="Collection name" aria-label="Collection name" disabled={disabled} />}
      </>
    );
  }
  return (
    <>
      <label className="field">
        <span>Save to</span>
        <select value={value} onChange={(e) => onChange(e.target.value)} size={Math.min(10, Math.max(4, destinations(collections).length + 1))}>
          {destinations(collections).map((d) => (
            <option key={destKey(d.dest)} value={destKey(d.dest)} disabled={!allow(d.dest)}>
              {d.depth === 0 ? d.label : d.label.replace(/ \/ /g, " › ")}
            </option>
          ))}
          <option value={NEW_COLLECTION}>+ New collection…</option>
        </select>
      </label>
      {value === NEW_COLLECTION && (
        <label className="field">
          <span>Collection name</span>
          <input value={newName} onChange={(e) => onNewNameChange(e.target.value)} autoFocus placeholder="e.g. Users API" />
        </label>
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
        className="dialog-body"
        onChange={onEdit}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className="field">
          <span>Request name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus onFocus={(e) => e.target.select()} />
        </label>
        <DestinationPicker collections={collections} value={target} onChange={setTarget} newName={newName} onNewNameChange={setNewName} />
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="secondary" disabled={!valid}>
            Save
          </button>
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
        className="dialog-body"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          if (target === NEW_COLLECTION) onMove({ newCollection: newName.trim() });
          else onMove({ dest: parseKey(target), newFolder: folderName.trim() || undefined });
        }}
      >
        <DestinationPicker collections={collections} value={target} onChange={setTarget} newName={newName} onNewNameChange={setNewName} allow={allow} />
        {target !== NEW_COLLECTION && (
          <label className="field">
            <span>New folder inside it (optional)</span>
            <input value={folderName} onChange={(e) => setFolderName(e.target.value)} placeholder="Leave empty to move it straight there" />
          </label>
        )}
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="secondary" disabled={!valid}>
            Move
          </button>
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
        className="dialog-body"
        onChange={onEdit}
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onSave(name.trim(), keepResponse && choice !== "none");
        }}
      >
        <p className="muted small">
          An example keeps a copy of the URL, params, headers, body and auth under the same request, so you can keep sample payloads
          side by side.
        </p>
        <label className="field">
          <span>Example name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus onFocus={(e) => e.target.select()} placeholder="e.g. Missing email" />
        </label>
        {choice === "differs" ? (
          <fieldset className="field radio-group">
            <legend>The request changed since it was sent. Which should the example keep?</legend>
            <label className="check">
              <input type="radio" name="example-content" checked={keepResponse} onChange={() => setKeepResponse(true)} />
              The request as sent, with its response ({responseLabel})
            </label>
            <label className="check">
              <input type="radio" name="example-content" checked={!keepResponse} onChange={() => setKeepResponse(false)} />
              Your current edits, without a response
            </label>
          </fieldset>
        ) : (
          <p className="muted small">
            {choice === "same" ? `The last response (${responseLabel}) is kept as its sample.` : "No response to keep yet. Send the request first to save its response too."}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="secondary" disabled={!name.trim()}>
            Save example
          </button>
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
        className="dialog-body"
        onSubmit={(e) => {
          e.preventDefault();
          onExport(include, includeCertFiles);
        }}
      >
        {rows && (
          <div className="export-rows">
            <h4>Rows</h4>
            <p>{rows}</p>
          </div>
        )}
        {secretCount > 0 && (
          <fieldset className="field radio-group">
            <legend>Include secret values?</legend>
            <p className="muted small">
              {secretCount} environment variable{secretCount === 1 ? " is" : "s are"} marked secret.
            </p>
            <label className="check">
              <input type="radio" name="include-secrets" checked={!include} onChange={() => setInclude(false)} autoFocus />
              Leave them out (recommended). Whoever imports the file sees which values to fill in.
            </label>
            <label className="check">
              <input type="radio" name="include-secrets" checked={include} onChange={() => setInclude(true)} />
              Include them. Anyone with the file can read them.
            </label>
          </fieldset>
        )}
        {certificateFileCount > 0 && (
          <fieldset className="field radio-group">
            <legend>Certificates</legend>
            <p className="muted small">
              {certificateFileCount} certificate{certificateFileCount === 1 ? "" : "s"} imported. The file always has their names and address patterns.
            </p>
            <label className="check">
              <input type="checkbox" checked={includeCertFiles} onChange={(e) => setIncludeCertFiles(e.target.checked)} />
              Include the certificate files and passphrases. The file then holds private keys: anyone with it can act as you.
            </label>
          </fieldset>
        )}
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="secondary">
            Export
          </button>
        </div>
      </form>
    </SmallModal>
  );
}
