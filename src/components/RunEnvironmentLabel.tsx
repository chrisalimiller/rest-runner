import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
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
    <Badge
      variant={changed ? "warning" : "outline"}
      className={cn(
        "run-environment shrink-0 gap-1.5 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium",
        changed && "differs border-warning/40 bg-warning-subtle text-warning",
        !changed && "border-border/80 bg-secondary/40 text-muted-foreground",
      )}
      title={title}
    >
      {run.environmentName && <span className="run-environment-on opacity-75">on</span>}
      {color && color !== "none" && (
        <span className="env-dot size-1.5 shrink-0 rounded-full" style={{ background: ENV_COLOR_VARS[color] }} aria-hidden />
      )}
      <span className="run-environment-name text-foreground">{name}</span>
      {changed && <span className="visually-hidden">, app is on {currentName || "No environment"}</span>}
    </Badge>
  );
}
