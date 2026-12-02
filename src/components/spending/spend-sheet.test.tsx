import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ children, search }: { children: React.ReactNode; search: Record<string, string> }) => (
    <a href={`/transactions?${new URLSearchParams(search)}`}>{children}</a>
  ),
}));

import { SpendSheet } from "./spend-sheet";

const media = (phone: boolean) =>
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: phone && query === "(max-width: 767px)",
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));

const renderSheet = (purchases = [{ ref: "a", name: "Shop", date: "2026-10-03", amount: 10 }]) =>
  render(
    <SpendSheet
      open
      onOpenChange={() => {}}
      category="Housing"
      caption="1 purchase not worth it"
      total={10}
      month={new Date(2026, 9, 1)}
      purchases={purchases}
      activityLabel="All Housing in October"
    />,
  );

describe("SpendSheet", () => {
  afterEach(() => vi.unstubAllGlobals());

  // UX pass: down a long list the title and close button scrolled above the fold.
  it("scrolls only its body, under a fixed title and close button", () => {
    media(true);
    renderSheet();
    const sheet = screen.getByRole("dialog", { name: "Housing" });
    expect(sheet).toHaveClass("overflow-hidden");
    const body = sheet.querySelector("[data-sheet-body]")!;
    expect(body).toHaveClass("overflow-y-auto");
    expect(body).not.toContainElement(within(sheet).getByRole("heading", { name: "Housing" }));
    expect(body).not.toContainElement(within(sheet).getByRole("button", { name: "Close" }));
    expect(body).toContainElement(within(sheet).getByRole("link", { name: /All Housing/ }));
  });

  it("edges the desktop side sheet with a hairline", () => {
    media(false);
    renderSheet();
    expect(screen.getByRole("dialog")).toHaveClass("border-l");
  });

  // A reference is unique only within its account: two accounts can share one.
  it("lists two purchases with the same reference from two accounts", () => {
    media(true);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    renderSheet([
      { ref: "same", name: "Shop", date: "2026-10-03", amount: 5 },
      { ref: "same", name: "Other shop", date: "2026-10-03", amount: 5 },
    ]);
    expect(screen.getByText("Other shop")).toBeInTheDocument();
    expect(errors.mock.calls.flat().join(" ")).not.toMatch(/same key/);
    errors.mockRestore();
  });
});
