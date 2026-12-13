import { useCallback, useEffect, useRef, useState } from "react";
import { load, save } from "../../lib/storage";

const ANIMATE_MS = 310;

/**
 * A true/false choice remembered in local storage, for example whether a list is folded away.
 * Pointer toggles briefly flag `animating` so CSS only eases pointer-initiated sidebar transitions,
 * while keyboard shortcuts (`toggle(true)`) stay instant.
 */
export function useCollapsed(key: string): [boolean, (instant?: boolean) => void, boolean] {
  const [collapsed, setCollapsed] = useState<boolean>(() => load<boolean>(key, false) === true);
  const [animating, setAnimating] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const toggle = useCallback(
    (instant = false) => {
      if (timer.current !== null) clearTimeout(timer.current);
      if (instant) {
        timer.current = null;
        setAnimating(false);
      } else {
        setAnimating(true);
        timer.current = setTimeout(() => {
          timer.current = null;
          setAnimating(false);
        }, ANIMATE_MS);
      }
      setCollapsed((c) => {
        save(key, !c);
        return !c;
      });
    },
    [key],
  );
  return [collapsed, toggle, animating];
}
