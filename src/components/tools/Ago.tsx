import { useEffect, useState } from "react";
import { agoLabel, agoTickMs } from "../../lib/tools/refresh";
import { formatDateTime } from "../../lib/format";
import { cn } from "@/lib/utils";

/** "40 s ago" after `prefix`, counting on its own so what is around it does not render again every second. */
export function Ago({ at, prefix, title, className }: { at: number; prefix: string; title?: string; className?: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setTimeout(() => setNow(Date.now()), agoTickMs(Date.now() - at));
    return () => window.clearTimeout(id);
  }, [at, now]);
  return (
    <span className={cn("text-muted-foreground tabular-nums", className)} title={title ?? formatDateTime(at)}>
      {prefix}
      {agoLabel(now - at)}
    </span>
  );
}
