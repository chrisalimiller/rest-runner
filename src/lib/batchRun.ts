import type { BatchEnd, BatchItemResult } from "./batch";

/**
 * Runs a batch so that it always ends. If something unexpected throws, the other requests are cancelled, results
 * reported from then on are dropped, and the error is returned so the run can be closed with what it already has.
 */
export async function settleBatch(
  run: (signal: AbortSignal, onResult: (result: BatchItemResult) => void) => Promise<BatchEnd>,
  controller: Pick<AbortController, "signal" | "abort">,
  onResult: (result: BatchItemResult) => void,
): Promise<{ end: BatchEnd; error?: string }> {
  let over = false;
  try {
    return {
      end: await run(controller.signal, (result) => {
        if (!over) onResult(result);
      }),
    };
  } catch (e) {
    over = true;
    controller.abort();
    return { end: "cancelled", error: e instanceof Error ? e.message : String(e) };
  }
}
