import { useState } from "react";
import type { Project } from "../../lib/library/projects";
import { CloseIcon } from "../shell/Icons";
import { Modal } from "../shell/Modal";

interface Props {
  projects: readonly Project[];
  /** The project it is in. */
  from: string | undefined;
  itemName: string;
  onMove: (to: { id: string } | { newProject: string }) => void;
  onClose: () => void;
}

const NEW = "";

/** Picks another project for a collection, suite, flow or tool. */
export function MoveToProjectDialog({ projects, from, itemName, onMove, onClose }: Props) {
  const others = projects.filter((p) => p.id !== from);
  const [target, setTarget] = useState(others[0]?.id ?? NEW);
  const [name, setName] = useState("");
  const valid = target !== NEW || name.trim() !== "";
  return (
    <Modal label={`Move "${itemName}"`} onClose={onClose} className="small-modal">
      <div className="modal-head">
        <h3>Move "{itemName}"</h3>
        <button className="icon-btn" onClick={onClose} aria-label="Close">
          <CloseIcon />
        </button>
      </div>
      <form
        className="dialog-body"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) onMove(target === NEW ? { newProject: name.trim() } : { id: target });
        }}
      >
        <label className="field">
          <span>Project</span>
          <select value={target} onChange={(e) => setTarget(e.target.value)} data-autofocus>
            {others.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value={NEW}>+ New project…</option>
          </select>
        </label>
        {target === NEW && (
          <label className="field">
            <span>Project name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Billing" />
          </label>
        )}
        <p className="muted small">Everything that uses it goes on working: requests of any project can be used everywhere.</p>
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="secondary" disabled={!valid}>
            Move
          </button>
        </div>
      </form>
    </Modal>
  );
}
