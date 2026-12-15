import { isPlainObject, isStringArray, isStringRecord, load, save } from "../storage";

/**
 * Per-viewer, per-tool Use-mode layout state stored in localStorage: which sections are collapsed
 * and which tab is active. Separate from the tool definition so viewers never mutate saved tools
 * and switching tabs / collapsing sections never triggers lookups.
 */

export const TOOLS_COLLAPSED_KEY = "rest-runner.tools-collapsed-sections";
export const TOOLS_ACTIVE_TAB_KEY = "rest-runner.tools-active-tab";

const isStringArrayRecord = (x: unknown): x is Record<string, string[]> =>
  isPlainObject(x) && Object.values(x).every(isStringArray);

export function loadCollapsedSections(toolId: string): string[] {
  if (!toolId) return [];
  const all = load<Record<string, string[]>>(TOOLS_COLLAPSED_KEY, {}, isStringArrayRecord);
  return all[toolId] ?? [];
}

export function saveCollapsedSections(toolId: string, sectionIds: readonly string[]): void {
  if (!toolId) return;
  const all = { ...load<Record<string, string[]>>(TOOLS_COLLAPSED_KEY, {}, isStringArrayRecord) };
  if (sectionIds.length === 0) delete all[toolId];
  else all[toolId] = [...new Set(sectionIds)];
  save(TOOLS_COLLAPSED_KEY, all);
}

/** Pure toggle for a tool's collapsed-section id list. */
export function toggleCollapsedSection(current: readonly string[], sectionId: string): string[] {
  return current.includes(sectionId) ? current.filter((id) => id !== sectionId) : [...current, sectionId];
}

export function loadActiveTab(toolId: string): string | null {
  if (!toolId) return null;
  const all = load<Record<string, string>>(TOOLS_ACTIVE_TAB_KEY, {}, isStringRecord);
  return all[toolId] ?? null;
}

export function saveActiveTab(toolId: string, sectionId: string): void {
  if (!toolId || !sectionId) return;
  const all = { ...load<Record<string, string>>(TOOLS_ACTIVE_TAB_KEY, {}, isStringRecord) };
  all[toolId] = sectionId;
  save(TOOLS_ACTIVE_TAB_KEY, all);
}

/** Picks the active tab id from the visible tabs, falling back to the first tab when saved is missing or hidden. */
export function resolveActiveTab(visibleSectionIds: readonly string[], saved: string | null): string | null {
  if (visibleSectionIds.length === 0) return null;
  return saved && visibleSectionIds.includes(saved) ? saved : visibleSectionIds[0];
}

/** Removes remembered collapse/tab state for a deleted tool. */
export function clearToolLayoutState(toolId: string): void {
  if (!toolId) return;
  const collapsed = { ...load<Record<string, string[]>>(TOOLS_COLLAPSED_KEY, {}, isStringArrayRecord) };
  if (toolId in collapsed) {
    delete collapsed[toolId];
    save(TOOLS_COLLAPSED_KEY, collapsed);
  }
  const tabs = { ...load<Record<string, string>>(TOOLS_ACTIVE_TAB_KEY, {}, isStringRecord) };
  if (toolId in tabs) {
    delete tabs[toolId];
    save(TOOLS_ACTIVE_TAB_KEY, tabs);
  }
}

/**
 * Keyboard navigation for an ARIA horizontal tablist (roving tabindex):
 * ArrowRight/ArrowLeft wrap around, Home/End jump to first/last. Returns null for unrelated keys.
 */
export function nextTabIndex(key: string, current: number, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case "ArrowRight":
      return (current + 1) % count;
    case "ArrowLeft":
      return (current - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}
