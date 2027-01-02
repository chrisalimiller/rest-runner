import { environmentDisplayName } from "../../lib/runEnvironment";
import { useEffect, useRef, useState } from "react";
import { ENV_COLOR_VARS, type Environment } from "../../lib/environments";
import { unlockNeedsConfirm, type ResolvedToolEnvironment } from "../../lib/tools/environment";
import type { ToolEnvironment } from "../../lib/tools/types";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { LockIcon } from "../shell/Icons";
import { useEscape } from "../useEscape";
import "./environmentBar.css";

export const environmentLabel = (e: Environment | null) => (e ? environmentDisplayName(e) : "No environment");

export function lockColor(on: ResolvedToolEnvironment): string {
  if (!on.usable) return "var(--danger)";
  const color = on.environment?.color;
  return color && color !== "none" ? ENV_COLOR_VARS[color] : "var(--redirect)";
}

interface Props {
  on: ResolvedToolEnvironment;
  app: Environment | null;
  environments: Environment[];
  answersFrom: string | null;
  lateAction?: string | null;
  actionOnly?: boolean;
  runningOn?: string | null;
  onChange: (environment: ToolEnvironment) => void;
}

export function EnvironmentBar({ on, app, environments, answersFrom, lateAction, actionOnly, runningOn, onChange }: Props) {
  const [menu, setMenu] = useState(false);
  const [asking, setAsking] = useState(false);
  const menuBox = useRef<HTMLDivElement>(null);
  const locked = on.locked;
  const lockedId = on.usable ? (on.environment?.id ?? null) : on.environmentId;

  useEffect(() => {
    if (!menu) return;
    const away = (e: MouseEvent) => {
      if (!menuBox.current?.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [menu]);
  useEscape(() => setMenu(false), menu);
  // Discard pending confirmation if the app selection or lock changed.
  useEffect(() => setAsking(false), [locked, lockedId, app?.id]);

  const choose = (environment: ToolEnvironment) => {
    setMenu(false);
    onChange(environment);
  };
  const unlock = () => {
    setMenu(false);
    if (unlockNeedsConfirm(on, app)) setAsking(true);
    else onChange({ kind: "follow" });
  };
  const options: (Environment | null)[] = [...environments, null];

  const picker = (label: React.ReactNode, className: string) => (
    <div className="env-bar-pick" ref={menuBox}>
      <Button
        type="button"
        variant={className === "link-btn" ? "link" : "secondary"}
        size="xs"
        className={className}
        aria-haspopup="true"
        aria-expanded={menu}
        onClick={() => setMenu((open) => !open)}
      >
        {label}
      </Button>
      {menu && (
        <div
          className="env-bar-menu rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-xl shadow-black/40"
          role="group"
          aria-label="Lock this tool"
        >
          <span className="env-bar-menu-head px-2 py-1 text-[11px] font-medium text-muted-foreground">Only this tool</span>
          {locked && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="h-auto w-full justify-start rounded-sm px-2 py-1.5 text-left text-xs font-normal transition-colors hover:bg-accent hover:text-accent-foreground"
              onClick={unlock}
            >
              Unlock and follow the app
            </Button>
          )}
          {options.map((e) => {
            const current = locked && (e?.id ?? null) === lockedId;
            return (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                key={e?.id ?? ""}
                className={cn(
                  "h-auto w-full justify-start gap-1.5 rounded-sm px-2 py-1.5 text-left text-xs font-normal transition-colors hover:bg-accent hover:text-accent-foreground",
                  current && "bg-primary/10 text-primary",
                )}
                aria-current={current ? "true" : undefined}
                onClick={() => choose({ kind: "locked", environmentId: e?.id ?? null })}
              >
                <LockIcon size={13} />
                <span>Lock to {environmentLabel(e)}</span>
              </Button>
            );
          })}
        </div>
      )}
    </div>
  );

  const name = on.usable ? environmentLabel(on.environment) : "";
  const appName = environmentLabel(app);
  return (
    <div className="env-bar">
      {!locked ? (
        <div className="env-follow">
          <span className="text-muted-foreground">
            Follows the app: <span className="env-follow-name text-foreground">{appName}</span>
          </span>
          {picker(
            <>
              <LockIcon size={13} /> Lock to an environment
            </>,
            "link-btn",
          )}
        </div>
      ) : (
        <div className={cn("env-strip rounded-md border border-border", !on.usable && "gone")} style={{ "--lock": lockColor(on) } as React.CSSProperties}>
          <span className="env-strip-icon">
            <LockIcon size={18} />
          </span>
          <div className="env-strip-text" role="status">
            <strong>{on.usable ? `Locked to ${name}` : "Locked to an environment that was deleted"}</strong>
            <span>
              {!on.usable
                ? "Look up is off until you pick another environment or unlock."
                : (on.environment?.id ?? null) === (app?.id ?? null)
                  ? "It stays here when you switch the app."
                  : `The app is on ${appName}. This tool still uses ${name}.`}
            </span>
          </div>
          <div className="env-strip-actions">
            {picker("Change", "secondary")}
            <Button type="button" variant="secondary" size="xs" className="secondary" onClick={unlock}>
              Unlock
            </Button>
          </div>
        </div>
      )}
      {asking && (
        <Alert variant="warning" className="env-ask flex items-center gap-2 py-2">
          <span className="flex-1 text-xs">
            Unlock this tool? Its next lookup will use <strong>{appName}</strong>.
          </span>
          <Button
            type="button"
            variant="secondary"
            size="xs"
            className="secondary"
            onClick={() => {
              setAsking(false);
              onChange({ kind: "follow" });
            }}
          >
            Unlock
          </Button>
          <Button type="button" variant="outline" size="xs" className="secondary" autoFocus onClick={() => setAsking(false)}>
            Keep locked
          </Button>
        </Alert>
      )}
      {runningOn && (
        <p className="env-stale text-muted-foreground" role="status">
          Looking up on <strong className="text-foreground">{runningOn}</strong>…
        </p>
      )}
      {answersFrom !== null && !runningOn && (
        <p className="env-stale text-muted-foreground" role="status">
          These answers are from <strong>{answersFrom}</strong>.
          {on.usable && (
            <>
              {" "}The tool now runs on <strong>{name}</strong>.{!actionOnly && " Look up to update them."}
            </>
          )}
        </p>
      )}
      {lateAction && (
        <p className="env-stale" role="alert">
          {lateAction}
        </p>
      )}
    </div>
  );
}
