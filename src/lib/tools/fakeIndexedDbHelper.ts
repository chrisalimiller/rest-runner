/** Puts fake-indexeddb in place of the browser's IndexedDB, so a test can run the real stores. */
export async function installFakeIndexedDb(): Promise<boolean> {
  // @ts-expect-error The package ships types for this entry, but its "exports" field hides them.
  await import("fake-indexeddb/auto");
  return true;
}
