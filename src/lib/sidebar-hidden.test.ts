import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { SIDEBAR_HIDDEN_KEY, useSidebarHidden } from "./sidebar-hidden";

describe("useSidebarHidden", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("starts shown when this browser saved nothing", () => {
    const { result } = renderHook(() => useSidebarHidden());
    expect(result.current[0]).toBe(false);
  });

  it("starts hidden when this browser saved it hidden", () => {
    localStorage.setItem(SIDEBAR_HIDDEN_KEY, "1");
    const { result } = renderHook(() => useSidebarHidden());
    expect(result.current[0]).toBe(true);
  });

  it("ignores any other saved value", () => {
    localStorage.setItem(SIDEBAR_HIDDEN_KEY, "yes");
    const { result } = renderHook(() => useSidebarHidden());
    expect(result.current[0]).toBe(false);
  });

  // fails_when=the choice is lost on reload, or a shown sidebar leaves a stale key behind
  it("saves hidden, and removes the key when shown again", () => {
    const { result } = renderHook(() => useSidebarHidden());
    act(() => result.current[1]());
    expect(result.current[0]).toBe(true);
    expect(localStorage.getItem(SIDEBAR_HIDDEN_KEY)).toBe("1");
    act(() => result.current[1]());
    expect(result.current[0]).toBe(false);
    expect(localStorage.getItem(SIDEBAR_HIDDEN_KEY)).toBeNull();
  });

  // fails_when=blocked storage (private mode) breaks the toggle
  it("still toggles when the browser blocks storage", () => {
    vi.stubGlobal("localStorage", undefined);
    const { result } = renderHook(() => useSidebarHidden());
    expect(result.current[0]).toBe(false);
    act(() => result.current[1]());
    expect(result.current[0]).toBe(true);
  });
});
