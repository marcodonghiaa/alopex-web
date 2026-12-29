import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

let failTable: string | null = null;
// A source still on its way: its read never answers.
let hangTable: string | null = null;
// Someone who imported a spreadsheet but has no bank yet: history rows, no live snapshots.
let historyOnly = false;
// Per-test rows for a table, in place of the defaults below.
let rowsFor: Record<string, Array<unknown>> = {};
const HISTORY = {
  snapshot_date: "2025-01-31",
  stocks_eur: 1000,
  bonds_eur: 0,
  crypto_eur: 0,
  cash_eur: 500,
  other_eur: 0,
  liabilities_eur: 0,
  total_eur: 1500,
};
const SNAPSHOT = {
  snapshot_date: "2026-10-19",
  total_eur: 1000,
  bank_total_eur: 400,
  portfolio_total_eur: 400,
  crypto_total_eur: 200,
};
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    // A backend without net_worth_series: the page falls back to the three paged reads below.
    rpc: async () => ({ data: null, error: { code: "PGRST202", message: "missing" } }),
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "order", "limit", "in"]) q[m] = () => q;
      // Paged reads: every row comes on the first page, so the next one is empty.
      let offset = 0;
      q["range"] = (from: number) => ((offset = from), q);
      q["then"] = (resolve: (v: unknown) => void) => {
        if (offset > 0) return resolve({ data: [], error: null });
        if (table === hangTable) return;
        // The exchange rates never arrive: the page must say it is waiting, not that there are none.
        if (rowsFor[table]) return resolve({ data: rowsFor[table], error: null });
        if (table === "fx_rates") return;
        if (table === failTable) return resolve({ data: null, error: { message: "boom" } });
        if (historyOnly)
          return resolve({ data: table === "net_worth_history" ? [HISTORY] : [], error: null });
        resolve({ data: table === "v_net_worth_daily" ? [SNAPSHOT] : [], error: null });
      };
      return q;
    },
  },
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({
    children,
    to,
    hash,
    search,
    className,
  }: {
    children: React.ReactNode;
    to?: string;
    hash?: string;
    search?: Record<string, unknown>;
    className?: string;
  }) => (
    <a
      href={hash ? `${to}#${hash}` : search ? `${to}?${JSON.stringify(search)}` : to}
      className={className}
    >
      {children}
    </a>
  ),
}));
vi.mock("recharts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("recharts")>()),
  ResponsiveContainer: () => null,
}));

// The welcome checklist reads its own facts; here only whether it shows matters.
let checklistShown = false;
vi.mock("@/components/import/welcome-card", () => ({
  WelcomeCard: () => null,
  useWelcomeChecklistShown: () => checklistShown,
}));

import { Route } from "./index";

// A failed assertion must not leak one test's rows or flags into the next.
afterEach(() => {
  rowsFor = {};
  failTable = null;
  hangTable = null;
  historyOnly = false;
  checklistShown = false;
});
import { PHONE_BAR_ACTION_ID } from "@/components/phone-bar-action";

const Page = Route.options.component as () => React.JSX.Element;

describe("Net worth page in a foreign currency", () => {
  it("does not claim a missing exchange rate while rates are still loading", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Page />
      </QueryClientProvider>,
    );
    await userEvent.click(await screen.findByRole("radio", { name: "USD" }));
    expect(screen.queryByText(/No USD exchange rate/)).toBeNull();
  });
});

describe("Net worth page when an extra source fails to load", () => {
  // protects=a failed history query is reported instead of silently shortening the chart;
  // fails_when=the page ignores the error state of its history, rebuilt-month or FX queries
  it.each(["net_worth_history", "net_worth_reconstructed"])(
    "shows an error when %s fails",
    async (table) => {
      failTable = table;
      render(
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <Page />
        </QueryClientProvider>,
      );
      expect((await screen.findByRole("alert")).textContent).toContain("boom");
      failTable = null;
    },
  );

  it("shows no error when everything loads", async () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <Page />
      </QueryClientProvider>,
    );
    await screen.findByRole("radio", { name: "USD" });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // Health lives in Settings now; the dashboard no longer links to it.
  it("has no Health shortcut", async () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <Page />
      </QueryClientProvider>,
    );
    await screen.findByRole("radio", { name: "USD" });
    expect(screen.queryByRole("link", { name: /health/i })).toBeNull();
  });
});

