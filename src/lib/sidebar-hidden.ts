import { useCallback, useState } from "react";

/** This browser's choice to hide the desktop sidebar. A device layout, so sign-out keeps it. */
export const SIDEBAR_HIDDEN_KEY = "alopex.sidebarHidden";

function savedHidden(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_HIDDEN_KEY) === "1";
  } catch {
    return false; // Storage blocked (private mode): start shown.
  }
}

/** Whether the desktop sidebar is hidden, and a toggle that remembers the choice in this browser. */
export function useSidebarHidden(): [boolean, () => void] {
  const [hidden, setHidden] = useState(savedHidden);
  const toggle = useCallback(() => {
    setHidden((was) => {
      const next = !was;
      try {
        if (next) localStorage.setItem(SIDEBAR_HIDDEN_KEY, "1");
        else localStorage.removeItem(SIDEBAR_HIDDEN_KEY);
      } catch {
        // Storage blocked: the choice lasts until reload.
      }
      return next;
    });
  }, []);
  return [hidden, toggle];
}
