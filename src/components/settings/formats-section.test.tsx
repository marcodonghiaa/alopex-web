import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { localeOverride, setLocaleOverride } from "@/lib/locale";
import { FormatsSection } from "./formats-section";

// Restore spies even when a test fails, so a blocked Storage can't leak into the next one.
afterEach(() => {
  vi.restoreAllMocks();
  setLocaleOverride("");
});

describe("FormatsSection", () => {
  it("follows the browser by default and shows an example", () => {
    render(<FormatsSection reload={() => {}} />);
    expect(screen.getByRole("combobox", { name: "Number and date format" })).toHaveValue("");
    // polish-4 #7: a real minus, like the transaction list.
    expect(screen.getByText("−€1,234.50")).toBeInTheDocument();
    expect(screen.getByText("3 Mar 2026")).toBeInTheDocument();
  });

  it("polish-4 #8 says Automatic follows the browser, and only a picked format is saved", () => {
    const { unmount } = render(<FormatsSection reload={() => {}} />);
    expect(screen.getByText(/Follows your browser \(English \(UK\)\)/)).toBeInTheDocument();
    expect(screen.queryByText(/Only on this device/)).toBeNull();
    expect(screen.getByRole("heading", { level: 2 })).toHaveClass(
      "font-semibold",
      "text-foreground",
    );
    unmount();
    setLocaleOverride("de-DE");
    render(<FormatsSection reload={() => {}} />);
    expect(screen.getByText(/Only on this device/)).toBeInTheDocument();
  });

  it("polish-4 #11 lands back on the menu after the reload a change causes", () => {
    window.location.hash = "#formats";
    try {
      render(<FormatsSection reload={() => {}} />);
      expect(screen.getByRole("combobox", { name: "Number and date format" })).toHaveFocus();
    } finally {
      window.location.hash = "";
    }
  });

  it("saves the choice and reloads so every figure uses it", () => {
    const reload = vi.fn();
    render(<FormatsSection reload={reload} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Number and date format" }), {
      target: { value: "de-DE" },
    });
    expect(localeOverride()).toBe("de-DE");
    expect(reload).toHaveBeenCalledOnce();
  });

  it("clears the choice when set back to automatic", () => {
    setLocaleOverride("it-IT");
    render(<FormatsSection reload={() => {}} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Number and date format" }), {
      target: { value: "" },
    });
    expect(localeOverride()).toBe("");
  });

  it("says so and does not reload when the browser blocks storage", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    const reload = vi.fn();
    render(<FormatsSection reload={reload} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Number and date format" }), {
      target: { value: "de-DE" },
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/Couldn't save/);
    expect(reload).not.toHaveBeenCalled();
  });

  it("polish-3 #10 keeps showing the format in use when the new one can't be saved", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    render(<FormatsSection reload={() => {}} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Number and date format" }), {
      target: { value: "de-DE" },
    });
    expect(screen.getByRole("combobox", { name: "Number and date format" })).toHaveValue("");
  });

  // Settings regroup M3: one iOS row ("Format" + its value), with a native picker over it.
  const shown = (label: string) =>
    screen.getAllByText(label).find((el) => el.tagName !== "OPTION") ?? null;

  it("shows the choice as a list row whose whole area opens the picker", () => {
    render(<FormatsSection reload={() => {}} />);
    const select = screen.getByRole("combobox", { name: "Number and date format" });
    expect(select).toHaveClass("absolute", "inset-0", "opacity-0");
    const row = select.parentElement!;
    expect(row).toHaveClass("relative", "min-h-11", "active:bg-accent");
    expect(row).toHaveClass("focus-within:outline-2", "focus-within:outline-ring");
    expect(row).toHaveTextContent(/^Format/);
    expect(shown("Automatic (browser)")).toHaveClass("text-muted-foreground");
    // No boxed card of its own: the page frame sets the width.
    const region = screen.getByRole("region", { name: "Number and date format" });
    expect(region.querySelector("[class*='max-w-']")).toBeNull();
  });

  it("shows a picked format by its name in the row", () => {
    setLocaleOverride("de-DE");
    render(<FormatsSection reload={() => {}} />);
    expect(shown("Deutsch")).toBeInTheDocument();
    expect(shown("Automatic (browser)")).toBeNull();
  });

  it("explains the example in a muted footnote under the row", () => {
    render(<FormatsSection reload={() => {}} />);
    const note = screen.getByText(/Follows your browser/);
    expect(note).toHaveClass("text-xs", "text-muted-foreground");
    expect(note).toContainElement(screen.getByText("−€1,234.50"));
  });
});
