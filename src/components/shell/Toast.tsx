import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { Button } from "@/components/ui/button";
import { leaveNotices, NOTICES_ID } from "../useFocusTrap";
import { createToastTimer, type ToastTimer } from "./toastTimer";
import { toastBottom } from "../../lib/toastPlacement";
import "./shell.css";
import "./toastMotion.css";
import { CloseIcon } from "./Icons";

export const TOAST_MS = 8000;

export interface ToastOptions {
  message: string;
  /** Shows an Undo button; clicking it runs this and dismisses the toast, unless it answers false: nothing was restored. */
  onUndo?: () => unknown;
  /** Where to resume keyboard navigation after Undo on the current page. */
  undoFocus?: () => HTMLElement | null | undefined;
  /** A second button beside Undo; clicking it runs this and dismisses the toast. */
  action?: { label: string; onAction: () => void };
  /** Runs when the toast goes away without Undo (use it for deletes that must wait, such as saved runs). */
  onExpire?: () => void;
  ms?: number;
}

interface Item extends ToastOptions {
  id: number;
}

interface ToastApi {
  show: (options: ToastOptions) => void;
}

const ToastContext = createContext<ToastApi>({ show: () => {} });

export function useToast(): ToastApi {
  return useContext(ToastContext);
}

const EASE = [0.23, 1, 0.32, 1] as const;

/** The docked rows of actions that can sit at the bottom left: sidebars, panels, the save bar and dialogs. */
const FOOTERS = ".side-foot, .certs-panel-foot, .variables-panel-foot, .unsaved-bar, .flow-panel-foot, .modal-foot, .dlg-foot, .dlg-side-foot, .dialog-actions, .curl-foot, .rs-foot, .update-foot, .production-confirm-actions";

/** Keeps the notices off those footers while any notice is up, as dialogs and panels come and go. */
function useClearOfFooters(region: React.RefObject<HTMLDivElement | null>, showing: boolean) {
  useEffect(() => {
    const el = region.current;
    if (!el || !showing) return;
    let frame = 0;
    const place = () => {
      frame = 0;
      el.style.bottom = "";
      const style = getComputedStyle(el);
      const bottom = toastBottom(
        {
          viewportHeight: window.innerHeight,
          left: el.offsetLeft,
          right: el.offsetLeft + el.offsetWidth,
          height: el.offsetHeight,
          resting: parseFloat(style.bottom) || 0,
          ceiling: document.querySelector(".topbar")?.getBoundingClientRect().bottom ?? 0,
        },
        Array.from(document.querySelectorAll(FOOTERS), (f) => f.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0),
      );
      el.style.bottom = `${bottom}px`;
    };
    const later = () => {
      frame ||= requestAnimationFrame(place);
    };
    later();
    // Not attributes: placing writes a style, which would call this again for ever.
    const changes = new MutationObserver(later);
    changes.observe(document.body, { childList: true, subtree: true });
    const sizes = new ResizeObserver(later);
    sizes.observe(el);
    sizes.observe(document.body);
    // A dialog or panel is still moving in when it first appears.
    const settled = ["animationend", "transitionend"] as const;
    for (const type of settled) document.addEventListener(type, later);
    window.addEventListener("resize", later);
    return () => {
      cancelAnimationFrame(frame);
      changes.disconnect();
      sizes.disconnect();
      for (const type of settled) document.removeEventListener(type, later);
      window.removeEventListener("resize", later);
    };
  }, [region, showing]);
}

