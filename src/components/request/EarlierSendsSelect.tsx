import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { earlierSendLabel, earlierSendTone, sendTooltip, whenLabel, type EarlierSend } from "../../lib/earlierSends";
import { moveIndex } from "../../lib/listbox";
import { ExitDiv } from "../ExitDiv";
import type { HistoryEntry } from "../../lib/types";

interface Props {
  items: EarlierSend[];
  /** Id of the send on screen (a history entry), or null when the response is the live one. */
  currentId: string | null;
  /** The environment selected now; sends from another one name theirs. */
  envName?: string;
  /** The whole history, for the "what changed since the previous send" tooltips. */
  history: HistoryEntry[];
  /** More sends exist in the 30-day window than are loaded so far. */
  hasMore?: boolean;
  onShowMore?: () => void;
  onOpen: (item: EarlierSend) => void;
}

const idOf = (item: EarlierSend) => (item.kind === "send" ? item.entry.id : item.run.id);

/**
 * The pill at the end of the response status field: "Latest ▾" or "11m ago ▾". Opens a listbox of this request's
 * earlier sends and runs of its rows, built like the method dropdown at the other end of the URL bar.
 */
export function EarlierSendsSelect({ items, currentId, envName, history, hasMore, onShowMore, onOpen }: Props) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  /** The oldest send when older ones were asked for. The first one after it becomes active. */
  const oldest = useRef<string | null>(null);
  const id = useId();
  const now = new Date();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const option = document.getElementById(`${id}-${active}`);
    const list = option?.parentElement;
    if (!option || !list) return;
    const bottom = option.offsetTop + option.offsetHeight;
    if (option.offsetTop < list.scrollTop) list.scrollTop = active === 0 ? 0 : option.offsetTop;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [open, active, id]);

  useLayoutEffect(() => {
    if (!open || !oldest.current) return;
    const last = items.findIndex((it) => idOf(it) === oldest.current);
    const next = items.findIndex((it, i) => i > last && it.kind === "send");
    if (next < 0) return;
    oldest.current = null;
    setActive(next);
  }, [items, open]);

  if (items.length === 0) return null;

  const showsMore = !!hasMore && !!onShowMore;
  const count = items.length + (showsMore ? 1 : 0);
  const activeAt = Math.min(active, count - 1);
  const current = items.findIndex((it) => it.kind === "send" && it.entry.id === currentId);
  const text = current === 0 ? "Latest" : current > 0 ? whenLabel(items[current].at, now, true) : `${items.length}${hasMore ? "+" : ""} earlier`;
  const dotTone = current >= 0 ? earlierSendTone(items[current]) : earlierSendTone(items[0]);

  const prevSendById = new Map<string, HistoryEntry>();
  if (open) {
    const seen = new Map<string, HistoryEntry>();
    for (let i = history.length - 1; i >= 0; i--) {
      const h = history[i];
      const reqId = h.def?.id;
      if (!reqId) continue;
      const prev = seen.get(reqId);
      if (prev) prevSendById.set(h.id, prev);
      seen.set(reqId, h);
    }
  }

  const moveTo = (i: number) => {
    oldest.current = null;
    setActive(i);
  };
  const show = () => {
    moveTo(Math.max(0, current));
    setOpen(true);
  };
  const choose = (i: number) => {
    if (i === items.length) {
      const last = items.filter((it) => it.kind === "send").at(-1);
      oldest.current = last ? idOf(last) : null;
      onShowMore?.();
      return;
    }
    setOpen(false);
    onOpen(items[i]);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      return;
    }
    if (e.key === "Tab") return setOpen(false);
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (!open) show();
      else choose(activeAt);
      return;
    }
    const next = moveIndex(open ? activeAt : Math.max(0, current), e.key, open ? count : items.length);
    if (next !== null) {
      e.preventDefault();
      if (open) moveTo(next);
      else show();
    }
  };

  return (
    <div ref={root} className="earlier-select">
      <button
        type="button"
        role="combobox"
        className="earlier-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={open ? `${id}-${activeAt}` : undefined}
        aria-label="Earlier sends of this request"
        title="Earlier sends of this request"
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKeyDown}
      >
        <i className={`send-dot tone-${dotTone}`} aria-hidden />
        <span>{text}</span>
        <svg
          className="earlier-caret"
          width={12}
          height={12}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          data-icon=""
          aria-hidden="true"
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <ExitDiv id={`${id}-list`} role="listbox" className="earlier-list-popup rr-pop rr-pop-tr" aria-label="Earlier sends of this request">
          <div className="earlier-list-head">Sends of this request</div>
          {items.map((item, i) => (
            <div
              key={idOf(item)}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === current}
              className={`earlier-option ${i === activeAt ? "active" : ""} ${i === current ? "current" : ""}`}
              title={
                item.kind === "send"
                  ? sendTooltip(item.entry, prevSendById.has(item.entry.id) ? [item.entry, prevSendById.get(item.entry.id)!] : [item.entry])
                  : `Open the run of the rows from ${item.run.csvName}`
              }
              onMouseEnter={() => moveTo(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(i)}
            >
              <i className={`send-dot tone-${earlierSendTone(item)}`} aria-hidden />
              <span className="earlier-option-label">{earlierSendLabel(item, now, envName)}</span>
              {i === 0 && <span className="earlier-option-tag">Latest</span>}
            </div>
          ))}
          {showsMore && (
            <div
              key="more"
              id={`${id}-${items.length}`}
              role="option"
              aria-selected={false}
              className={`earlier-more ${activeAt === items.length ? "active" : ""}`}
              onMouseEnter={() => setActive(items.length)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(items.length)}
            >
              Show older sends
            </div>
          )}
        </ExitDiv>
      )}
    </div>
  );
}
