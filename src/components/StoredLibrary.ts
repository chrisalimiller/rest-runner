import { useEffect, useRef } from "react";
import { libraryStore, useLibrary, type LibraryList } from "../lib/library/libraryStore";
import { useToast } from "./shell/Toast";

/** Writes a list as a start read or repaired it, and says when storage refuses a change. */
function useStored(list: Exclude<LibraryList, "collections">): void {
  const items = useLibrary(list);
  const toast = useToast();
  const refused = useRef(false);
  useEffect(() => {
    const said = refused.current;
    refused.current = !libraryStore.store(list);
    // Once, and not again for every key typed while storage stays full.
    if (!refused.current || said) return;
    toast.show({ message: `Could not save ${list}: local storage is full.${list === "suites" ? " Try removing large CSV files from suites." : ""}` });
  }, [items, list, toast]);
}

/**
 * Mounted for as long as the app is open: an item is stored whether or not its tab is. The collections report theirs with a Retry.
 * It shows nothing, and is a component of its own so an edit does not render the window around it.
 */
export function StoredLibrary(): null {
  useStored("projects");
  useStored("suites");
  useStored("flows");
  useStored("tools");
  return null;
}
