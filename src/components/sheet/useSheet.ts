import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { sentCredentials } from "../../lib/redactStorage";
import { currentMasker, maskSecrets, storedSecrets } from "../../lib/secrets";
import { resultsOf, subscribeResults } from "../../lib/sheet/results";
import { columnsOf, rowsUnknown, sheetState, subscribeSheets, type SheetState } from "../../lib/sheet/sheetStore";

export const useSheetState = (requestId: string): SheetState => useSyncExternalStore(subscribeSheets, () => sheetState(requestId));
export const useResults = (requestId: string) => useSyncExternalStore(subscribeResults, () => resultsOf(requestId));

/** How many rows a request has, or null when it is no sheet. It does not change with every edit. */
export function useRowCount(requestId: string): number | null {
  return useSyncExternalStore(subscribeSheets, () => {
    // Nobody knows, so the editor stays, and Send with it.
    if (rowsUnknown()) return null;
    const state = sheetState(requestId);
    return state.at === "none" ? null : state.at === "failed" ? 0 : state.at === "open" ? state.sheet.order.length : state.rows;
  });
}

/** Why it is not known whether requests have rows, or null. */
export const useRowsUnknown = (): string | null => useSyncExternalStore(subscribeSheets, rowsUnknown);

export function useRowColumns(requestId: string): readonly string[] | undefined {
  const columns = useSyncExternalStore(subscribeSheets, () => columnsOf(requestId));
  return useMemo(() => columns?.map((c) => c.name), [columns]);
}

/** Also masks the credentials in `sent`, such as a key that was typed straight into Auth. */
export function maskWith(mask: (text: string) => string, sent: unknown): (text: string) => string {
  const credentials = sentCredentials(sent);
  return credentials.length ? (text) => maskSecrets(mask(text), credentials) : mask;
}

/** The same function until a secret changes. */
export function useMask(): (text: string) => string {
  const secrets = JSON.stringify(storedSecrets());
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => currentMasker(), [secrets]);
}

const ROW_PX = 30;
const readScale = () => Number(getComputedStyle(document.documentElement).getPropertyValue("--ui-scale")) || 1;

/** The height of a row in this display density. The drawn rows and the sums of `layout.ts` both use it. */
export function useRowHeight(): number {
  const [scale, setScale] = useState(readScale);
  useEffect(() => {
    const seen = new MutationObserver(() => setScale(readScale()));
    seen.observe(document.documentElement, { attributes: true, attributeFilter: ["data-density"] });
    return () => seen.disconnect();
  }, []);
  return Math.round(ROW_PX * scale);
}
