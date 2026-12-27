import { useMemo, useState } from "react";
import { listPickableRequests, type PickableRequest } from "../../lib/testing/requestSources";
import { Modal } from "../shell/Modal";
import { CloseIcon } from "../shell/Icons";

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
    <Modal label={words ? words.title : single ? "Choose a saved request" : "Add saved requests"} onClose={onClose} className="picker">
      <div className="modal-head">
        <h3>{words ? words.title : single ? "Choose the request of this case" : "Add saved requests as test cases"}</h3>
        <button className="icon-btn" onClick={onClose} aria-label="Close">
          <CloseIcon />
        </button>
      </div>
      <div className="picker-body">
        <input className="search" type="search" placeholder="Search name, folder or URL" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
        {all.length === 0 && <p className="muted small">No saved requests yet. Save requests in the Library first{single ? "." : ", or add a blank case."}</p>}
        <ul className="picker-list">
          {shown.map((r) => (
            <li key={r.id}>
              <label className={picked.includes(r.id) ? "active" : ""}>
                <input type={single ? "radio" : "checkbox"} name="picked-request" checked={picked.includes(r.id)} onChange={() => toggle(r.id)} />
                <span className={`method m-${r.request.method.toLowerCase()}`}>{r.request.method}</span>
                <span className="picker-name">
                  {r.path.slice(0, -1).map((p, i) => (
                    <span key={i} className="muted">
                      {p} ›{" "}
                    </span>
                  ))}
                  {r.isExample && <span className="muted">example: </span>}
                  {r.path[r.path.length - 1]}
                </span>
                <span className="muted small picker-url" title={r.request.url}>{r.request.url}</span>
              </label>
            </li>
          ))}
        </ul>
      </div>
      <div className="modal-foot">
        <span className="muted small">{words ? words.note : single ? "The case follows the request you choose, and keeps its own changes." : "Each case follows its saved request. A change you make in a case stays in that case."}</span>
        <button className="secondary" onClick={onClose}>
          Cancel
        </button>
        <button className="secondary" disabled={picked.length === 0} onClick={() => onPick(picked.map((id) => all.find((r) => r.id === id)!).filter(Boolean))}>
          {words ? words.button : single ? "Use this request" : `Add ${picked.length || ""} case${picked.length === 1 ? "" : "s"}`}
        </button>
      </div>
    </Modal>
  );
}
