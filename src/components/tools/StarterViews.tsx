import { blockLabel } from "../../lib/tools/builder";
import type { Suggestion } from "../../lib/tools/suggest";
import "./starterViews.css";

interface Props {
  /** What fits the answer, best first. */
  views: Suggestion[];
  /** The one on the page now. */
  shown: number;
  onChoose: (index: number) => void;
  onDismiss: () => void;
}

/**
 * After a tool made from a request ran its sample, the best view is already on the page. This lists it with the others
 * that fit (the same cards as Connect's suggested views); choosing one swaps the block in place.
 */
export function StarterViews({ views, shown, onChoose, onDismiss }: Props) {
  return (
    <section className="cd-suggest starter-views" aria-label="Views that fit this answer">
      <div className="starter-views-head">
        <p className="small">
          <strong>{blockLabel(views[shown].type)}</strong> is on the page, picked from the answer. Other views that fit:
        </p>
        <button type="button" className="link-btn small" onClick={onDismiss}>
          Dismiss
        </button>
      </div>
      <ul className="cd-suggest-list">
        {views.map((s, i) => (
          <li key={`${s.type}-${i}`}>
            <button type="button" className="cd-suggest-card" aria-pressed={i === shown} onClick={() => i !== shown && onChoose(i)}>
              <span className="cd-suggest-type">
                {blockLabel(s.type)}
                {i === shown ? " · on the page" : ""}
              </span>
              <span className="cd-suggest-why">{s.why}</span>
              {s.fields.length > 0 && <span className="cd-suggest-fields muted small">{s.fields.map((f) => f.label).join(", ")}</span>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
