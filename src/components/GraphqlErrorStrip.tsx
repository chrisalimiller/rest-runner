import { useMemo } from "react";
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
    <div className={`graphql-errors ${fails ? "fails" : "accepted"} ${found.partialData ? "partial" : ""}`} role="group" aria-label="GraphQL errors">
      <p className="graphql-errors-head">
        <strong>
          {n} GraphQL {n === 1 ? "error" : "errors"}
        </strong>
        <span className="muted">
          {fails ? " · counted as a failure" : " · accepted for this request"}
          {found.partialData ? " · partial data was returned too" : ""}
        </span>
      </p>
      <ul className="graphql-errors-list small">
        {found.errors.map((e, i) => (
          <li key={i}>{mask(describeGraphqlError(e))}</li>
        ))}
      </ul>
    </div>
  );
}
