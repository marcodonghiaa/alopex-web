import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetBrowserData } from "./browser-data";
import { hiddenPages, setPageHidden } from "./hidden-pages";

describe("forgetBrowserData", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    sessionStorage.clear();
  });

  // fails_when=the menus keep hiding the last user's pages until a reload
  it("also clears the hidden pages the menus hold in memory", () => {
    setPageHidden("/crypto", true);
    forgetBrowserData();
    expect(hiddenPages()).toEqual([]);
  });

  // fails_when=signing out brings the sidebar back: hiding it is this device's layout, like the language
  it("keeps the sidebar hidden or shown", () => {
    localStorage.setItem("alopex.sidebarHidden", "1");
    forgetBrowserData();
    expect(localStorage.getItem("alopex.sidebarHidden")).toBe("1");
  });

  it("leaves other sites' and the session's keys alone", () => {
    localStorage.setItem("sb-x-auth-token", "t");
    sessionStorage.setItem("mwv-demo", "1");
    forgetBrowserData();
    expect(localStorage.getItem("sb-x-auth-token")).toBe("t");
    expect(sessionStorage.getItem("mwv-demo")).toBe("1");
  });

  // fails_when=blocked storage (private mode) makes sign-out throw
  it("never throws when the browser blocks storage", () => {
    vi.stubGlobal("localStorage", undefined);
    vi.stubGlobal("sessionStorage", undefined);
    expect(() => forgetBrowserData()).not.toThrow();
  });
});
