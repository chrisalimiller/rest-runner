import { ENV_COLOR_VARS, type Environment } from "../lib/environments";
import { environmentDisplayName, type RunEnvironment } from "../lib/runEnvironment";
import "./runEnvironmentLabel.css";

interface Props {
  run: RunEnvironment | undefined;
  current: Environment | null | undefined;
}

export function RunEnvironmentLabel({ run, current }: Props) {
  if (run?.environmentName === undefined) return null;
  const name = run.environmentName || "No environment";
  const currentName = current ? environmentDisplayName(current) : "";
  const changed = run.environmentName !== currentName
    || (run.environmentDetails !== undefined && run.environmentDetails.id !== (current?.id ?? null));
  const color = run.environmentDetails?.color;
  const title = changed ? `This run's environment: ${name}. The app's: ${currentName || "No environment"}.` : `This run's environment: ${name}`;
  return (
    <span className={`run-environment${changed ? " differs" : ""}`} title={title}>
      {run.environmentName && <span className="run-environment-on">on</span>}
      {color && color !== "none" && (
        <span className="env-dot" style={{ background: ENV_COLOR_VARS[color] }} aria-hidden />
      )}
      <span className="run-environment-name">{name}</span>
      {changed && <span className="visually-hidden">, app is on {currentName || "No environment"}</span>}
    </span>
  );
}
