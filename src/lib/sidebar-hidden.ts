import { useEffect, useRef, useSyncExternalStore } from "react";
import { MOBILE_QUERY } from "@/lib/use-is-mobile";

/** This browser's choice to hide the desktop sidebar. A device layout, so sign-out keeps it. */
export const SIDEBAR_HIDDEN_KEY = "alopex.sidebarHidden";

// Used while the browser can't save it (private mode, full storage): the choice lasts until reload.
let unsaved = false;
let unsavable = false;
const listeners = new Set<() => void>();

/** Whether the desktop sidebar is hidden in this browser. */
export function isSidebarHidden(): boolean {
  if (unsavable) return unsaved;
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
    unsavable = false;
  } catch {
    // Storage blocked or full (reads may still work): `unsaved` holds it.
    unsavable = true;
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

// The letter B; on a non-Latin layout (Russian, Greek…) the key where B sits.
const isB = (e: KeyboardEvent) =>
  e.key.toLowerCase() === "b" || (e.code === "KeyB" && !/^[a-z]$/i.test(e.key));

/** Cmd+B (Mac) or Ctrl+B, as in most editors, once per press. Not while typing: text fields keep it (bold). */
export function isSidebarShortcut(e: KeyboardEvent): boolean {
  if (e.repeat || !isB(e) || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) {
    return false;
  }
  // Below md there is no sidebar: leave Ctrl+B alone and the desktop choice as it is.
  if (window.matchMedia(MOBILE_QUERY).matches) return false;
  const t = e.target as HTMLElement | null;
  return !(t?.isContentEditable || (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)));
}

/** Calls `onToggle` on the sidebar shortcut, instead of the browser's own Ctrl+B. */
export function useSidebarShortcut(onToggle: () => void): void {
  const latest = useRef(onToggle);
  latest.current = onToggle;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isSidebarShortcut(e)) return;
      e.preventDefault();
      latest.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