function ToastView({
  item,
  paused,
  onDone,
}: {
  item: Item;
  paused: boolean;
  onDone: (id: number, undone: boolean) => void;
}) {
  const reduce = useReducedMotion();
  const present = useIsPresent();
  const timer = useRef<ToastTimer | null>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    const t = createToastTimer(item.ms ?? TOAST_MS, () => onDone(item.id, false));
    timer.current = t;
    if (!pausedRef.current) t.start();
    return () => {
      t.stop();
      timer.current = null;
    };
  }, [item, onDone]);

  useEffect(() => {
    if (paused) timer.current?.pause();
    else timer.current?.start();
  }, [paused]);

  return (
    <motion.div
      layout="position"
      className="toast border border-border/90 bg-popover text-popover-foreground shadow-[0_12px_28px_-6px_rgba(1,4,9,0.65),0_4px_10px_-2px_rgba(1,4,9,0.4)]"
      role="status"
      // Its buttons are done with while it animates away.
      inert={!present}
      initial={{ opacity: 0, y: reduce ? 0 : 12, scale: reduce ? 1 : 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{
        opacity: 0,
        y: reduce ? 0 : 8,
        scale: reduce ? 1 : 0.97,
        pointerEvents: "none",
        transition: { duration: reduce ? 0.1 : 0.15, ease: EASE },
      }}
      transition={{
        duration: reduce ? 0.12 : 0.22,
        ease: EASE,
        layout: { duration: reduce ? 0 : 0.2, ease: EASE },
      }}
      drag={reduce ? false : "x"}
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={{ left: 0.08, right: 0.6 }}
      dragSnapToOrigin
      onDragEnd={(_, info) => {
        if (info.offset.x > 80 || info.velocity.x > 110) onDone(item.id, false);
      }}
    >
      <span className="toast-text text-foreground">{item.message}</span>
      {item.action && (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="toast-undo"
          onClick={() => {
            item.action?.onAction();
            onDone(item.id, false);
          }}
        >
          {item.action.label}
        </Button>
      )}
      {item.onUndo && (
        <Button type="button" variant="ghost" size="xs" className="toast-undo" onClick={() => onDone(item.id, true)}>
          Undo
        </Button>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        className="icon-btn toast-close"
        onClick={() => onDone(item.id, false)}
        aria-label="Dismiss"
        title="Dismiss"
      >
        <CloseIcon size={13} />
      </Button>
    </motion.div>
  );
}

/** How many notices show at once. A new one past this pushes the oldest out. */
const MAX_SHOWN = 4;

/** Messages with an optional Undo, shown bottom left for eight seconds. */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  /** What `items` holds, readable between renders, so a new notice can tell which one it pushes out. */
  const shown = useRef<Item[]>([]);
  const setShown = useCallback((list: Item[]) => {
    shown.current = list;
    setItems(list);
  }, []);
  const next = useRef(1);
  const live = useRef(new Map<number, Item>());
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(() => typeof document !== "undefined" && document.visibilityState === "hidden");
  const paused = hovered || focused || hidden;
  const region = useRef<HTMLDivElement>(null);
  useClearOfFooters(region, items.length > 0);
  const cameFrom = useRef<HTMLElement | null>(null);

  // A Radix dialog pulls focus back from anything outside it, and closes when focus lands there. The notices
  // belong to the dialog on top, so their focus events stop short of the document, where Radix listens.
  useEffect(() => {
    const keep = (e: FocusEvent) => {
      const el = region.current;
      if (el && (el.contains(e.target as Node) || el.contains(e.relatedTarget as Node | null))) e.stopPropagation();
    };
    document.body.addEventListener("focusin", keep);
    document.body.addEventListener("focusout", keep);
    return () => {
      document.body.removeEventListener("focusin", keep);
      document.body.removeEventListener("focusout", keep);
    };
  }, []);

  useEffect(() => {
    const onVis = () => setHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  const done = useCallback((id: number, undone: boolean) => {
    const item = live.current.get(id);
    if (!item) return;
    live.current.delete(id);
    if (undone && item.onUndo?.() === false) {
      live.current.set(id, item);
      return;
    }
    // The button that had focus is about to go.
    if (region.current?.contains(document.activeElement)) {
      leaveNotices((undone ? item.undoFocus?.() : null) ?? cameFrom.current);
    }
    setShown(shown.current.filter((i) => i.id !== id));
    if (!undone) item.onExpire?.();
  }, [setShown]);

  // Anything still waiting when the app closes counts as expired.
  useEffect(() => {
    const flush = () => {
      for (const item of live.current.values()) item.onExpire?.();
      live.current.clear();
    };
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      show: (options) => {
        const item = { ...options, id: next.current++ };
        live.current.set(item.id, item);
        const kept = shown.current.slice(1 - MAX_SHOWN);
        const pushedOut = shown.current.slice(0, shown.current.length - kept.length);
        setShown([...kept, item]);
        // A notice pushed out of the stack has no Undo left to click and no timer left to end it, so it ends now: what waited for it (a delete) goes ahead.
        for (const out of pushedOut) {
          live.current.delete(out.id);
          out.onExpire?.();
        }
      },
    }),
    [setShown],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        ref={region}
        id={NOTICES_ID}
        className="toast-region"
        aria-live="polite"
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onFocus={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) cameFrom.current = e.relatedTarget as HTMLElement | null;
          setFocused(true);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          // Taken here, or it would close the dialog underneath and lose what is in it.
          e.preventDefault();
          leaveNotices(cameFrom.current);
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
        }}
      >
        <AnimatePresence mode="popLayout" initial={false}>
          {items.map((i) => (
            <ToastView key={i.id} item={i} paused={paused} onDone={done} />
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}
