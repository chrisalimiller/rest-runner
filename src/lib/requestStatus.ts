import { useSyncExternalStore } from "react";

/**
 * What the status bar and the Certificates panel say about the request on screen: unfilled variables and the
 * certificate in use. Module state with subscribers, like certificatesDialog.ts.
 */
export interface RequestStatus {
  /** Placeholders in the active request that no variable fills. */
  unfilled: number;
  /** Name of the client certificate the active request is sent with, if any. */
  certInUse: string | null;
  /** The active request's final URL, for the Certificates panel. */
  url: string;
  /** The active request leaves the client certificate out. */
  skipped: boolean;
  /** Sets that for the active request. Null when no request view is ready. */
  onSkip: ((skip: boolean) => void) | null;
}

let state: RequestStatus | null = null;
const listeners = new Set<() => void>();

export function setRequestStatus(next: RequestStatus | null): void {
  const cur = state;
  if (cur && next && cur.unfilled === next.unfilled && cur.certInUse === next.certInUse && cur.url === next.url && cur.skipped === next.skipped && cur.onSkip === next.onSkip) return;
  state = next;
  listeners.forEach((l) => l());
}
export const getRequestStatus = (): RequestStatus | null => state;

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const useRequestStatus = (): RequestStatus | null => useSyncExternalStore(subscribe, getRequestStatus);

/** A stored certificate counts as expiring this many days ahead. */
export const CERT_WARNING_DAYS = 30;

/** Whether any certificate (Unix seconds `notAfter`) is expired or runs out within 30 days. Exactly 30 days is not yet. */
export function certExpiresSoon(notAfter: readonly number[], now: number): boolean {
  return notAfter.some((n) => n * 1000 - now < CERT_WARNING_DAYS * 86_400_000);
}

/** The dot on Certificates: amber when one runs out, green when the request on screen uses one. */
export function certDot(notAfter: readonly number[], inUse: boolean, now: number): "warn" | "ok" | null {
  return certExpiresSoon(notAfter, now) ? "warn" : inUse ? "ok" : null;
}
