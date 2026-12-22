import { useEffect, useRef, useState } from "react";
import { ENV_COLOR_VARS, type Environment } from "../../lib/environments";
import { unlockNeedsConfirm, type ResolvedToolEnvironment } from "../../lib/tools/environment";
import type { ToolEnvironment } from "../../lib/tools/types";
import { LockIcon } from "../shell/Icons";
import { useEscape } from "../useEscape";
import "./environmentBar.css";

export const environmentLabel = (e: Environment | null) => (e ? e.name || "(unnamed)" : "No environment");

/** The colour a lock is drawn in: the environment's own, red when it is gone, else the link blue. */
export function lockColor(on: ResolvedToolEnvironment): string {
  if (!on.usable) return "var(--danger)";
  const color = on.environment?.color;
  return color && color !== "none" ? ENV_COLOR_VARS[color] : "var(--redirect)";
}

interface Props {
  on: ResolvedToolEnvironment;
  /** The app's selected environment: where an unlocked tool runs. */
  app: Environment | null;
  environments: Environment[];
  /** The environment the answers on screen came from, when that is not where the tool runs now. */
  answersFrom: string | null;
  /** How an Action ended that was sent before the page moved to another environment. */
  lateAction?: string | null;
  onChange: (environment: ToolEnvironment) => void;
}

/** Says where the open tool runs: a thin line while it follows the app, a full-width strip while it is locked. */
export function EnvironmentBar({ on, app, environments, answersFrom, lateAction, onChange }: Props) {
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
  // A question about a lock that changed meanwhile (the app switched, or the lock moved) no longer says the right thing.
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
      <button type="button" className={className} aria-haspopup="true" aria-expanded={menu} onClick={() => setMenu((open) => !open)}>
        {label}
      </button>
      {menu && (
        <div className="env-bar-menu" role="group" aria-label="Lock this tool">
          <span className="env-bar-menu-head">Only this tool</span>
          {locked && (
            <button type="button" onClick={unlock}>
              Unlock and follow the app
            </button>
          )}
          {options.map((e) => {
            const current = locked && (e?.id ?? null) === lockedId;
            return (
              <button type="button" key={e?.id ?? ""} aria-current={current ? "true" : undefined} onClick={() => choose({ kind: "locked", environmentId: e?.id ?? null })}>
                <LockIcon size={13} />
                <span>Lock to {environmentLabel(e)}</span>
              </button>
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
          <span>
            Follows the app: <span className="env-follow-name">{appName}</span>
          </span>
          {picker(
            <>
              <LockIcon size={13} /> Lock to an environment
            </>,
            "link-btn",
          )}
        </div>
      ) : (
        <div className={`env-strip ${on.usable ? "" : "gone"}`} style={{ "--lock": lockColor(on) } as React.CSSProperties}>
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
            <button type="button" className="secondary" onClick={unlock}>
              Unlock
            </button>
          </div>
        </div>
      )}
      {asking && (
        <div className="env-ask" role="alert">
          <span>
            Unlock this tool? Its next lookup will use <strong>{appName}</strong>.
          </span>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setAsking(false);
              onChange({ kind: "follow" });
            }}
          >
            Unlock
          </button>
          <button type="button" className="secondary" autoFocus onClick={() => setAsking(false)}>
            Keep locked
          </button>
        </div>
      )}
      {answersFrom !== null && on.usable && (
        <p className="env-stale" role="status">
          These answers are from <strong>{answersFrom}</strong>. The tool now runs on <strong>{name}</strong>. Look up to update them.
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
