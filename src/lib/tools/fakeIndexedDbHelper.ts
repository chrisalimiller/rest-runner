/**
 * Puts fake-indexeddb in place of the browser's IndexedDB, so a test can run the real metricsStore. The package is not a project
 * dependency (`npm i --no-save fake-indexeddb@6.2.9` adds it for a run); without it this answers false and the test file skips its suites.
 * The name is a variable so neither the type check nor the bundler looks for the package.
 */
export async function installFakeIndexedDb(): Promise<boolean> {
  const name = "fake-indexeddb/auto";
  return import(/* @vite-ignore */ name).then(
    () => true,
    () => false,
  );
}
