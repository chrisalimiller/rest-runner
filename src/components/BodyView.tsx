import { prettyBody } from "../lib/format";
import { CodeEditor } from "./CodeEditor";
import { RainbowText } from "./RainbowText";

interface Props {
  body: string;
  /** Pretty-print and highlight when the body is JSON. */
  pretty?: boolean;
  lineNumbers?: boolean;
  /** In the raw view (pretty off): indent JSON, still as plain text. */
  beautify?: boolean;
}

/** Shows a request or response body: highlighted JSON when it is JSON, plain monospace text otherwise. */
export function BodyView({ body, pretty = true, lineNumbers = false, beautify = false }: Props) {
  if (body === "") {
    return (
      <pre className="code-view">
        <span className="muted">(empty body)</span>
      </pre>
    );
  }
  const p = prettyBody(body);
  if (pretty && p.isJson) {
    return (
      <div className="code-view-frame overflow-hidden rounded-md border border-border bg-card">
        <CodeEditor value={p.text} json readOnly lineNumbers={lineNumbers} ariaLabel="Body" />
      </div>
    );
  }
  return (
    <pre className="code-view rounded-md border border-border bg-card p-3">
      <RainbowText text={beautify && p.isJson ? p.text : body} />
    </pre>
  );
}
