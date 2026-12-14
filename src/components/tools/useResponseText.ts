import { useEffect, useState } from "react";
import { searchLater, searchPattern } from "../../lib/tools/patternSearch";
import { patternValue, responseTextBody, type ResponseSource, type ValueResult } from "../../lib/tools/responseValue";

/**
 * What a Text block shows. Without a pattern it is known at once. With one, the search runs in a worker, after `debounceMs` of no
 * change, and the value is null until it answers (and again whenever the response or the pattern changes).
 */
export function useResponseText(source: ResponseSource | undefined, pattern: string | undefined, debounceMs = 0): ValueResult | null {
  const body = responseTextBody(source);
  const want = pattern ?? "";
  const text = body.ok && want !== "" ? String(body.value) : null;
  const [found, setFound] = useState<{ text: string; pattern: string; value: ValueResult } | null>(null);
  useEffect(() => {
    if (text === null) return;
    return searchLater(debounceMs, (signal) => searchPattern(want, text, signal), (run) => setFound({ text, pattern: want, value: patternValue(run, want) }));
  }, [text, want, debounceMs]);
  if (text === null) return body;
  return found?.text === text && found.pattern === want ? found.value : null;
}
