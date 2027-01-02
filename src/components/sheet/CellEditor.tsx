import { useLayoutEffect, useRef, useState } from "react";
import { Textarea } from "@/components/ui/textarea";
import { matchesShortcut } from "../../lib/shortcuts";

export interface Editing {
  text: string;
  /** Started by typing, so the arrow keys go to the next cell and not through the text. */
  typed: boolean;
}

export type Leave = "down" | "up" | "right" | "left" | "stay" | "away";

interface Props {
  editing: Editing;
  label: string;
  /** Null: the text is dropped. "away": the focus went elsewhere. */
  onDone: (text: string | null, leave: Leave) => void;
}

const ARROWS: Record<string, Leave> = { ArrowDown: "down", ArrowUp: "up", ArrowLeft: "left", ArrowRight: "right" };
const MOST_LINES = 6;

/** The one text field of the grid, in the cell being typed in. What is typed stays here until it is done, so nothing else draws. */
export function CellEditor({ editing, label, onDone }: Props) {
  const [text, setText] = useState(editing.text);
  const field = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  const dirty = useRef(false);
  dirty.current = editing.typed || text !== editing.text;
  const finish = (value: string | null, leave: Leave) => {
    if (done.current) return;
    done.current = true;
    onDone(value, leave);
  };
  useLayoutEffect(() => {
    field.current?.focus({ preventScroll: true });
    field.current?.setSelectionRange(text.length, text.length);
    const warn = (event: BeforeUnloadEvent) => {
      if (!done.current && dirty.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Textarea
      ref={field}
      className="rs-editor min-h-0 rounded-none border-0 bg-background px-1.5 py-0.5 text-[12px] shadow-none focus-visible:ring-1 focus-visible:ring-ring"
      aria-label={label}
      value={text}
      rows={Math.min(MOST_LINES, text.split("\n").length)}
      spellCheck={false}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => finish(text, "away")}
      onKeyDown={(e) => {
        if (matchesShortcut("close-tab", e.nativeEvent)) {
          finish(text, "away");
          return;
        }
        if (e.nativeEvent.isComposing) return;
        const ctrl = e.ctrlKey || e.metaKey;
        if (e.key === "Enter" && ctrl) {
          // Goes on to the window, which sends your own row with the value typed here.
          finish(text, "stay");
          return;
        }
        if (ctrl) return;
        e.stopPropagation();
        const leave: Leave | undefined = e.key === "Enter" && !e.altKey ? (e.shiftKey ? "up" : "down") : e.key === "Tab" ? (e.shiftKey ? "left" : "right") : editing.typed && !e.shiftKey && !e.altKey ? ARROWS[e.key] : undefined;
        if (e.key === "Escape" || leave) {
          e.preventDefault();
          e.nativeEvent.stopImmediatePropagation();
          finish(leave ? text : null, leave ?? "stay");
        } else if (e.key === "Enter") {
          e.preventDefault();
          const { selectionStart: from, selectionEnd: to } = e.currentTarget;
          e.currentTarget.setRangeText("\n", from, to, "end");
          setText(e.currentTarget.value);
        }
      }}
    />
  );
}
