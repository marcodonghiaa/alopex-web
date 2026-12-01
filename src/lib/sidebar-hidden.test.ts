import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  SIDEBAR_HIDDEN_KEY,
  isSidebarHidden,
  setSidebarHidden,
  useSidebarHidden,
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

  // fails_when=blocked storage (private mode) breaks the toggle
  it("still toggles when the browser blocks storage", () => {
    vi.stubGlobal("localStorage", undefined);
    const { result } = renderHook(() => useSidebarHidden());
    expect(result.current).toBe(false);
    act(() => setSidebarHidden(true));
    expect(result.current).toBe(true);
  });
});
