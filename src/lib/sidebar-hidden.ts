import { useSyncExternalStore } from "react";

/** This browser's choice to hide the desktop sidebar. A device layout, so sign-out keeps it. */
export const SIDEBAR_HIDDEN_KEY = "alopex.sidebarHidden";

// Used only while the browser blocks storage (private mode): the choice lasts until reload.
let unsaved = false;
const listeners = new Set<() => void>();

/** Whether the desktop sidebar is hidden in this browser. */
export function isSidebarHidden(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_HIDDEN_KEY) === "1";
  } catch {
    return unsaved;
  }
}

/** Hides or shows the desktop sidebar and remembers it in this browser. */
export function setSidebarHidden(hidden: boolean): void {
  unsaved = hidden;
  try {
    if (hidden) localStorage.setItem(SIDEBAR_HIDDEN_KEY, "1");
    else localStorage.removeItem(SIDEBAR_HIDDEN_KEY);
  } catch {
    // Storage blocked: `unsaved` holds it.
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab changed it (null: that tab cleared all storage).
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === SIDEBAR_HIDDEN_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Whether the desktop sidebar is hidden, re-rendering when this or another tab changes it. */
export function useSidebarHidden(): boolean {
  return useSyncExternalStore(subscribe, isSidebarHidden, () => false);
}