describe("Net worth page with only imported history", () => {
  // protects=a new user who imported a CSV sees their history charted; fails_when=the empty
  // chart message keys on live snapshots instead of on what the chart would draw
  it("charts the history instead of saying there is no data", async () => {
    historyOnly = true;
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <Page />
      </QueryClientProvider>,
    );
    await screen.findByRole("radio", { name: "USD" });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText("No data to chart yet.")).toBeNull();
    historyOnly = false;
  });
});

const renderPage = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Page />
    </QueryClientProvider>,
  );
const day = (snapshot_date: string, total_eur: number) => ({
  ...SNAPSHOT,
  snapshot_date,
  total_eur,
});

describe("Net worth page: import", () => {
  // protects=net worth history import is reachable from Net Worth; fails_when=the link goes away
  // with the old Import page
  // N5: it was a bare text line under the card; it now sits in the "+" menu in the top bar, like
  // Portfolio and Activity. fails_when=the bare line comes back or the "+" loses the import row
  it("offers importing past months from the + in the top bar", async () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <div id={PHONE_BAR_ACTION_ID} data-testid="bar" />
        <Page />
      </QueryClientProvider>,
    );
    await userEvent.click(
      await within(screen.getByTestId("bar")).findByRole("button", { name: "Add to net worth" }),
    );
    // Checked once the page has loaded (polish P2-6): no bare import line on the page itself.
    expect(
      screen
        .getAllByRole("link", { name: /Import past months/ })
        .every((l) => l.closest('[role="dialog"]')),
    ).toBe(true);
    const sheet = await screen.findByRole("dialog", { name: "Add" });
    expect(
      within(sheet)
        .getByRole("link", { name: /Import past months/ })
        .getAttribute("href"),
    ).toBe("/settings/import#net-worth");
    expect(
      within(sheet)
        .getByRole("link", { name: /Connect a bank/ })
        .getAttribute("href"),
    ).toBe("/accounts");
    expect(
      within(sheet)
        .getByRole("link", { name: /Add investments/ })
        .getAttribute("href"),
    ).toBe("/portfolio");
  });
});

