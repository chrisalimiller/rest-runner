import { memo, useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import type { CaptureSource } from "../../lib/capture";
import { isValue, layoutJson, pathOf, pickLine, type Layout, type Line, type PickedValue, type PickUse } from "./jsonText";
import "./valuePicker.css";

interface Props {
  /** The whole answer, as it arrived. */
  answer: CaptureSource;
  use: PickUse;
  /** Hides secrets in everything shown. */
  mask: (text: string) => string;
  /** Why a path cannot be picked right now, such as being a column already, or null. */
  blocked?: (path: string) => string | null;
}

/** Fixed, so the place of a line is known without measuring. Also in valuePicker.css. */
const LINE_HEIGHT = 20;
const CHUNK = 100;
/** A longer value is shown cut until it is opened. */
const LONG = 500;

const ACTIONS: Record<PickUse["use"], string> = { column: "Make a column", variable: "Keep as a variable", page: "Show on the page" };

/** A variable name made from the last part of a label. */
const variableName = (label: string) => label.split(",")[0].replace(/[^\p{L}\p{N}]+(\p{L}|\p{N})?/gu, (_, c: string | undefined) => (c ?? "").toUpperCase()).replace(/^./, (c) => c.toLowerCase());

function give(use: PickUse, value: PickedValue): string {
  if (use.use === "variable") {
    const name = variableName(value.suggestedName);
    use.add(value, name);
    return `Kept as ${name}.`;
  }
  use.add(value);
  return use.use === "column" ? `Added the column ${value.suggestedName}.` : `Added ${value.suggestedName} to the page.`;
}

/** A value or bracket as shown: masked first, so a cut never splits a secret. */
function shown(line: Line, open: boolean, mask: Props["mask"]): { text: string; more: string } {
  const text = mask(line.val);
  if (open || text.length <= LONG) return { text, more: "" };
  return { text: text.slice(0, LONG), more: `… ${(text.length - LONG).toLocaleString("en-US")} more characters` };
}

/** The end of a long path. All of it would leave no room for the answer in a small window. */
const pathEnd = (path: string) => (path.length > 120 ? `…${path.slice(-119)}` : path);

/** Room in character cells. Wider scripts and emoji take up to two, and a chunk clips what it has no room for. */
const cells = (text: string) => text.length + (text.match(/[\u1100-\uffff]/g)?.length ?? 0);

/** Scrolls the panes around an element until it shows. scrollIntoView would also move their clipped ancestors. */
function reveal(el: HTMLElement) {
  for (let pane = el.parentElement; pane; pane = pane.parentElement) {
    if (pane.scrollHeight <= pane.clientHeight || !/auto|scroll/.test(getComputedStyle(pane).overflowY)) continue;
    const over = el.getBoundingClientRect().bottom - pane.getBoundingClientRect().bottom;
    if (over > 0) pane.scrollTop += over;
  }
}

interface ChunkProps {
  lines: Line[];
  start: number;
  /** Near the view: each value is its own element. Otherwise the same text in one piece, which is quick to build. */
  rich: boolean;
  /** The line the arrow keys are on, the line picked, or -1 when they are not in this chunk. */
  active: number;
  chosen: number;
  opened: ReadonlySet<number>;
  mask: Props["mask"];
  /** Starts the id of each value. */
  id: string;
}

const NAME = /^( *)(.*?)(: )?$/s;

const Chunk = memo(function Chunk({ lines, start, rich, active, chosen, opened, mask, id }: ChunkProps) {
  const part = lines.slice(start, start + CHUNK);
  let content: ReactNode;
  if (!rich) {
    content = part
      .map((line, i) => {
        const v = shown(line, opened.has(start + i), mask);
        return mask(line.pre) + v.text + v.more + line.post;
      })
      .join("\n");
  } else {
    content = part.map((line, i) => {
      const at = start + i;
      const v = shown(line, opened.has(at), mask);
      const [, indent, name, colon] = NAME.exec(mask(line.pre))!;
      const value = isValue(line);
      const path = value ? pathOf(line) : null;
      return (
        <span key={at}>
          {i > 0 && "\n"}
          {indent}
          {name && <span className="vp-key">{name}</span>}
          {colon}
          <span
            className={`vp-${line.kind}${at === chosen ? " vp-chosen" : ""}${at === active ? " vp-active" : ""}`}
            data-line={at}
            // No tabindex: Chrome does not stretch a drag that starts on a focusable element. The whole answer takes the focus.
            {...(value ? { id: `${id}-${at}`, role: "option", "aria-selected": at === chosen, "aria-label": `${path ? mask(path.replace(/^\$\.?/, "")) || "value" : mask(name)}: ${v.text}${v.more}` } : {})}
          >
            {v.text}
          </span>
          {v.more && (
            <button type="button" className="vp-more" tabIndex={-1} data-more={at}>
              {v.more}
            </button>
          )}
          {line.post}
        </span>
      );
    });
  }
  return (
    <div className="vp-chunk" style={{ height: part.length * LINE_HEIGHT }}>
      {content}
    </div>
  );
});

function Answer({ layout, use, mask, blocked }: Omit<Props, "answer"> & { layout: Extract<Layout, { ok: true }> }) {
  const { lines } = layout;
  const values = useMemo(() => lines.flatMap((line, i) => (isValue(line) ? [i] : [])), [lines]);
  const [near, setNear] = useState<ReadonlySet<number>>(() => new Set([0, 1]));
  const [active, setActive] = useState(() => values[0] ?? -1);
  const [chosen, setChosen] = useState(-1);
  const [opened, setOpened] = useState<ReadonlySet<number>>(() => new Set());
  const width = useMemo(
    () =>
      lines.reduce((max, line, i) => {
        const v = shown(line, opened.has(i), mask);
        return Math.max(max, cells(mask(line.pre)) + cells(v.text) + cells(v.more) + 2);
      }, 0),
    [lines, opened, mask],
  );
  const [added, setAdded] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  /** Where focus goes after the next render. */
  const wanted = useRef<"value" | "action" | null>(null);
  const id = useId();

  const look = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const last = Math.floor((lines.length - 1) / CHUNK);
    const from = Math.max(0, Math.floor(el.scrollTop / LINE_HEIGHT / CHUNK) - 1);
    const to = Math.min(last, Math.floor((el.scrollTop + el.clientHeight) / LINE_HEIGHT / CHUNK) + 1);
    setNear((now) => {
      let next: Set<number> | null = null;
      for (let c = from; c <= to; c++) if (!now.has(c)) (next ??= new Set(now)).add(c);
      return next ?? now;
    });
  }, [lines]);
  useLayoutEffect(() => {
    look();
    const watch = new ResizeObserver(look);
    watch.observe(scroller.current!);
    return () => watch.disconnect();
  }, [look]);

  useLayoutEffect(() => {
    const want = wanted.current;
    wanted.current = null;
    if (want === "action") action.current?.focus();
    const el = scroller.current;
    if (want !== "value" || !el) return;
    el.focus({ preventScroll: true });
    const value = el.querySelector<HTMLElement>(`[data-line="${active}"]`);
    if (!value) return;
    // Only the answer scrolls: scrollIntoView would also move the panes around it.
    const top = active * LINE_HEIGHT;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + 2 * LINE_HEIGHT > el.scrollTop + el.clientHeight) el.scrollTop = top + 2 * LINE_HEIGHT - el.clientHeight;
    const box = el.getBoundingClientRect();
    const own = value.getBoundingClientRect();
    if (own.left < box.left || own.right > box.right) el.scrollLeft += own.left - box.left - 24;
  });

  // In a short window the bar can start out below the fold, and a taller bar can cover the value.
  useLayoutEffect(() => {
    if (chosen < 0) return;
    reveal(bar.current!);
    const el = scroller.current!;
    el.scrollTop = Math.max(el.scrollTop, (chosen + 2) * LINE_HEIGHT - el.clientHeight);
  }, [chosen]);

  const move = (to: number) => {
    const at = values[Math.max(0, Math.min(values.length - 1, to))];
    wanted.current = "value";
    setActive(at);
    setChosen(-1);
    setAdded("");
    setNear((now) => (now.has(Math.floor(at / CHUNK)) ? now : new Set(now).add(Math.floor(at / CHUNK))));
  };

  const choose = (at: number) => {
    setChosen(at);
    setAdded("");
    if (isValue(lines[at])) setActive(at);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target !== e.currentTarget || values.length === 0) return;
    const here = values.indexOf(active);
    const page = Math.max(1, Math.floor(e.currentTarget.clientHeight / LINE_HEIGHT) - 1);
    const to: Record<string, number> = { ArrowDown: here + 1, ArrowRight: here + 1, ArrowUp: here - 1, ArrowLeft: here - 1, Home: 0, End: values.length - 1, PageDown: here + page, PageUp: here - page };
    if (e.key in to) move(to[e.key]);
    else if (e.key === "Enter" || e.key === " ") {
      if (!e.repeat) {
        wanted.current = "action";
        choose(active);
      }
    } else if (e.key === "Escape") {
      e.stopPropagation();
      setChosen(-1);
      // Tab and Shift+Tab then go on from the answer.
      e.currentTarget.blur();
    } else return;
    e.preventDefault();
  };

  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const more = target.closest("[data-more]");
    if (more) {
      setOpened((now) => new Set(now).add(Number(more.getAttribute("data-more"))));
      // The button goes away, and the focus with it.
      e.currentTarget.focus({ preventScroll: true });
      return;
    }
    // Text was selected, so this was not a pick.
    if (window.getSelection()?.isCollapsed === false) return;
    const hit = target.closest("[data-line]");
    if (hit) choose(Number(hit.getAttribute("data-line")));
  };

  const line = chosen < 0 ? null : lines[chosen];
  const pick = line && pickLine(layout, line);
  const no = pick?.ok ? (blocked?.(pick.value.path) ?? null) : (pick?.reason ?? null);
  const long = line && !opened.has(chosen) && mask(line.val).length > LONG;

  const backToValue = () => {
    wanted.current = "value";
  };

  return (
    <div className="value-picker">
      <span id={`${id}-hint`} hidden>
        Arrow keys move between values, Enter picks one and Escape leaves.
      </span>
      <div
        ref={scroller}
        className="vp-scroll"
        role="listbox"
        aria-label="Answer"
        aria-describedby={`${id}-hint`}
        aria-activedescendant={active < 0 ? undefined : `${id}-${active}`}
        tabIndex={0}
        onScroll={look}
        onClick={onClick}
        onKeyDown={onKeyDown}
      >
        <div className="vp-text" style={{ minWidth: `${width}ch` }}>
          {Array.from({ length: Math.ceil(lines.length / CHUNK) }, (_, c) => {
            const inside = (at: number) => (at >= c * CHUNK && at < (c + 1) * CHUNK ? at : -1);
            return <Chunk key={c} lines={lines} start={c * CHUNK} rich={near.has(c)} active={inside(active)} chosen={inside(chosen)} opened={opened} mask={mask} id={id} />;
          })}
        </div>
      </div>
      <div
        ref={bar}
        className="vp-bar"
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          backToValue();
          setChosen(-1);
        }}
      >
        <p className="vp-said small" role="status">
          {pick?.ok && !added && (
            <>
              <code>{pathEnd(mask(pick.value.path.replace(/^\$\.?/, "")))}</code> <span className="muted">{no ? "" : `as ${pick.value.suggestedName}`}</span>
            </>
          )}
          {added && <span className="muted">{added}</span>}
          {!added && no && <span className="muted"> {no}</span>}
          {!line && <span className="muted">Click a value to use it, or Tab to the answer and press Enter.</span>}
        </p>
        {long && (
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setOpened((now) => new Set(now).add(chosen));
              backToValue();
            }}
          >
            Show it all
          </button>
        )}
        {pick?.ok && !no && (
          <button
            ref={action}
            type="button"
            className="secondary"
            onClick={() => {
              setAdded(give(use, pick.value));
              backToValue();
            }}
          >
            {ACTIONS[use.use]}
          </button>
        )}
      </div>
    </div>
  );
}

let layouts = 0;

/**
 * A whole answer as formatted text, where any one value can be picked. Text can be selected across values and copied
 * as shown. It keeps no picks: `use.add` gets each one.
 */
export function ValuePicker({ answer, ...rest }: Props) {
  const { body, bodyBase64, sizeBytes } = answer;
  const made = useMemo(() => ({ layout: layoutJson({ body, bodyBase64, sizeBytes }), id: ++layouts }), [body, bodyBase64, sizeBytes]);
  if (made.layout.ok) return <Answer key={made.id} layout={made.layout} {...rest} />;
  return (
    <div className="value-picker">
      <p className="vp-why small muted">{made.layout.reason}</p>
      {body !== "" && (
        <pre className="vp-scroll vp-plain" tabIndex={0} aria-label="Answer">
          {/* A drag that starts right on a focusable element does not stretch, so the text sits one level in. */}
          <span>{rest.mask(body)}</span>
        </pre>
      )}
    </div>
  );
}
