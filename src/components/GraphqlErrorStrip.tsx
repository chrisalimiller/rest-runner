import { useMemo } from "react";
import { AlertTriangle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { cn } from "@/lib/utils";
import { describeGraphqlError, findGraphqlErrors } from "../lib/graphqlErrors";
import { currentMasker } from "../lib/secrets";
import type { PreparedRequest } from "../lib/types";

interface Props {
  request: Pick<PreparedRequest, "graphql">;
  body: string;
}

/**
 * Above a GraphQL response body: the `errors` the server sent (message, path, code), and whether they count as a
 * failure. Draws nothing for other requests or a response without errors.
 */
export function GraphqlErrorStrip({ request, body }: Props) {
  const found = useMemo(() => (request.graphql ? findGraphqlErrors(body) : null), [request.graphql, body]);
  if (!found || !request.graphql) return null;
  const mask = currentMasker();
  const fails = request.graphql.errorsFail;
  const n = found.errors.length;
  return (
    <Alert
      variant={fails ? "destructive" : "warning"}
      className={cn(
        "graphql-errors mb-2",
        fails ? "fails" : "accepted",
        found.partialData && "partial",
      )}
      role="group"
      aria-label="GraphQL errors"
    >
      <AlertTriangle className="size-4" />
      <AlertTitle className="graphql-errors-head flex flex-wrap items-baseline gap-1 text-xs">
        <strong>
          {n} GraphQL {n === 1 ? "error" : "errors"}
        </strong>
        <span className="font-normal text-muted-foreground">
          {fails ? " · counted as a failure" : " · accepted for this request"}
          {found.partialData ? " · partial data was returned too" : ""}
        </span>
      </AlertTitle>
      <AlertDescription>
        <ul className="graphql-errors-list list-disc pl-4 text-xs">
          {found.errors.map((e, i) => (
            <li key={i}>{mask(describeGraphqlError(e))}</li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}