// N9: an empty page said one muted sentence and offered nothing. fails_when=a new user with no
// balances and no history gets no way to start
describe("Net worth page: empty", () => {
  // polish P1-1: a failed load is not an empty account. fails_when=a load error also tells the
  // user to connect a bank
  it("does not show the empty state when the net worth load fails", async () => {
    failTable = "v_net_worth_daily";
    renderPage();
    expect((await screen.findByRole("alert")).textContent).toContain("boom");
    expect(screen.queryByText("No balances yet")).toBeNull();
    failTable = null;
  });

  it("offers connecting a bank or adding investments when there is nothing yet", async () => {
    rowsFor = { v_net_worth_daily: [] };
    renderPage();
    expect(await screen.findByText("No balances yet")).toBeInTheDocument();
    const links = screen.getAllByRole("link");
    expect(links.find((l) => l.textContent === "Connect a bank")?.getAttribute("href")).toBe(
      "/accounts",
    );
    // polish (UX P2-2): 44px, like the other empty states' buttons.
    expect(links.find((l) => l.textContent === "Connect a bank")?.className).toContain("min-h-11");
    expect(links.find((l) => l.textContent === "Add investments")?.getAttribute("href")).toBe(
      "/portfolio",
    );
    expect(screen.queryByText("No data to chart yet.")).toBeNull();
    // polish (UX P2-5): nothing to convert, so no currency choice.
    expect(screen.queryByRole("radiogroup", { name: "Display currency" })).toBeNull();
    rowsFor = {};
  });

  // polish P2-2: a new user's welcome checklist above already offers the same steps, so the empty
  // state doesn't repeat them. fails_when=the same buttons show twice on one screen
  it("leaves the buttons to the welcome checklist while it shows", async () => {
    rowsFor = { v_net_worth_daily: [] };
    checklistShown = true;
    renderPage();
    expect(await screen.findByText("No balances yet")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Connect a bank" })).toBeNull();
    checklistShown = false;
    rowsFor = {};
  });
});

// N2: the currency was a 3-way pill in the title row, the loudest control on a phone for a display
// preference. Phone: a small "EUR" button on the range line opens a sheet. fails_when=the phone
// picker is gone or a pick doesn't change the currency
describe("Net worth page: currency on a phone", () => {
  it("switches currency from the small button's sheet", async () => {
    rowsFor = { fx_rates: [{ date: "2026-11-12", currency: "USD", rate_to_eur: 0.9024 }] };
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Display currency: EUR" }));
    const sheet = await screen.findByRole("dialog", { name: "Display currency" });
    // polish P2-7: one choice of three, so radios (not toggles), the current one checked.
    expect(within(sheet).getByRole("radio", { name: "EUR" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await userEvent.click(within(sheet).getByRole("radio", { name: "USD" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("1 USD = 0.9024 EUR · ECB")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Display currency: USD" })).toBeInTheDocument();
    rowsFor = {};
  });
});

describe("Net worth page: headline (iOS view board)", () => {
  // protects=the range change sits beside the figure as a percent, a tap shows the amount, and the
  // range is named once underneath; fails_when=a separate Today line comes back
  it("shows the range change beside the figure, with no Today line", async () => {
    rowsFor = {
      v_net_worth_daily: [
        day("2025-12-31", 1000),
        day("2026-11-09", 1500),
        day("2026-11-10", 1250),
      ],
    };
    renderPage();
    const chip = await screen.findByRole("button", { name: /show change as amount/i });
    expect(chip).toHaveTextContent("▲ 25.00%");
    expect(chip.className).toContain("text-positive");
    expect(screen.getByText("Year to date")).toBeInTheDocument();
    expect(screen.queryByText("Today")).toBeNull();
    await userEvent.click(chip);
    expect(screen.getByRole("button", { name: /show change as percent/i })).toHaveTextContent(
      "▲ €250.00",
    );
    rowsFor = {};
  });

  it("titles the page like the Breakdown card", async () => {
    renderPage();
    const title = await screen.findByRole("heading", { level: 1, name: "Net worth" });
    expect(title.className).toContain("font-semibold");
    expect(title.className).toContain("text-foreground");
    // N1: on a phone the top bar already names the page (Portfolio does the same).
    expect(title.className).toContain("max-md:sr-only");
    // polish P2-1: the desktop currency pill is hidden on a phone, not just visually (it took
    // keyboard focus there, beside the phone's own currency button).
    expect(
      screen.getByRole("radiogroup", { name: "Display currency" }).closest(".max-md\\:hidden"),
    ).not.toBeNull();
  });

  it("offers WTD and no 2Y", async () => {
    renderPage();
    expect(await screen.findByRole("radio", { name: "WTD" })).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "2Y" })).toBeNull();
  });

  // protects=the rate line is just the rate and its source
  it("writes the exchange rate with no label or date", async () => {
    rowsFor = { fx_rates: [{ date: "2026-11-12", currency: "USD", rate_to_eur: 0.9024 }] };
    renderPage();
    await userEvent.click(await screen.findByRole("radio", { name: "USD" }));
    expect(await screen.findByText("1 USD = 0.9024 EUR · ECB")).toBeInTheDocument();
    expect(screen.queryByText(/Rate:/)).toBeNull();
    rowsFor = {};
  });
});

describe("Net worth page: sync freshness", () => {
  const bank = (snapshot_date: string) => ({
    uid: "u1",
    label: "Bank EUR",
    currency: "EUR",
    bank_name: "Bank",
    consent_valid_until: "2999-01-01",
    snapshot_date,
  });

  // protects=the user sees how fresh the figure is; fails_when=the line is missing or links when healthy
  it("says when the banks last synced, as plain text when all is well", async () => {
    rowsFor = { v_bank_accounts_latest: [bank(new Date().toISOString().slice(0, 10))] };
    renderPage();
    const synced = await screen.findByText("Synced today");
    // It sits on the range pills' row, not under the headline.
    expect(synced.closest("[data-chart-controls]")).not.toBeNull();
    expect(screen.queryByRole("link", { name: /attention/ })).toBeNull();
    rowsFor = {};
  });

  it("links to the health checks when one fails", async () => {
    rowsFor = { v_bank_accounts_latest: [bank("2020-01-01")] };
    renderPage();
    expect(
      await screen.findByRole("link", { name: /1 check needs attention/ }),
    ).toBeInTheDocument();
    rowsFor = {};
  });

  it("says nothing without a connected bank", async () => {
    renderPage();
    await screen.findByRole("radio", { name: "USD" });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/Synced/)).toBeNull();
  });
});

// Native feel batch 5: the breakdown used to show older months while the headline still loaded,
// then change. fails_when=any figure shows before all three net worth sources have landed
describe("Net worth page: one reveal", () => {
  it("keeps headline, chart and breakdown as placeholders until every source lands", async () => {
    hangTable = "net_worth_reconstructed";
    const { unmount } = renderPage();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByLabelText("Loading breakdown")).toBeTruthy();
    // polish (UX P2-4): the placeholder has the loaded shape (5 rows, the donut from sm up), so
    // the page doesn't jump. fails_when=the row count or the donut placeholder drifts
    const skeleton = screen.getByLabelText("Loading breakdown");
    expect(skeleton.querySelectorAll("[data-skeleton-row]")).toHaveLength(5);
    expect(skeleton.querySelector(".sm\\:block.rounded-full")).not.toBeNull();
    expect(screen.queryByText("Breakdown")).toBeNull();
    expect(screen.queryByText(/€1,000/)).toBeNull();
    unmount();
    hangTable = null;
  });

  it("shows them all once everything is in", async () => {
    renderPage();
    expect(await screen.findByText("Breakdown")).toBeTruthy();
    expect(screen.queryByLabelText("Loading breakdown")).toBeNull();
  });
});

describe("Net worth page loader", () => {
  // protects=the net worth request starts while the page's code loads; fails_when=the loader is
  // dropped and the request waits for the page to render
  it("starts the net worth request before the page renders", async () => {
    const queryClient = new QueryClient();
    const prefetch = vi.spyOn(queryClient, "prefetchQuery").mockResolvedValue();
    const loader = Route.options.loader as (a: { context: { queryClient: QueryClient } }) => void;
    loader({ context: { queryClient } });
    expect(prefetch).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ["net-worth"] }));
  });
});

