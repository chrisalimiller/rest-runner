import { createContext, useContext } from "react";

/** True while the page wrapping this subtree (Library or Runs) is on screen. */
export const PageActiveContext = createContext(true);

export const usePageActive = () => useContext(PageActiveContext);
