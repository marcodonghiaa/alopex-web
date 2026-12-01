import { hiddenPages, setPageHidden } from "@/lib/hidden-pages";
import { SIDEBAR_HIDDEN_KEY } from "@/lib/sidebar-hidden";

// What this browser keeps for the signed-in user: the last page and its search, import batch ids
// (import:last:<userId>:…), hidden pages and other per-user choices. The language and the hidden
// sidebar stay: they're the device's. The demo flag (mwv-demo) and the Supabase session are handled elsewhere.
const DEVICE_KEYS = new Set(["alopex.locale", SIDEBAR_HIDDEN_KEY]);
const isUserKey = (key: string) =>
  (key.startsWith("alopex.") && !DEVICE_KEYS.has(key)) ||
  key.startsWith("import:last:") ||
  key.startsWith("mf.");

/** Sign-out (WEB-8): so the next person on a shared browser can't read the last user's traces. */
export function forgetBrowserData(): void {
  // Through its own API, so the menus forget the cached list too, not only the stored one.
  for (const page of hiddenPages()) setPageHidden(page, false);
  for (const store of ["localStorage", "sessionStorage"] as const) {
    try {
      const storage = window[store];
      for (const key of Object.keys(storage)) if (isUserKey(key)) storage.removeItem(key);
    } catch {
      // Storage blocked (private mode): nothing was kept there either.
    }
  }
}
