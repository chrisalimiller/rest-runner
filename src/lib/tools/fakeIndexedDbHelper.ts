/** Puts fake-indexeddb in place of the browser's IndexedDB, so a test can run the real stores. */
export async function installFakeIndexedDb(): Promise<boolean> {
  await import("fake-indexeddb/auto");
  return true;
}
