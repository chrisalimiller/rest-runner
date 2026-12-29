/** Puts fake-indexeddb in place of the browser's IndexedDB, so a test can run the real stores. */
export async function installFakeIndexedDb(): Promise<boolean> {
  // @ts-expect-error The package ships types for this entry, but its "exports" field hides them.
  await import("fake-indexeddb/auto");
  if (typeof globalThis.localStorage === "undefined") {
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: {
      get length() { return values.size; },
      key: (index: number) => [...values.keys()][index] ?? null,
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
      clear: () => values.clear(),
    } satisfies Storage });
  }
  return true;
}
