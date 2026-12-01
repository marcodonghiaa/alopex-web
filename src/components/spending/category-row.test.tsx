import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// Filters each table was read with, and the rows it answers.
const calls: Array<{ table: string; filters: Array<string> }> = [];
let bankRows: Array<Record<string, unknown>> = [];
let shareRows: Array<Record<string, unknown>> = [];
let failBank = false;
let failShares = false;
// Reads answer once this settles (a test can hold them to see the loading state).
let held: Promise<void> = Promise.resolve();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => {
      const call = { table, filters: [] as Array<string> };
      calls.push(call);
      let paged = false;
      const q: Record<string, unknown> = {};
      for (const m of ["select", "order"]) q[m] = () => q;
      for (const m of ["eq", "is", "gte", "lt", "in"])
        q[m] = (c: string, v: unknown) => (call.filters.push(`${m}:${c}:${String(v)}`), q);
      q["or"] = (v: string) => (call.filters.push(`or:${v}`), q);
      q["range"] = (from: number) => ((paged = from > 0), q);
      q["then"] = (resolve: (v: unknown) => void) =>
        void held.then(() =>
          resolve(
            (table === "v_transactions_eur" && failBank) ||
              (table === "v_splitwise_eur" && failShares)
              ? { data: null, error: { message: "boom" } }
              : {
                  data: paged ? [] : table === "v_splitwise_eur" ? shareRows : bankRows,
                  error: null,
                },
          ),
        );
      return q;
    },
  },
}));

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({
    children,
    search,
    className,
    resetScroll,
  }: {
    children: React.ReactNode;
    search: Record<string, string>;
    className?: string;
    resetScroll?: boolean;
  }) => (
    <a
      href={`/transactions?${new URLSearchParams(search)}`}
      className={className}
      data-reset-scroll={String(resetScroll ?? true)}
    >
      {children}
    </a>
  ),
}));

import { CategoryRow } from "./category-row";

const renderRow = (category: string) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ul>
        <CategoryRow category={category} total={801.96} share="58%" month={new Date(2026, 9, 1)} />
      </ul>
    </QueryClientProvider>,
  );

const onPhone = () =>
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(max-width: 767px)",
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));

// protects=every category row leads to its transactions for the same month;
// fails_when=the row is a dead end, links to another month, or loses the Uncategorized bucket
describe("CategoryRow", () => {
  it("says new rows are being sorted when told so", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ul>
          <CategoryRow
            category="Uncategorized"
            total={1006.97}
            share="21.6%"
            month={new Date(2026, 10, 1)}
            sorting
          />
        </ul>
      </QueryClientProvider>,
    );
    expect(screen.getByRole("link")).toHaveTextContent("21.6% · Sorting new transactions…");
  });

  it("shows only the share without new rows to sort", () => {
    renderRow("Uncategorized");
    expect(screen.getByRole("link")).not.toHaveTextContent("Sorting");
  });

  it("links to Activity filtered by category and month", () => {
    renderRow("Dine Out");
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", "/transactions?category=Dine+Out&month=2026-10");
    expect(link).toHaveTextContent("Dine Out");
    expect(link).toHaveTextContent("58%");
    expect(link).toHaveTextContent("€801.96");
  });

  it("links Uncategorized to rows without a category", () => {
    renderRow("Uncategorized");
    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      "/transactions?category=__uncategorized__&month=2026-10",
    );
  });
});