// protects=an answered but not imported sale counts twice (the money and the investment), and the
// page says so; fails_when=the reminder is missing, stays after the import, or leads nowhere
describe("Net worth with a sale not imported yet", () => {
  const credit = (over: Record<string, unknown> = {}) => ({
    account_uid: "a1",
    entry_reference: "c1",
    booking_date: "2026-01-10",
    currency: "EUR",
    amount: 200,
    amount_eur: 200,
    pending: false,
    state: "answered",
    credit_answer: "sold_investment",
    ...over,
  });
  const renderPage = () =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Page />
      </QueryClientProvider>,
    );

  it("says the figure is too high until the CSV is imported", async () => {
    rowsFor["v_unexplained_credits"] = [credit()];
    renderPage();
    const link = await screen.findByRole("link", { name: "Import the CSV" });
    expect(link).toHaveAttribute("href", '/transactions?{"review":true}');
    expect(link.closest("p")).toHaveTextContent(
      "Too high until you import a sale of €200.00. Import the CSV",
    );
  });

  it("counts several sales", async () => {
    rowsFor["v_unexplained_credits"] = [credit(), credit({ entry_reference: "c2" })];
    renderPage();
    const link = await screen.findByRole("link", { name: "Import the CSV" });
    expect(link.closest("p")).toHaveTextContent("Too high until you import 2 sales.");
  });

  it("goes quiet once a CSV confirms the sale, and for any other answer", async () => {
    rowsFor["v_unexplained_credits"] = [
      credit({ state: "csv" }),
      credit({ entry_reference: "c2", credit_answer: "own_money" }),
    ];
    renderPage();
    await screen.findByRole("region", { name: "Net worth today" });
    await screen.findByRole("radio", { name: "USD" });
    // Long enough for the payments to have loaded too.
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/Too high until/)).toBeNull();
  });
});
