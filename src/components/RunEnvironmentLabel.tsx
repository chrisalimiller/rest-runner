import { ENV_COLOR_VARS, type Environment } from "../lib/environments";
import type { RunEnvironment } from "../lib/runEnvironment";
import "./runEnvironmentLabel.css";

interface Props {
  run: RunEnvironment | undefined;
  current: Environment | null | undefined;
}

export function RunEnvironmentLabel({ run, current }: Props) {
  if (run?.environmentName === undefined) return null;
  const name = run.environmentName || "No environment";
  const currentName = current ? current.name || "(unnamed)" : "";
  const changed = run.environmentName !== currentName
    || (run.environmentDetails !== undefined && run.environmentDetails.id !== (current?.id ?? null));
  const color = run.environmentDetails?.color;
  const title = changed ? `Run environment: ${name} · App on ${currentName || "No environment"}` : name;
  return (
    <span className={`run-environment${changed ? " differs" : ""}`} title={title}>
      {color && color !== "none" && (
        <span className="env-dot" style={{ background: ENV_COLOR_VARS[color] }} aria-hidden />
      )}
      <span className="run-environment-name">{name}</span>
    </span>
  );
}
