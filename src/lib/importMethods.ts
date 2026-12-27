import { isHttpMethod } from "./types";

const UNSUPPORTED = "The file contains an unsupported HTTP method. Import was cancelled.";

/** Reject malformed request methods before import can drop or normalize them. */
export function validateImportedMethods(value: unknown): void {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) { value.forEach(validateImportedMethods); return; }
  const object = value as Record<string, unknown>;
  if (typeof object.url === "string" && "method" in object && !isHttpMethod(object.method)) {
    throw new Error(UNSUPPORTED);
  }
  const overrides = object.kind === "linked" ? (object.overrides as { method?: unknown } | null | undefined) : null;
  if (overrides && typeof overrides === "object" && overrides.method !== undefined && !isHttpMethod(overrides.method)) throw new Error(UNSUPPORTED);
  Object.values(object).forEach(validateImportedMethods);
}
