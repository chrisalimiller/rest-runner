import { useCollapsed } from "./shell/useCollapsed";

interface Props {
  /** Remembers the fold choice for this corner. */
  id: string;
  label: string;
  role?: "toolbar" | "status";
  children: React.ReactNode;
}

/** An editor's tools, floating in its top-right corner. The small arrow at the end folds them to a single dot if they are in the way. */
export function EditorCorner({ id, label, role = "toolbar", children }: Props) {
  const [folded, toggle] = useCollapsed(`rest-runner.corner.${id}`);
  if (folded) {
    return (
      <div className="editor-corner folded">
        <button className="block-icon-btn" onClick={toggle} aria-label={`Show ${label.toLowerCase()}`} title={`Show ${label.toLowerCase()}`} aria-expanded={false}>
          ⋯
        </button>
      </div>
    );
  }
  return (
    <div className="editor-corner" role={role} aria-label={label}>
      {children}
      <button className="block-icon-btn editor-corner-fold" onClick={toggle} aria-label={`Hide ${label.toLowerCase()}`} title="Hide these tools" aria-expanded>
        ›
      </button>
    </div>
  );
}
