import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const flow = vi.hoisted(() => ({
  current: { income_eur: 2450, expenses_eur: 1382.34 } as Record<string, number> | null,
}));
const today = new Date();
const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-01`;

const history = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }));
const credits = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  failed: false,
}));
const from: string[] = [];
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "order", "eq", "lt", "in"]) q[m] = () => q;
      // Paged reads go on until an empty page.
      let offset = 0;
      q["range"] = (start: number) => ((offset = start), q);
      q["gte"] = (_col: string, v: unknown) => (from.push(String(v)), q);
      q["maybeSingle"] = () => Promise.resolve({ data: flow.current, error: null });
      q["then"] = (resolve: (v: unknown) => void) =>
        resolve({
          data:
            table === "v_unexplained_credits"
              ? credits.rows.slice(offset)
              : table === "spend_history"
                ? history.rows
                : table === "v_transactions_eur"
                  ? [
                      {
                        entry_reference: "e1",
                        account_uid: "a1",
                        booking_date: day,
                        category: "Income",
                        creditor_name: "Income",
                        currency: "EUR",
                        amount: 2000,
                        personal_signed_amount_eur: 2000,
                      },
                      {
                        entry_reference: "e2",
                        account_uid: "a1",
                        booking_date: day,
                        category: "Salary",
                        creditor_name: "ACME Ltd",
                        currency: "EUR",
                        amount: 450,
                        personal_signed_amount_eur: 450,
                      },
                    ]
                  : [],
          error: table === "v_unexplained_credits" && credits.failed ? { message: "boom" } : null,
        });
      return q;
    },
  },
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({
    children,
    to,
    search,
  }: {
    children: React.ReactNode;
    to: string;
    search?: Record<string, unknown>;
  }) => <a href={`${to}?${new URLSearchParams(search as Record<string, string>)}`}>{children}</a>,
}));

import { Route } from "./income";

const Page = Route.options.component as () => React.JSX.Element;
let search: { month?: string } = {};
vi.spyOn(Route, "useSearch").mockImplementation((() => search) as never);
const renderPage = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Page />
    </QueryClientProvider>,
  );

// protects=Income opens like Spending (month, Received, figure) and says what is left (#11);
// fails_when=the net line goes missing, or reads +€0.00 for a month with nothing recorded
describe("Income header", () => {
  it("shows Received and the net after spending", async () => {
    flow.current = { income_eur: 2450, expenses_eur: 1382.34 };
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Income" })).toHaveClass("sr-only");
    expect(screen.getByText("Received")).toBeTruthy();
    expect((await screen.findByText(/Net after spending/)).textContent).toContain("+€1,067.66");
  });

  // Batch-A follow-up: a month of imported spending totals only read as a loss here.
  // fails_when=an imported-only month shows "Net after spending −€…"
  it("leaves the net line out for a month of imported spending only", async () => {
    flow.current = { income_eur: 0, expenses_eur: 500 };
    history.rows = [{ month: "2020-03-01" }];
    search = { month: "2020-03" };
    renderPage();
    await waitFor(() => expect(from.length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/Net after spending/)).toBeNull();
    history.rows = [];
    search = {};
  });

  it("leaves the net line out for a month with no income or spending row", async () => {
    flow.current = null;
    renderPage();
    await screen.findByText("ACME Ltd");
    expect(screen.queryByText(/Net after spending/)).toBeNull();
  });
});

// protects=no "Income · Income" rows; fails_when=a chip that adds information is hidden too
describe("Income rows", () => {
  it("hides the category chip only when it repeats the row name", async () => {
    renderPage();
    await screen.findByText("ACME Ltd");
    // The row named "Income" keeps its title but loses the matching chip.
    expect(screen.getAllByText("Income", { ignore: "h1" })).toHaveLength(1);
    expect(screen.getByText("Salary")).toBeTruthy();
  });
});

// Polish 5 #1: Cash flow's Income row opens this page on its month (?month=YYYY-MM).
describe("Income month from the link", () => {
  it("opens on the month in the link", async () => {
    search = { month: "2026-08" };
    from.length = 0;
    renderPage();
    await waitFor(() => expect(from).toContain("2026-08-01"));
    expect(from.every((d) => d.startsWith("2026-08") || d.startsWith("2026-07"))).toBe(true);
    search = {};
  });
});

// protects=money the bank sent without a name is missing from Received, so the page says how much;
// fails_when=the line leaves a waiting payment out, counts an answered one, or leads nowhere
describe("Income not counted yet", () => {
  afterEach(() => {
    credits.rows = [];
    credits.failed = false;
  });

  const credit = (over: Record<string, unknown> = {}) => ({
    account_uid: "a1",
    entry_reference: "c1",
    booking_date: "2026-01-10",
    currency: "EUR",
    amount: 200,
    amount_eur: 200,
    pending: false,
    state: "waiting",
    question_due: true,
    credit_answer: null,
    ...over,
  });

  it("adds up every month's waiting payments, new ones too, and opens the card", async () => {
    credits.rows = [
      credit({ amount: 150, amount_eur: 150 }),
      credit({ entry_reference: "c2", amount: 50, amount_eur: 50, question_due: false }),
      credit({ entry_reference: "c3", amount: 999, amount_eur: 999, state: "answered" }),
      credit({ entry_reference: "c4", amount: 888, amount_eur: 888, pending: true }),
    ];
    renderPage();
    const link = await screen.findByRole("link", { name: "€200.00 not counted yet" });
    expect(link).toHaveAttribute("href", "/transactions?review=true");
  });

  it("names money without an exchange rate in its own currency", async () => {
    credits.rows = [
      credit(),
      credit({ entry_reference: "c2", currency: "CHF", amount: 30, amount_eur: null }),
      credit({ entry_reference: "c3", currency: "CHF", amount: 10, amount_eur: null }),
    ];
    renderPage();
    const link = await screen.findByRole("link", { name: /not counted yet/ });
    expect(link.textContent).toMatch(/^€200\.00 \+ CHF\s40\.00 not counted yet$/);
  });

  it("says when it couldn't check", async () => {
    credits.failed = true;
    renderPage();
    expect(await screen.findByText("Couldn't check for money not counted yet.")).toBeTruthy();
  });

  it("says nothing when no payment waits", async () => {
    credits.rows = [credit({ state: "csv" })];
    renderPage();
    await screen.findByText("ACME Ltd");
    expect(screen.queryByText(/not counted yet/)).toBeNull();
  });
});