// S1 (native feel): on a phone a category drills in on Spending, as Portfolio's holdings do,
// instead of throwing you onto the Activity tab with no way back.
describe("CategoryRow on a phone", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    calls.length = 0;
    bankRows = [];
    shareRows = [];
    failBank = false;
    failShares = false;
  });

  it("opens a sheet with the category's purchases that month, newest first", async () => {
    onPhone();
    bankRows = [
      {
        entry_reference: "b1",
        creditor_name: "AMAZON PAYMENTS EUROPE",
        booking_date: "2026-10-03",
        personal_signed_amount_eur: -40,
        signed_amount_eur: -40,
      },
    ];
    shareRows = [{ id: 7, description: "Dinner", booking_date: "2026-10-09", amount_eur: 25 }];
    renderRow("Dine Out");
    const row = screen.getByRole("button", { name: /Dine Out/ });
    expect(row).toHaveAttribute("aria-haspopup", "dialog");
    expect(row).toHaveClass("active:bg-accent");
    expect(calls).toHaveLength(0); // nothing is read until the row is tapped
    await userEvent.click(row);
    const sheet = await screen.findByRole("dialog", { name: "Dine Out" });
    await within(sheet).findByText("Dinner");
    const items = within(sheet)
      .getAllByRole("link")
      .filter((a) => a.getAttribute("href")?.includes("highlight"));
    expect(items.map((a) => a.getAttribute("href"))).toEqual([
      "/transactions?month=2026-10&highlight=sw%3A7",
      "/transactions?month=2026-10&highlight=b1",
    ]);
    expect(items[1]).toHaveTextContent("Amazon");
    expect(items[1]).toHaveTextContent("€40.00");
    expect(items[1]).toHaveAttribute("data-reset-scroll", "false");
    expect(within(sheet).getByText("€801.96")).toBeInTheDocument();
    expect(within(sheet).getByRole("link", { name: /Open in Activity/ })).toHaveAttribute(
      "href",
      "/transactions?category=Dine+Out&month=2026-10",
    );
    const bank = calls.find((c) => c.table === "v_transactions_eur")!;
    expect(bank.filters).toEqual(
      expect.arrayContaining([
        "eq:flow_type:spend",
        "lt:personal_signed_amount_eur:0",
        "eq:category:Dine Out",
        "gte:booking_date:2026-10-01",
        "lt:booking_date:2026-11-01",
      ]),
    );
    expect(calls.find((c) => c.table === "v_splitwise_eur")!.filters).toEqual(
      expect.arrayContaining(["eq:category:Dine Out", "gte:booking_date:2026-10-01"]),
    );
  });

  it("reads Uncategorized as rows without a category", async () => {
    onPhone();
    renderRow("Uncategorized");
    await userEvent.click(screen.getByRole("button", { name: /Uncategorized/ }));
    await screen.findByRole("dialog", { name: "Uncategorized" });
    await screen.findByText(/imported/);
    // The view files rows without a category and rows filed under a category named
    // "Uncategorized" in one bucket (coalesce), so the list reads both.
    expect(calls.length).toBe(2);
    for (const c of calls) {
      expect(c.filters).toContain("or:category.is.null,category.eq.Uncategorized");
      expect(c.filters.some((f) => f.includes(":category:"))).toBe(false);
    }
  });

  // A month brought in from a spreadsheet has a total but no single purchases.
  it("explains a total without purchases", async () => {
    onPhone();
    renderRow("Housing");
    await userEvent.click(screen.getByRole("button", { name: /Housing/ }));
    expect(
      await screen.findByText("No single purchases: this total was imported from a spreadsheet."),
    ).toBeInTheDocument();
  });

  it("says when the purchases can't load", async () => {
    onPhone();
    failBank = true;
    renderRow("Housing");
    await userEvent.click(screen.getByRole("button", { name: /Housing/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("boom");
    expect(screen.queryByText(/imported/)).toBeNull();
    // The way to Activity stays when the list fails.
    expect(screen.getByRole("link", { name: /Open in Activity/ })).toBeInTheDocument();
  });

  it("stays a link to Activity on a desktop", () => {
    renderRow("Housing");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("link")).toHaveClass("active:bg-accent");
  });

  // A month imported from a spreadsheet that also has Splitwise shares: the shares are listed,
  // and the note says where the rest of the total came from.
  it("says when part of the total was imported", async () => {
    onPhone();
    shareRows = [{ id: 7, description: "Dinner", booking_date: "2026-10-09", amount_eur: 25 }];
    renderRow("Housing");
    await userEvent.click(screen.getByRole("button", { name: /Housing/ }));
    expect(
      await screen.findByText("Part of this total was imported from a spreadsheet."),
    ).toBeInTheDocument();
    expect(screen.getByText("Dinner")).toBeInTheDocument();
  });

  it("says nothing about imports when the purchases add up", async () => {
    onPhone();
    shareRows = [{ id: 7, description: "Dinner", booking_date: "2026-10-09", amount_eur: 801.96 }];
    renderRow("Housing");
    await userEvent.click(screen.getByRole("button", { name: /Housing/ }));
    await screen.findByText("Dinner");
    expect(screen.queryByText(/imported/)).toBeNull();
  });

  it("says when the Splitwise shares can't load", async () => {
    onPhone();
    failShares = true;
    renderRow("Housing");
    await userEvent.click(screen.getByRole("button", { name: /Housing/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("boom");
  });

  // A reference is unique only within its account: two accounts can share one.
  it("lists two purchases with the same reference from two accounts", async () => {
    onPhone();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const row = {
      entry_reference: "same",
      creditor_name: "Shop",
      booking_date: "2026-10-03",
      personal_signed_amount_eur: -10,
      signed_amount_eur: -10,
    };
    bankRows = [row, { ...row, creditor_name: "Other shop" }];
    renderRow("Housing");
    await userEvent.click(screen.getByRole("button", { name: /Housing/ }));
    await screen.findByText("Other shop");
    expect(errors.mock.calls.flat().join(" ")).not.toMatch(/same key/);
    errors.mockRestore();
  });

  // Loading is announced; reopening after an error shows loading, not the old error.
  it("announces loading, and drops the old error while it reloads", async () => {
    onPhone();
    failBank = true;
    let release = () => {};
    held = new Promise((r) => (release = r));
    renderRow("Housing");
    const row = screen.getByRole("button", { name: /Housing/ });
    await userEvent.click(row);
    expect(await screen.findByRole("status", { name: "Loading purchases" })).toBeInTheDocument();
    release();
    await screen.findByRole("alert");
    await userEvent.keyboard("{Escape}");
    failBank = false;
    held = new Promise((r) => (release = r));
    await userEvent.click(row);
    expect(await screen.findByRole("status", { name: "Loading purchases" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    release();
    held = Promise.resolve();
    expect(await screen.findByText(/imported/)).toBeInTheDocument();
  });

  // A phone turned sideways passes md and gets the desktop row: the sheet closes, and turning
  // back doesn't pop it up again.
  it("closes the sheet when the screen widens past a phone's", async () => {
    let phone = true;
    const listeners = new Set<() => void>();
    vi.stubGlobal("matchMedia", (query: string) => ({
      get matches() {
        return phone && query === "(max-width: 767px)";
      },
      media: query,
      addEventListener: (_: string, l: () => void) => listeners.add(l),
      removeEventListener: (_: string, l: () => void) => listeners.delete(l),
    }));
    const flip = (next: boolean) =>
      act(() => {
        phone = next;
        listeners.forEach((l) => l());
      });
    renderRow("Housing");
    await userEvent.click(screen.getByRole("button", { name: /Housing/ }));
    await screen.findByRole("dialog");
    flip(false);
    expect(screen.queryByRole("dialog")).toBeNull();
    flip(true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // UX pass: down a long list the title and close button stayed above the fold.
  it("scrolls only the sheet's body, under a fixed title and close button", async () => {
    onPhone();
    renderRow("Housing");
    await userEvent.click(screen.getByRole("button", { name: /Housing/ }));
    const sheet = await screen.findByRole("dialog", { name: "Housing" });
    expect(sheet).toHaveClass("overflow-hidden");
    const body = sheet.querySelector("[data-sheet-body]")!;
    expect(body).toHaveClass("overflow-y-auto");
    expect(body).not.toContainElement(within(sheet).getByRole("heading", { name: "Housing" }));
    expect(body).not.toContainElement(within(sheet).getByRole("button", { name: "Close" }));
    expect(body).toContainElement(within(sheet).getByRole("link", { name: /Open in Activity/ }));
  });

  it("edges the desktop side sheet with a hairline", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const { SpendSheet } = await import("./spend-sheet");
    render(
      <SpendSheet
        open
        onOpenChange={() => {}}
        category="Housing"
        caption="1 purchase"
        total={10}
        month={new Date(2026, 9, 1)}
        purchases={[]}
      />,
    );
    expect(screen.getByRole("dialog")).toHaveClass("border-l");
  });
});
