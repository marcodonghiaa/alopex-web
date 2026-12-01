import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  SIDEBAR_HIDDEN_KEY,
  isSidebarHidden,
  isSidebarShortcut,
  setSidebarHidden,
  useSidebarHidden,
  useSidebarShortcut,
} from "./sidebar-hidden";

describe("sidebar hidden store", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setSidebarHidden(false);
    localStorage.clear();
  });

  it("starts shown when this browser saved nothing", () => {
    const { result } = renderHook(() => useSidebarHidden());
    expect(result.current).toBe(false);
  });

  it("starts hidden when this browser saved it hidden", () => {
    localStorage.setItem(SIDEBAR_HIDDEN_KEY, "1");
    const { result } = renderHook(() => useSidebarHidden());
    expect(result.current).toBe(true);
  });

  it("ignores any other saved value", () => {
    localStorage.setItem(SIDEBAR_HIDDEN_KEY, "yes");
    expect(isSidebarHidden()).toBe(false);
  });

  // fails_when=the choice is lost on reload, or a shown sidebar leaves a stale key behind
  it("saves hidden, and removes the key when shown again", () => {
    const { result } = renderHook(() => useSidebarHidden());
    act(() => setSidebarHidden(true));
    expect(result.current).toBe(true);
    expect(localStorage.getItem(SIDEBAR_HIDDEN_KEY)).toBe("1");
    act(() => setSidebarHidden(false));
    expect(result.current).toBe(false);
    expect(localStorage.getItem(SIDEBAR_HIDDEN_KEY)).toBeNull();
  });

  // polish-1 #1: fails_when=a second tab keeps the old state and its next toggle saves the opposite
  it("follows another tab's change, and another tab clearing storage", () => {
    const { result } = renderHook(() => useSidebarHidden());
    act(() => {
      localStorage.setItem(SIDEBAR_HIDDEN_KEY, "1");
      window.dispatchEvent(new StorageEvent("storage", { key: SIDEBAR_HIDDEN_KEY }));
    });
    expect(result.current).toBe(true);
    act(() => {
      localStorage.clear();
      window.dispatchEvent(new StorageEvent("storage", { key: null }));
    });
    expect(result.current).toBe(false);
  });

  // polish-3 #1: fails_when=a full storage quota (reads work, writes throw) makes Hide do nothing
  it("still toggles when storage is full", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    try {
      const { result } = renderHook(() => useSidebarHidden());
      act(() => setSidebarHidden(true));
      expect(result.current).toBe(true);
    } finally {
      setItem.mockRestore();
    }
  });

  // fails_when=blocked storage (private mode) breaks the toggle
  it("still toggles when the browser blocks storage", () => {
    vi.stubGlobal("localStorage", undefined);
    const { result } = renderHook(() => useSidebarHidden());
    expect(result.current).toBe(false);
    act(() => setSidebarHidden(true));
    expect(result.current).toBe(true);
  });
});

// polish-1 #2: the shortcut is a pure check, testable without rendering the whole layout.
describe("isSidebarShortcut", () => {
  afterEach(() => vi.unstubAllGlobals());
  const key = (init: KeyboardEventInit, target?: Element) => {
    const e = new KeyboardEvent("keydown", { bubbles: true, ...init });
    if (target) Object.defineProperty(e, "target", { value: target });
    return e;
  };

  it("matches Cmd+B and Ctrl+B, either case", () => {
    expect(isSidebarShortcut(key({ key: "b", metaKey: true }))).toBe(true);
    expect(isSidebarShortcut(key({ key: "B", ctrlKey: true }))).toBe(true);
  });

  it("ignores plain B and B with Shift or Alt", () => {
    expect(isSidebarShortcut(key({ key: "b" }))).toBe(false);
    expect(isSidebarShortcut(key({ key: "b", metaKey: true, shiftKey: true }))).toBe(false);
    expect(isSidebarShortcut(key({ key: "b", ctrlKey: true, altKey: true }))).toBe(false);
  });

  // polish-1 #4: fails_when=holding the keys flips the sidebar again and again
  it("ignores the key repeating while held", () => {
    expect(isSidebarShortcut(key({ key: "b", metaKey: true, repeat: true }))).toBe(false);
  });

  // polish-1 #5: fails_when=Ctrl+B does nothing on a Russian, Greek or other non-Latin layout
  it("finds B by its key position on a non-Latin layout", () => {
    expect(isSidebarShortcut(key({ key: "и", code: "KeyB", ctrlKey: true }))).toBe(true);
    // A Latin layout where B sits elsewhere (e.g. Dvorak): the letter wins, not the position.
    expect(isSidebarShortcut(key({ key: "x", code: "KeyB", ctrlKey: true }))).toBe(false);
  });

  // polish-1 #6: fails_when=Cmd+B on a narrow window silently hides the desktop sidebar
  it("does nothing below the desktop width, where there is no sidebar", () => {
    const matchMedia = vi.fn((q: string) => ({ matches: q === "(max-width: 767px)" }));
    vi.stubGlobal("matchMedia", matchMedia);
    expect(isSidebarShortcut(key({ key: "b", metaKey: true }))).toBe(false);
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: false })),
    );
    expect(isSidebarShortcut(key({ key: "b", metaKey: true }))).toBe(true);
  });

  it("leaves Cmd/Ctrl+B to text fields (bold, editors)", () => {
    for (const tag of ["input", "textarea", "select"]) {
      const el = document.createElement(tag);
      expect(isSidebarShortcut(key({ key: "b", metaKey: true }, el))).toBe(false);
    }
    const editable = document.createElement("div");
    Object.defineProperty(editable, "isContentEditable", { value: true });
    expect(isSidebarShortcut(key({ key: "b", ctrlKey: true }, editable))).toBe(false);
  });
});

describe("useSidebarShortcut", () => {
  it("calls back on the shortcut and stops the browser's own Ctrl+B", () => {
    const onToggle = vi.fn();
    const { unmount } = renderHook(() => useSidebarShortcut(onToggle));
    const e = new KeyboardEvent("keydown", { key: "b", ctrlKey: true, cancelable: true });
    window.dispatchEvent(e);
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(e.defaultPrevented).toBe(true);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "x", ctrlKey: true }));
    expect(onToggle).toHaveBeenCalledTimes(1);
    unmount();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "b", ctrlKey: true }));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});
