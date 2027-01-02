import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

let failTable: string | null = null;
// Reads of this table never answer: the next month still on its way.
let hangTable: string | null = null;
// Rows the mocked views return (empty unless a test sets them).
const rows: Record<string, Array<Record<string, unknown>>> = {};
let tableData: Record<string, unknown> = {};
// Every select the page sends, to check which columns each query asks for.
const selects: Array<{ table: string; cols: string }> = [];
const ins: Array<{ table: string; col: string; values: unknown }> = [];
// Every or() and limit() filter, by table, to tell a search across months from a month's list.
const ors: Array<{ table: string; expr: string }> = [];
const limits: Array<{ table: string; n: number }> = [];
const cap = vi.hoisted(() => ({ rows: 1000 }));
let rpcResult: { data: unknown; error: { message: string } | null } = { data: [], error: null };
const invoke = vi.hoisted(() => vi.fn());
const rpcCalls: Array<[string, unknown]> = [];
/** Database functions that fail, by name. */
const failRpc = new Set<string>();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (fn: string, args: unknown) => {
      rpcCalls.push([fn, args]);
      if (failRpc.has(fn)) return Promise.resolve({ data: null, error: { message: "refused" } });
      return Promise.resolve(rpcResult);
    },
    functions: { invoke },
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const m of [
        "select",
        "order",
        "eq",
        "neq",
        "gte",
        "lt",
        "lte",
        "is",
        "in",
        "not",
        "update",
        "maybeSingle",
        "single",
      ]) {
        q[m] = () => q;
      }
      q["or"] = (expr: string) => {
        ors.push({ table, expr });
        return q;
      };
      q["in"] = (col: string, values: unknown) => {
        ins.push({ table, col, values });
        return q;
      };
      q["limit"] = (n: number) => {
        limits.push({ table, n });
        return q;
      };
      q["select"] = (cols: string) => {
        selects.push({ table, cols });
        return q;
      };
      // range() pages; every answer stops at the server's row cap (PostgREST's default is 1000).
      let from = 0;
      let to = Infinity;
      q["range"] = (a: number, b: number) => {
        from = a;
        to = b;
        return q;
      };
      q["then"] = (resolve: (v: unknown) => void) => {
        if (table === hangTable) return;
        const data = table in tableData ? tableData[table] : (rows[table] ?? []);
        return resolve(
          table === failTable
            ? { data: null, error: { message: "boom" } }
            : {
                data: Array.isArray(data)
                  ? data.slice(from, Math.min(to + 1, from + cap.rows))
                  : data,
                error: null,
              },
        );
      };
      return q;
    },
  },
}));

const toastSuccess = vi.fn();
const toastError = vi.fn();
const toastDismiss = vi.fn();
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: (...a: unknown[]) => toastSuccess(...a),
    error: (...a: unknown[]) => toastError(...a),
    dismiss: (...a: unknown[]) => toastDismiss(...a),
  }),
}));

let searchParams: Record<string, unknown> = {};
const navigate = vi.fn();
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useSearch: () => searchParams,
  useNavigate: () => navigate,
  Link: ({
    children,
    to,
    search,
    ...rest
  }: {
    children: React.ReactNode;
    to: string;
    search?: Record<string, string>;
  }) => (
    <a href={`${to}${search?.["month"] ? `?month=${search["month"]}` : ""}`} {...rest}>
      {children}
    </a>
  ),
}));

import { Route } from "./transactions";
import { formatDayHeading, parseTransactionsSearch } from "@/lib/transactions";

const Page = Route.options.component as () => React.JSX.Element;
const renderPage = (client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) =>
  render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );

afterEach(() => {
  toastSuccess.mockReset();
  toastDismiss.mockReset();
  navigate.mockReset();
  for (const k of Object.keys(rows)) delete rows[k];
});

// Polish pass 4 #1 and #14: Make a rule sits in the transaction's sheet (a phone's sheet covers
// the toast), and isn't offered when a loaded rule already sorts the name.
describe("Activity header", () => {
  // protects=a phone can import a bank statement from Activity; fails_when=the button is wrapped in
  // a desktop-only (hidden md:block) container again
  it("shows the statement import on every screen size", async () => {
    rows["v_transactions_eur"] = [];
    renderPage();
    const button = await screen.findByRole("button", { name: "Import statement" });
    expect(button.closest(".hidden")).toBeNull();
  });
});

describe("Make a rule in the transaction sheet", () => {
  const today = new Date().toISOString().slice(0, 10);
  const bankRow = {
    entry_reference: "e1",
    account_uid: "a1",
    booking_date: today,
    category: "Shopping",
    creditor_name: "Poste Italiane",
    currency: "EUR",
    amount: 12.75,
    signed_amount_eur: -12.75,
    credit_debit_indicator: "DBIT",
    flow_type: "spend",
  };
  const openSheet = async (name: RegExp) => {
    const [card] = await screen.findAllByRole("button", { name });
    await userEvent.click(card!);
    return screen.findByRole("dialog");
  };

  it("offers it for a bank transaction", async () => {
    rows["v_transactions_eur"] = [bankRow];
    renderPage();
    const sheet = await openSheet(/Poste Italiane/);
    expect(within(sheet).getByRole("button", { name: "Make a rule" })).toBeTruthy();
  });

  // polish-1 #1 (#164): the sheet has its own history entry; pushing /rules on top of it left a
  // Back press that did nothing. fails_when=the sheet's Make a rule pushes instead of replacing
  it("opens Rules in place of the sheet's history entry", async () => {
    rows["v_transactions_eur"] = [bankRow];
    renderPage();
    const sheet = await openSheet(/Poste Italiane/);
    await userEvent.click(within(sheet).getByRole("button", { name: "Make a rule" }));
    expect(navigate).toHaveBeenLastCalledWith(
      expect.objectContaining({ to: "/rules", replace: true }),
    );
  });

  // pass5 #1: the rules come from the database, not only from a cache the Rules page filled
  it("leaves it out on a cold start when a saved rule already sorts the name", async () => {
    rows["v_transactions_eur"] = [bankRow];
    rows["category_rules"] = [
      {
        id: "r1",
        match_field: "creditor_name",
        match_text: "Poste",
        match_mode: "word",
        set_category: "Shopping",
        priority: 100,
      },
    ];
    renderPage();
    const sheet = await openSheet(/Poste Italiane/);
    await waitFor(() =>
      expect(within(sheet).queryByRole("button", { name: "Make a rule" })).toBeNull(),
    );
  });

  // Rules left-open #3: if the rules can't load, we can't tell the name is covered, so no button
  it("leaves it out when the rules fail to load", async () => {
    rows["v_transactions_eur"] = [bankRow];
    failTable = "category_rules";
    try {
      renderPage();
      const sheet = await openSheet(/Poste Italiane/);
      expect(within(sheet).queryByRole("button", { name: "Make a rule" })).toBeNull();
    } finally {
      failTable = null;
    }
  });

  // pass5 #2: the sheet's overlay covers the toast, so a change made in the sheet gets no toast
  // button (the sheet has its own); an inline change in the table keeps it
  it("puts Make a rule on the toast only when the change wasn't made in the sheet", async () => {
    rows["v_transactions_eur"] = [bankRow];
    renderPage();
    const sheet = await openSheet(/Poste Italiane/);
    await userEvent.click(within(sheet).getByRole("button", { name: /Change category for/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Groceries" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    expect(toastSuccess.mock.calls.at(-1)?.[1]).not.toHaveProperty("action");
  });

  it("keeps Make a rule on the toast for an inline change in the table", async () => {
    rows["v_transactions_eur"] = [bankRow];
    renderPage();
    const [inline] = await screen.findAllByRole("button", { name: /Change category for/ });
    await userEvent.click(inline!);
    await userEvent.click(await screen.findByRole("button", { name: "Groceries" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    expect(toastSuccess.mock.calls.at(-1)?.[1]).toHaveProperty("action.label", "Make a rule");
  });

  // polish-3 #1 (#164): toasts take clicks over an open sheet; the toast's Make a rule pushed
  // /rules on top of the sheet's history entry, leaving a Back that did nothing.
  // fails_when=the toast's action pushes while a sheet is open, or replaces when none is
  it("the toast's Make a rule replaces only while a sheet is open", async () => {
    rows["v_transactions_eur"] = [bankRow];
    renderPage();
    const [inline] = await screen.findAllByRole("button", { name: /Change category for/ });
    await userEvent.click(inline!);
    await userEvent.click(await screen.findByRole("button", { name: "Groceries" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    const action = (toastSuccess.mock.calls.at(-1)?.[1] as { action: { onClick: () => void } })
      .action;
    action.onClick();
    expect(navigate).toHaveBeenLastCalledWith(expect.not.objectContaining({ replace: true }));
    await openSheet(/Poste Italiane/);
    action.onClick();
    expect(navigate).toHaveBeenLastCalledWith(
      expect.objectContaining({ to: "/rules", replace: true }),
    );
  });

  // H142: rules match the bank's name, so a rule made from a renamed row ("Amazon") never matched.
  // fails_when=Make a rule fills in or checks the shown name instead of bank_creditor_name
  it("fills in the bank's name, not the name the row was renamed to", async () => {
    rows["v_transactions_eur"] = [
      { ...bankRow, creditor_name: "Amazon", bank_creditor_name: "AMZN Mktp DE*123" },
    ];
    renderPage();
    const sheet = await openSheet(/Amazon/);
    await userEvent.click(within(sheet).getByRole("button", { name: "Make a rule" }));
    expect(navigate).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: { text: "AMZN Mktp DE*123", category: "Shopping" } }),
    );
  });

  it("leaves it out when a rule already sorts the bank's name of a renamed row", async () => {
    rows["v_transactions_eur"] = [
      { ...bankRow, creditor_name: "Amazon", bank_creditor_name: "AMZN Mktp DE*123" },
    ];
    rows["category_rules"] = [
      {
        id: "r1",
        match_field: "creditor_name",
        match_text: "AMZN",
        match_mode: "word",
        set_category: "Shopping",
        priority: 100,
      },
    ];
    renderPage();
    const sheet = await openSheet(/Amazon/);
    await waitFor(() =>
      expect(within(sheet).queryByRole("button", { name: "Make a rule" })).toBeNull(),
    );
  });

  // Batch H review: with no bank name (a manual or broker row) a rule could never match it.
  it("leaves it out when the bank sent no name", async () => {
    rows["v_transactions_eur"] = [
      { ...bankRow, creditor_name: "Broker buy", bank_creditor_name: null },
    ];
    renderPage();
    const sheet = await openSheet(/Broker buy/);
    await waitFor(() =>
      expect(within(sheet).queryByRole("button", { name: "Make a rule" })).toBeNull(),
    );
  });

  it("leaves it out for a Splitwise share", async () => {
    rows["v_splitwise_eur"] = [
      {
        id: "s1",
        booking_date: today,
        category: "Dine Out",
        description: "Dinner",
        group_name: "Trip",
        currency: "EUR",
        amount: 12.5,
        amount_eur: 12.5,
      },
    ];
    renderPage();
    const sheet = await openSheet(/Dinner/);
    expect(within(sheet).queryByRole("button", { name: "Make a rule" })).toBeNull();
  });
});

describe("Transactions page when an extra source fails to load", () => {
  // protects=a failed Splitwise or account query is reported, not shown as missing rows or labels;
  // fails_when=the page ignores the error state of its shares, accounts, transfers or paybacks queries
  it.each(["v_splitwise_eur", "accounts", "transactions"])(
    "shows an error when %s fails",
    async (table) => {
      failTable = table;
      renderPage();
      expect((await screen.findByRole("alert")).textContent).toContain("boom");
      failTable = null;
    },
  );

  it("shows no error when everything loads", async () => {
    renderPage();
    await screen.findAllByText(/No transactions for/);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

const thisMonth = (day: number) => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};
const row = (ref: string, over: Record<string, unknown> = {}) => ({
  entry_reference: ref,
  account_uid: "a1",
  booking_date: thisMonth(1),
  category: "Groceries",
  transaction_type: "One-time",
  creditor_name: `Shop ${ref}`,
  currency: "EUR",
  amount: 10,
  signed_amount_eur: -10,
  credit_debit_indicator: "DBIT",
  created_at: null,
  worth_it: null,
  personal_amount: null,
  owed_by: null,
  flow_type: "spend",
  refund_of: null,
  ...over,
});

// protects=the phone page answers "what happened" in the first viewport: month in/out line, day
// groups, and empty states that say why and offer the way out;
// fails_when=the in/out line is missing or shown without data, or an empty list is a dead end
describe("Activity page", () => {
  afterEach(() => {
    tableData = {};
  });

  // H373: a month past the server's row cap lost its oldest rows without a word.
  it("lists every row of a month past the server's row cap", async () => {
    cap.rows = 2;
    tableData = {
      v_transactions_eur: [
        row("r1", { creditor_name: "Corner shop" }),
        row("r2", { creditor_name: "Bakery" }),
        row("r3", { creditor_name: "Oldest Cafe" }),
      ],
    };
    try {
      renderPage();
      expect((await screen.findAllByText("Oldest Cafe")).length).toBeGreaterThan(0);
    } finally {
      cap.rows = 1000;
    }
  });

  it("shows the month's money in and out under the month", async () => {
    tableData = { v_income_vs_expenses_monthly: { income_eur: 2450, expenses_eur: 1382.34 } };
    renderPage();
    expect(await screen.findByText("€2,450.00")).toBeInTheDocument();
    expect(screen.getByText("€1,382.34")).toBeInTheDocument();
  });

  // Audit A8: "In" sat over a list with no income in it; it now opens the month on Income.
  // fails_when=In stops linking to that month's Income page, or the list's own Out stops leading
  it("leads with Out and links In to the month's Income page", async () => {
    tableData = { v_income_vs_expenses_monthly: { income_eur: 2450, expenses_eur: 1382.34 } };
    renderPage();
    const link = (await screen.findByText("€2,450.00")).closest("a");
    expect(link?.getAttribute("href")).toMatch(/^\/income\?month=\d{4}-\d{2}$/);
    expect(link?.parentElement?.textContent).toMatch(/^Out €1,382\.34 · In €2,450\.00/);
  });

  it("leaves the in/out line empty when the month has no figures", async () => {
    tableData = { v_income_vs_expenses_monthly: null };
    renderPage();
    await screen.findAllByText(/No transactions for/);
    expect(screen.queryByText(/^Out /)).toBeNull();
  });

  it("titles the phone page Activity, like its tab, and the desktop page Transactions", () => {
    renderPage();
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1).toHaveTextContent("Activity");
    expect(h1).toHaveTextContent("Transactions");
  });

  it("offers the previous month when this one is empty", async () => {
    renderPage();
    await screen.findAllByText(/No transactions for/);
    const label = () => document.querySelector("[aria-live]")?.textContent;
    const before = label();
    // The empty state's own button, not the switcher's icon button with the same label.
    await userEvent.click(screen.getAllByText("Previous month", { selector: "button" })[0]!);
    expect(label()).not.toBe(before);
  });

  it("groups the phone list by day", async () => {
    tableData = {
      v_transactions_eur: [row("1", { booking_date: thisMonth(2) }), row("2"), row("3")],
    };
    renderPage();
    const sections = await screen.findAllByRole("heading", { level: 2 });
    expect(sections.map((h) => h.textContent)).toHaveLength(2);
  });

  // protects=desktop rows sit under day headings like the phone list (Marco 2026-11-23);
  // fails_when=the table is flat again or keeps a Date column the headings make redundant
  it("groups the desktop table by day, with no Date column", async () => {
    tableData = {
      v_transactions_eur: [row("1", { booking_date: thisMonth(2) }), row("2"), row("3")],
    };
    renderPage();
    await screen.findAllByText("Shop 1");
    const table = screen.getByRole("table");
    const days = within(table)
      .getAllByRole("columnheader")
      .filter((th) => th.getAttribute("scope") === "colgroup");
    expect(days).toHaveLength(2);
    expect(within(table).queryByRole("columnheader", { name: "Date" })).toBeNull();
    // Day 2 heading comes first, then its one row, then day 1's heading and its two rows.
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((r) => r.textContent?.match(/Shop \d/)?.[0] ?? "day")).toEqual([
      "day",
      "Shop 1",
      "day",
      "Shop 2",
      "Shop 3",
    ]);
  });

  it("says when a search finds nothing, and clears it", async () => {
    tableData = { v_transactions_eur: [row("1")] };
    renderPage();
    await screen.findAllByText("Shop 1");
    tableData = {};
    await userEvent.type(screen.getByLabelText("Search by merchant or note"), "zzz");
    // Not before the server has looked through every month, transfers included.
    expect(screen.queryByText(/Nothing matches/)).toBeNull();
    expect(
      (await screen.findAllByText("Nothing matches “zzz” in any month.")).length,
    ).toBeGreaterThan(0);
    await userEvent.click(screen.getAllByRole("button", { name: "Clear search" })[0]!);
    expect(screen.getAllByText("Shop 1").length).toBeGreaterThan(0);
  });

  // protects=search looks through every month (Marco 2026-11-24); fails_when=a search only
  // filters the month on screen, or the month arrows stay up while results span every month
  it("searches every month on the server, then goes back to the month", async () => {
    ors.length = 0;
    limits.length = 0;
    tableData = {
      v_income_vs_expenses_monthly: { income_eur: 999, expenses_eur: 888 },
      v_transactions_eur: [
        row("1", { creditor_name: "Rent Co" }),
        row("2", {
          creditor_name: "Rent Co",
          booking_date: "2024-03-01",
          amount: 40,
          signed_amount_eur: -40,
        }),
      ],
    };
    renderPage();
    await screen.findAllByText("€999.00");
    await userEvent.type(screen.getByLabelText("Search by merchant or note"), "rent");
    expect(await screen.findByText("All months")).toBeInTheDocument();
    // The search query fires after typing settles, so on a slow runner it can land after the label.
    await waitFor(() => {
      expect(ors).toContainEqual({
        table: "v_transactions_eur",
        expr: "creditor_name.ilike.*rent*,note.ilike.*rent*",
      });
      expect(ors).toContainEqual({ table: "v_splitwise_eur", expr: "description.ilike.*rent*" });
      expect(limits).toContainEqual({ table: "v_transactions_eur", n: 500 });
    });
    // In/Out add up what was found, not the month's figures.
    expect(await screen.findByText("€50.00")).toBeInTheDocument();
    expect(screen.queryByText("€888.00")).toBeNull();
    expect(screen.queryByRole("button", { name: "Previous month" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /^Back to / }));
    expect(screen.queryByText("All months")).toBeNull();
    expect(screen.getByRole("button", { name: "Previous month" })).toBeInTheDocument();
    expect(await screen.findByText("€888.00")).toBeInTheDocument();
  });

  it("says when no month matches a search", async () => {
    tableData = { v_transactions_eur: [] };
    renderPage();
    await screen.findAllByText(/No transactions for/);
    await userEvent.type(screen.getByLabelText("Search by merchant or note"), "zzz");
    expect(
      (await screen.findAllByText("Nothing matches “zzz” in any month.")).length,
    ).toBeGreaterThan(0);
    await userEvent.click(screen.getAllByRole("button", { name: "Clear search" })[0]!);
    expect((await screen.findAllByText(/No transactions for/)).length).toBeGreaterThan(0);
  });

  it("says when a search shows only the newest matches", async () => {
    tableData = {
      v_transactions_eur: Array.from({ length: 500 }, (_, i) =>
        row(String(i), { creditor_name: "Bar" }),
      ),
    };
    renderPage();
    await userEvent.type(screen.getByLabelText("Search by merchant or note"), "bar");
    expect(
      await screen.findByText(/Newest 500 matches/, {}, { timeout: 15_000 }),
    ).toBeInTheDocument();
  }, 30_000);

  it("keeps a day picked while searching only if it's in the month it goes back to", async () => {
    tableData = { v_transactions_eur: [row("1", { booking_date: "2024-03-01" })] };
    renderPage();
    await userEvent.type(screen.getByLabelText("Search by merchant or note"), "shop");
    await screen.findByText("All months");
    const dayInput = screen.getByLabelText("Filter by day");
    expect(dayInput).not.toHaveAttribute("min");
    fireEvent.change(dayInput, { target: { value: "2024-03-01" } });
    await userEvent.click(screen.getByRole("button", { name: /^Back to / }));
    expect(screen.getByLabelText("Filter by day")).toHaveValue("");
    expect(screen.getByLabelText("Filter by day")).toHaveAttribute("min");
  });

  it("says when filters hide everything, and clears them", async () => {
    tableData = { v_transactions_eur: [row("1"), row("2", { category: "Dine Out" })] };
    renderPage();
    await screen.findAllByText("Shop 1");
    await userEvent.selectOptions(screen.getByLabelText("Filter by category"), "Dine Out");
    await userEvent.type(screen.getByLabelText("Search by merchant or note"), "Shop 1");
    expect(screen.getAllByText("No transactions match your filters.").length).toBeGreaterThan(0);
    await userEvent.click(screen.getAllByRole("button", { name: "Clear filters" })[0]!);
    expect(screen.getAllByText("Shop 2").length).toBeGreaterThan(0);
  });

  it("shows the account badge only when the month spans more than one account", async () => {
    tableData = { v_transactions_eur: [row("1"), row("2", { account_uid: "a2" })] };
    const { unmount } = renderPage();
    await screen.findAllByText("Shop 1");
    expect(screen.getAllByTitle("Unknown account")).toHaveLength(2);
    unmount();
    tableData = { v_transactions_eur: [row("1"), row("2")] };
    renderPage();
    await screen.findAllByText("Shop 1");
    expect(screen.queryByTitle("Unknown account")).toBeNull();
  });
});

// protects=a Spending category row opens Activity on that category and month;
// fails_when=the route ignores ?category / ?month, or the month param is applied off by one
describe("Activity deep link", () => {
  afterEach(() => {
    tableData = {};
    searchParams = {};
  });

  it("opens on the linked month and category", async () => {
    tableData = { v_transactions_eur: [row("1"), row("2", { category: "Dine Out" })] };
    searchParams = { category: "Dine Out", month: "2026-03" };
    renderPage();
    expect(document.querySelector("[aria-live]")?.textContent).toBe("March 2026");
    expect((await screen.findAllByText("Shop 2")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Shop 1")).toBeNull();
  });

  // Bug: Spending showed Uncategorized €1,006.97, its row opened Activity on "No transactions
  // match your filters." while the cached list (from before the sync added those rows) refetched.
  it("shows loading, not 'no match', while an older cached list refetches", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const now = new Date();
    const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
    // Cached a while ago, before the sync added an uncategorized row.
    client.setQueryData(["transactions", monthKey], [row("1")], { updatedAt: 0 });
    searchParams = { category: "__uncategorized__" };
    hangTable = "v_transactions_eur";
    try {
      renderPage(client);
      await waitFor(() => expect(client.isFetching({ queryKey: ["transactions"] })).toBe(1));
      expect(screen.queryAllByText("No transactions match your filters.")).toHaveLength(0);
      expect(screen.getAllByLabelText("Loading transactions").length).toBeGreaterThan(0);
    } finally {
      hangTable = null;
    }
  });

  it("labels a row the sync just added 'Sorting…', an older one 'Uncategorized'", async () => {
    tableData = {
      v_transactions_eur: [
        row("1", { category: null, created_at: new Date().toISOString() }),
        row("2", { category: null, created_at: "2020-01-01T00:00:00Z" }),
      ],
    };
    renderPage();
    expect((await screen.findAllByText(/Sorting…/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Uncategorized/).length).toBeGreaterThan(0);
  });

  it("lists the new rows once the refetch lands", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const now = new Date();
    const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
    client.setQueryData(["transactions", monthKey], [row("1")], { updatedAt: 0 });
    tableData = { v_transactions_eur: [row("1"), row("2", { category: null })] };
    searchParams = { category: "__uncategorized__" };
    renderPage(client);
    expect((await screen.findAllByText("Shop 2")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Shop 1")).toBeNull();
  });

  it("opens on this month with every category without params", async () => {
    tableData = { v_transactions_eur: [row("1"), row("2", { category: "Dine Out" })] };
    renderPage();
    expect((await screen.findAllByText("Shop 1")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Shop 2").length).toBeGreaterThan(0);
  });

  it("validates its search params", () => {
    const validate = Route.options.validateSearch as (s: Record<string, unknown>) => unknown;
    expect(validate({ category: "Dine Out", month: "2026-03", junk: 1 })).toEqual({
      category: "Dine Out",
      month: "2026-03",
    });
    expect(validate({ category: 5, month: "2026-13" })).toEqual({});
  });
});

// protects=the tag filter keeps only rows with that tag; fails_when=the filter ignores tags
describe("Transactions page tag filter", () => {
  // protects=only the list that shows notes and tags fetches them;
  // fails_when=the transfers query also selects note and tags
  it("fetches note and tags for the month list only", async () => {
    selects.length = 0;
    renderPage();
    await screen.findAllByText(/No transactions for/);
    const views = selects.filter((s) => s.table === "v_transactions_eur").map((s) => s.cols);
    expect(views.length).toBeGreaterThan(1);
    expect(views.filter((c) => c.includes("note,tags"))).toHaveLength(1);
  });

  // protects=the month list shows spending and refunds, the transfers list only transfers
  it("filters the two lists by flow type", async () => {
    ins.length = 0;
    renderPage();
    await screen.findAllByText(/No transactions for/);
    const flows = ins
      .filter((i) => i.table === "v_transactions_eur" && i.col === "flow_type")
      .map((i) => i.values);
    expect(flows).toEqual(expect.arrayContaining([["spend", "refunded"], ["transfer"]]));
  });

  // protects=a failing tag-suggestions call is reported in the console, not hidden;
  // fails_when=fetchTagSuggestions swallows the error
  it("logs a failed suggestions call and still shows the page", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    rpcResult = { data: null, error: { message: "denied" } };
    renderPage();
    await screen.findAllByText(/No transactions for/);
    await waitFor(() =>
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining("tag suggestions"),
        expect.objectContaining({ message: "denied" }),
      ),
    );
    rpcResult = { data: [], error: null };
    log.mockRestore();
  });

  it("filters the month by tag", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const base = {
      account_uid: "a",
      booking_date: today,
      category: "Travel",
      currency: "EUR",
      amount: 10,
      signed_amount_eur: -10,
      credit_debit_indicator: "DBIT",
      flow_type: "spend",
    };
    rows["v_transactions_eur"] = [
      { ...base, entry_reference: "1", creditor_name: "Hotel Alpha", tags: ["trip"] },
      { ...base, entry_reference: "2", creditor_name: "Cafe Beta", tags: [] },
    ];
    renderPage();
    expect((await screen.findAllByText("Cafe Beta")).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Filter by tag"), { target: { value: "trip" } });
    expect(screen.queryAllByText("Cafe Beta")).toHaveLength(0);
    expect(screen.getAllByText("Hotel Alpha").length).toBeGreaterThan(0);
  });

  // polish-3 #8: fails_when=the tag filter carries over to another month
  it("turns the tag filter off when the month changes", async () => {
    const today = new Date().toISOString().slice(0, 10);
    rows["v_transactions_eur"] = [
      {
        account_uid: "a",
        booking_date: today,
        category: "Travel",
        currency: "EUR",
        amount: 10,
        signed_amount_eur: -10,
        credit_debit_indicator: "DBIT",
        flow_type: "spend",
        entry_reference: "1",
        creditor_name: "Hotel Alpha",
        tags: ["trip"],
      },
    ];
    renderPage();
    fireEvent.change(await screen.findByLabelText("Filter by tag"), { target: { value: "trip" } });
    await userEvent.click(screen.getAllByRole("button", { name: "Previous month" })[0]!);
    expect(await screen.findByLabelText("Filter by tag")).toHaveValue("");
  });

  // fails_when=removing the last use of the selected tag leaves the filter on and the list empty
  it("turns the tag filter off when its tag is no longer used", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const base = {
      account_uid: "a",
      booking_date: today,
      category: "Travel",
      currency: "EUR",
      amount: 10,
      signed_amount_eur: -10,
      credit_debit_indicator: "DBIT",
      flow_type: "spend",
    };
    rows["v_transactions_eur"] = [
      { ...base, entry_reference: "1", creditor_name: "Hotel Alpha", tags: ["trip"] },
      { ...base, entry_reference: "2", creditor_name: "Cafe Beta", tags: ["work"] },
    ];
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderPage(client);
    fireEvent.change(await screen.findByLabelText("Filter by tag"), { target: { value: "trip" } });
    expect(screen.queryAllByText("Cafe Beta")).toHaveLength(0);
    rows["v_transactions_eur"] = [
      { ...base, entry_reference: "1", creditor_name: "Hotel Alpha", tags: [] },
      { ...base, entry_reference: "2", creditor_name: "Cafe Beta", tags: ["work"] },
    ];
    await act(() => client.invalidateQueries({ queryKey: ["transactions"] }));
    expect((await screen.findAllByText("Cafe Beta")).length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Filter by tag")).toHaveValue("");
  });

  // polish-5 #1: fails_when=the selected tag's spelling changes under it (Trip/trip) and the select
  // shows "All tags" while the list stays filtered
  it("keeps the tag filter showing its tag when the tag's spelling changes", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const base = {
      account_uid: "a",
      booking_date: today,
      category: "Travel",
      currency: "EUR",
      amount: 10,
      signed_amount_eur: -10,
      credit_debit_indicator: "DBIT",
      flow_type: "spend",
    };
    rows["v_transactions_eur"] = [
      { ...base, entry_reference: "1", creditor_name: "Hotel Alpha", tags: ["Trip"] },
      { ...base, entry_reference: "2", creditor_name: "Cafe Beta", tags: ["trip"] },
      { ...base, entry_reference: "3", creditor_name: "Bar Gamma", tags: ["trip"] },
      { ...base, entry_reference: "4", creditor_name: "Shop Delta", tags: [] },
    ];
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderPage(client);
    const select = await screen.findByLabelText("Filter by tag");
    fireEvent.change(select, { target: { value: "trip" } });
    rows["v_transactions_eur"] = [
      { ...base, entry_reference: "1", creditor_name: "Hotel Alpha", tags: ["Trip"] },
      { ...base, entry_reference: "2", creditor_name: "Cafe Beta", tags: [] },
      { ...base, entry_reference: "3", creditor_name: "Bar Gamma", tags: [] },
      { ...base, entry_reference: "4", creditor_name: "Shop Delta", tags: [] },
    ];
    await act(() => client.invalidateQueries({ queryKey: ["transactions"] }));
    await waitFor(() => expect(screen.queryAllByText("Cafe Beta")).toHaveLength(0));
    expect(screen.getByLabelText("Filter by tag")).toHaveValue("Trip");
    expect(screen.queryAllByText("Shop Delta")).toHaveLength(0);
  });

  // polish-4 #6: fails_when=a long tag stretches the desktop tag select and squeezes Search
  it("caps the desktop tag select's width", async () => {
    rows["v_transactions_eur"] = [
      {
        account_uid: "a",
        booking_date: new Date().toISOString().slice(0, 10),
        category: "Travel",
        currency: "EUR",
        amount: 10,
        signed_amount_eur: -10,
        credit_debit_indicator: "DBIT",
        flow_type: "spend",
        entry_reference: "1",
        creditor_name: "Hotel Alpha",
        tags: ["w".repeat(40)],
      },
    ];
    renderPage();
    expect(await screen.findByLabelText("Filter by tag")).toHaveClass("max-w-48", "truncate");
  });

  // polish-4 #2: fails_when=an edit that makes the row stop matching the filter closes its sheet
  it("keeps an open row's sheet while an edit takes it out of the filter", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const base = {
      account_uid: "a",
      booking_date: today,
      category: "Travel",
      currency: "EUR",
      amount: 10,
      signed_amount_eur: -10,
      credit_debit_indicator: "DBIT",
      flow_type: "spend",
    };
    rows["v_transactions_eur"] = [
      { ...base, entry_reference: "1", creditor_name: "Hotel Alpha", tags: ["trip"] },
      { ...base, entry_reference: "2", creditor_name: "Cafe Beta", tags: ["trip"] },
    ];
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderPage(client);
    fireEvent.change(await screen.findByLabelText("Filter by tag"), { target: { value: "trip" } });
    const [edit] = await screen.findAllByRole("button", { name: "Edit Hotel Alpha" });
    await userEvent.click(edit!);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    rows["v_transactions_eur"] = [
      { ...base, entry_reference: "1", creditor_name: "Hotel Alpha", tags: [] },
      { ...base, entry_reference: "2", creditor_name: "Cafe Beta", tags: ["trip"] },
    ];
    await act(() => client.invalidateQueries({ queryKey: ["transactions"] }));
    // The sheet's exit runs after the list re-renders, so give it a moment before checking.
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryAllByText("Hotel Alpha")).toHaveLength(0));
  });
});

// protects=charges paid entirely for others sit in a collapsed "Paid for others" section, still
// found by search; fails_when=they stay in the main list, vanish, or search can't find them
describe("Paid for others", () => {
  afterEach(() => {
    tableData = {};
  });

  it("keeps them out of the main list until shown", async () => {
    tableData = {
      v_transactions_eur: [row("1"), row("2", { personal_amount: 0, amount: 49.02 })],
    };
    renderPage();
    await screen.findAllByText("Shop 1");
    expect(screen.queryByText("Shop 2")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Show 1 charge paid for others" }));
    expect(screen.getAllByRole("heading", { name: "Paid for others" }).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Shop 2").length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole("button", { name: "Hide 1 charge paid for others" }));
    expect(screen.queryByText("Shop 2")).toBeNull();
  });

  // Polish 4 #6: "Show 1 paid for others" had no noun. fails_when=the label drops "charge(s)"
  it("names the rows it shows: charge, or charges", async () => {
    tableData = {
      v_transactions_eur: [
        row("1"),
        row("2", { personal_amount: 0 }),
        row("3", { personal_amount: 0 }),
      ],
    };
    renderPage();
    expect(
      await screen.findByRole("button", { name: "Show 2 charges paid for others" }),
    ).toBeInTheDocument();
  });

  // Polish 4 #4: both toggles under the list were 36px, under the 44px tap minimum.
  // Audit A7: they are now list rows (48px) in one grouped list, not two loose buttons.
  // fails_when=either toggle drops under 44px or leaves the shared list
  it("shows what the list leaves out as 48px rows in one grouped list", async () => {
    tableData = { v_transactions_eur: [row("1"), row("2", { personal_amount: 0 })] };
    renderPage();
    const others = await screen.findByRole("button", { name: /^Show 1 .*paid for others$/ });
    const transfers = await screen.findByRole("button", { name: /^Show \d+ transfers?$/ });
    expect(others).toHaveClass("min-h-12");
    expect(transfers).toHaveClass("min-h-12");
    expect(others.parentElement).toBe(transfers.parentElement);
    expect(others).toHaveTextContent("Paid for others1");
  });

  // Polish 4 #3: on desktop the rows open above the toggle, so the next Tab went past them.
  // fails_when=focus stays on the toggle after "Show"
  it("moves focus to the section's heading when shown", async () => {
    tableData = { v_transactions_eur: [row("1"), row("2", { personal_amount: 0 })] };
    renderPage();
    await userEvent.click(
      await screen.findByRole("button", { name: "Show 1 charge paid for others" }),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getAllByRole("heading", { name: "Paid for others" })[0],
      ),
    );
  });

  // Polish 1 #3: a forced-open section offered a "Hide" button that did nothing.
  it("offers no hide button while a search or an empty list keeps the section open", async () => {
    tableData = {
      v_transactions_eur: [row("1"), row("2", { personal_amount: 0, creditor_name: "Fresh" })],
    };
    renderPage();
    await screen.findAllByText("Shop 1");
    await userEvent.type(screen.getByLabelText("Search by merchant or note"), "Fresh");
    expect(screen.getAllByRole("heading", { name: "Paid for others" }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /paid for others/ })).toBeNull();
  });

  it("opens the section when every row this month was paid for others", async () => {
    tableData = { v_transactions_eur: [row("2", { personal_amount: 0 })] };
    renderPage();
    expect(
      (await screen.findAllByRole("heading", { name: "Paid for others" })).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /paid for others/ })).toBeNull();
  });

  // Polish 1 #4: phone cards carry no date, so the section groups them by day like the main list.
  // Polish 3 #3: the region is named by its heading alone.
  it("groups the phone section by day", async () => {
    tableData = {
      v_transactions_eur: [row("1"), row("2", { personal_amount: 0, booking_date: thisMonth(3) })],
    };
    renderPage();
    await screen.findAllByText("Shop 1");
    await userEvent.click(screen.getByRole("button", { name: "Show 1 charge paid for others" }));
    const phone = screen.getByRole("region", { name: "Paid for others" });
    expect(within(phone).getByText(formatDayHeading(thisMonth(3)))).toBeInTheDocument();
  });

  // Polish 1 #8: the phone filter's count matches the rows you will see.
  it("leaves collapsed rows out of the filter sheet's count", async () => {
    tableData = {
      v_transactions_eur: [row("1"), row("2"), row("3", { personal_amount: 0 })],
    };
    renderPage();
    await screen.findAllByText("Shop 1");
    await userEvent.click(screen.getByRole("button", { name: "Filter" }));
    expect(await screen.findByText("Show 2 transactions")).toBeInTheDocument();
  });

  it("shows them when a search matches", async () => {
    tableData = {
      v_transactions_eur: [row("1"), row("2", { personal_amount: 0, creditor_name: "Fresh" })],
    };
    renderPage();
    await screen.findAllByText("Shop 1");
    await userEvent.type(screen.getByLabelText("Search by merchant or note"), "Fresh");
    expect(screen.getAllByRole("heading", { name: "Paid for others" }).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Fresh").length).toBeGreaterThan(0);
  });

  // Polish 1 #1: opening a row in the section moved it to the main list, closing its sheet.
  it("opens a row in the section and keeps its sheet open", async () => {
    tableData = {
      v_transactions_eur: [row("1"), row("2", { personal_amount: 0 })],
    };
    renderPage();
    await screen.findAllByText("Shop 1");
    await userEvent.click(screen.getByRole("button", { name: "Show 1 charge paid for others" }));
    const [edit] = await screen.findAllByRole("button", { name: "Edit Shop 2" });
    await userEvent.click(edit!);
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  // Polish 1 #1, opposite state: a split set to 0 mid-edit stays put until the sheet closes.
  it("keeps a row in the main list while its sheet is open, then moves it", async () => {
    tableData = { v_transactions_eur: [row("1"), row("2")] };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderPage(client);
    const [edit] = await screen.findAllByRole("button", { name: "Edit Shop 2" });
    await userEvent.click(edit!);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    tableData = { v_transactions_eur: [row("1"), row("2", { personal_amount: 0 })] };
    await act(() => client.invalidateQueries({ queryKey: ["transactions"] }));
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /paid for others/ })).toBeNull();
    await userEvent.keyboard("{Escape}");
    expect(
      await screen.findByRole("button", { name: "Show 1 charge paid for others" }),
    ).toBeInTheDocument();
  });

  // Polish 3 #2: a failed reload hides the list, so it must not offer the section either.
  it("offers no paid-for-others toggle after the month fails to reload", async () => {
    tableData = { v_transactions_eur: [row("1"), row("2", { personal_amount: 0 })] };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderPage(client);
    expect(
      await screen.findByRole("button", { name: "Show 1 charge paid for others" }),
    ).toBeInTheDocument();
    failTable = "v_transactions_eur";
    try {
      await act(() => client.invalidateQueries({ queryKey: ["transactions"] }));
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: /paid for others/ })).toBeNull(),
      );
    } finally {
      failTable = null;
    }
  });

  // Polish 3 #1: the sheet's trigger is gone when its row moves list, so focus must land
  // somewhere useful, not on the page body.
  it("moves focus to the section toggle when the edited row moves into the collapsed section", async () => {
    tableData = { v_transactions_eur: [row("1"), row("2")] };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderPage(client);
    const [edit] = await screen.findAllByRole("button", { name: "Edit Shop 2" });
    await userEvent.click(edit!);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    tableData = { v_transactions_eur: [row("1"), row("2", { personal_amount: 0 })] };
    await act(() => client.invalidateQueries({ queryKey: ["transactions"] }));
    await userEvent.keyboard("{Escape}");
    const toggle = await screen.findByRole("button", { name: "Show 1 charge paid for others" });
    await waitFor(() => expect(document.activeElement).toBe(toggle));
  });

  it("moves focus to the row's new place when it leaves the section", async () => {
    tableData = { v_transactions_eur: [row("1"), row("2", { personal_amount: 0 })] };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderPage(client);
    await userEvent.click(
      await screen.findByRole("button", { name: "Show 1 charge paid for others" }),
    );
    const [edit] = await screen.findAllByRole("button", { name: "Edit Shop 2" });
    await userEvent.click(edit!);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    tableData = { v_transactions_eur: [row("1"), row("2", { personal_amount: 4 })] };
    await act(() => client.invalidateQueries({ queryKey: ["transactions"] }));
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(
        document.activeElement?.closest("[data-entry-ref]")?.getAttribute("data-entry-ref"),
      ).toBe("2"),
    );
  });

  // Polish 5 #9: jsdom renders nothing, so the tests above only ever take the fallbacks
  // (first copy). These make one copy "on screen" to cover the pick itself.
  // fails_when=focus goes to the hidden copy of the moved row, or the hidden heading
  describe("with only one copy on screen", () => {
    let onScreen: "phone" | "desktop" = "phone";
    let rects: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
      rects = vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (
        this: Element,
      ) {
        const phone = this.closest("li") != null || this.id === "paid-for-others-phone";
        return (phone === (onScreen === "phone") ? [{}] : []) as unknown as DOMRectList;
      });
    });
    afterEach(() => {
      rects.mockRestore();
      onScreen = "phone";
    });

    // The phone card comes first in the page, so the desktop copy is the one to pick.
    it("focuses the moved row's desktop copy", async () => {
      onScreen = "desktop";
      tableData = { v_transactions_eur: [row("1"), row("2", { personal_amount: 0 })] };
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      renderPage(client);
      await userEvent.click(
        await screen.findByRole("button", { name: "Show 1 charge paid for others" }),
      );
      const [edit] = await screen.findAllByRole("button", { name: "Edit Shop 2" });
      await userEvent.click(edit!);
      expect(await screen.findByRole("dialog")).toBeInTheDocument();
      tableData = { v_transactions_eur: [row("1"), row("2", { personal_amount: 4 })] };
      await act(() => client.invalidateQueries({ queryKey: ["transactions"] }));
      await userEvent.keyboard("{Escape}");
      await waitFor(() =>
        expect(document.activeElement?.closest("[data-entry-ref]")?.tagName).toBe("TR"),
      );
    });

    it("focuses the phone section's heading when shown", async () => {
      tableData = { v_transactions_eur: [row("1"), row("2", { personal_amount: 0 })] };
      renderPage();
      await userEvent.click(
        await screen.findByRole("button", { name: "Show 1 charge paid for others" }),
      );
      await waitFor(() => expect(document.activeElement?.id).toBe("paid-for-others-phone"));
    });
  });

  // Polish 3 #5: on desktop the section lives in the same table, under its own heading row.
  it("adds a heading row and the rows to the desktop table when shown", async () => {
    tableData = { v_transactions_eur: [row("1"), row("2", { personal_amount: 0 })] };
    renderPage();
    await screen.findAllByText("Shop 1");
    const table = screen.getByRole("table");
    expect(within(table).queryByText("Shop 2")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Show 1 charge paid for others" }));
    expect(within(table).getByRole("heading", { name: "Paid for others" })).toBeInTheDocument();
    expect(within(table).getByText("Shop 2")).toBeInTheDocument();
  });

  // Polish 4 #1: a Worth it? link to a row later paid entirely for others asked "€0.00" and left
  // the row hidden in the collapsed section.
  describe("a Worth it? link", () => {
    const eligible = { category: "Dine Out", amount: 40, created_at: "2026-01-01T00:00:00Z" };
    afterEach(() => window.history.replaceState(null, "", "/"));

    it("to a row paid for others asks nothing and opens the section on it", async () => {
      Element.prototype.scrollIntoView = vi.fn();
      window.history.replaceState(null, "", "/transactions?highlight=2");
      tableData = {
        v_transactions_eur: [row("1"), row("2", { ...eligible, personal_amount: 0 })],
      };
      renderPage();
      expect(
        await screen.findByRole("button", { name: /Hide 1 (charge )?paid for others/ }),
      ).toBeInTheDocument();
      expect(within(screen.getByRole("table")).getByText("Shop 2")).toBeInTheDocument();
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    // Polish 5 #1: querySelector took the first copy of the row, the hidden desktop one on phone.
    // fails_when=the link scrolls to a copy of the row that isn't rendered
    it("scrolls to the copy of the row that is on screen", async () => {
      const scroll = vi.fn();
      Element.prototype.scrollIntoView = scroll;
      const rects = vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (
        this: Element,
      ) {
        return (this.tagName === "LI" ? [{}] : []) as unknown as DOMRectList;
      });
      window.history.replaceState(null, "", "/transactions?highlight=2");
      tableData = { v_transactions_eur: [row("1"), row("2", { ...eligible, personal_amount: 0 })] };
      renderPage();
      await waitFor(() => expect(scroll).toHaveBeenCalled());
      expect(scroll.mock.contexts.map((el) => (el as Element).tagName)).toEqual(["LI"]);
      rects.mockRestore();
    });

    // Polish 5 re-audit: the router's scroll restoration jumps to the top just after render,
    // cancelling a scroll made right away. fails_when=the link scrolls as soon as the row renders
    it("scrolls only after the page has settled, not as the row renders", async () => {
      const scroll = vi.fn();
      Element.prototype.scrollIntoView = scroll;
      const rects = vi
        .spyOn(Element.prototype, "getClientRects")
        .mockImplementation(() => [{}] as unknown as DOMRectList);
      window.history.replaceState(null, "", "/transactions?highlight=2");
      tableData = { v_transactions_eur: [row("1"), row("2", { personal_amount: 0 })] };
      renderPage();
      await screen.findAllByText("Shop 2");
      expect(scroll).not.toHaveBeenCalled();
      await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
      rects.mockRestore();
    });

    it("to a split row asks about my share", async () => {
      Element.prototype.scrollIntoView = vi.fn();
      window.history.replaceState(null, "", "/transactions?highlight=2");
      tableData = {
        v_transactions_eur: [row("1"), row("2", { ...eligible, personal_amount: 20 })],
      };
      renderPage();
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByText("€20.00")).toBeInTheDocument();
    });

    // Re-audit gap on polish 4 #1: in the link's first 3s, each toggle re-ran the link handling.
    // fails_when=Hide is undone at once, or Show reopens a closed spotlight
    it("lets Hide close the section it opened", async () => {
      Element.prototype.scrollIntoView = vi.fn();
      window.history.replaceState(null, "", "/transactions?highlight=2");
      tableData = {
        v_transactions_eur: [row("1"), row("2", { ...eligible, personal_amount: 0 })],
      };
      renderPage();
      await userEvent.click(
        await screen.findByRole("button", { name: "Hide 1 charge paid for others" }),
      );
      expect(
        await screen.findByRole("button", { name: "Show 1 charge paid for others" }),
      ).toBeInTheDocument();
      expect(screen.queryByText("Shop 2")).toBeNull();
    });

    it("doesn't reopen a closed spotlight when the section is shown", async () => {
      Element.prototype.scrollIntoView = vi.fn();
      window.history.replaceState(null, "", "/transactions?highlight=2");
      tableData = {
        v_transactions_eur: [
          row("1"),
          row("2", { ...eligible, personal_amount: 20 }),
          row("3", { personal_amount: 0 }),
        ],
      };
      renderPage();
      await screen.findByRole("dialog");
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await userEvent.click(screen.getByRole("button", { name: "Show 1 charge paid for others" }));
      await act(() => new Promise((r) => setTimeout(r, 50)));
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("shows no section when nothing was paid for others", async () => {
    tableData = { v_transactions_eur: [row("1", { personal_amount: 4 })] };
    renderPage();
    await screen.findAllByText("Shop 1");
    expect(screen.queryByRole("button", { name: /paid for others/ })).toBeNull();
  });
});

// polish-4 #5: after a type save the nav badge ("Subscriptions 1 to review") stayed stale until
// Subscriptions was opened. fails_when=a type save doesn't re-check subscriptions and refetch them
describe("Type save and subscriptions", () => {
  const bankRow = {
    entry_reference: "e1",
    account_uid: "a1",
    booking_date: new Date().toISOString().slice(0, 10),
    category: "Entertainment",
    transaction_type: "Subscription",
    creditor_name: "Streamflix",
    currency: "EUR",
    amount: 9.99,
    signed_amount_eur: -9.99,
    credit_debit_indicator: "DBIT",
    flow_type: "spend",
  };
  const saveType = async (client: QueryClient) => {
    rows["v_transactions_eur"] = [bankRow];
    renderPage(client);
    const [card] = await screen.findAllByRole("button", { name: /Streamflix/ });
    await userEvent.click(card!);
    const sheet = await screen.findByRole("dialog");
    await userEvent.click(within(sheet).getByRole("button", { name: /Change type/ }));
    await userEvent.click(await screen.findByRole("button", { name: "One-time" }));
  };
  afterEach(() => invoke.mockReset());

  it("re-checks subscriptions, then refetches the recurring streams", async () => {
    const order: Array<string> = [];
    invoke.mockImplementation(async (fn: string) => {
      order.push(`invoke ${fn}`);
      return { data: { streams: 1 }, error: null };
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const spy = vi.spyOn(client, "invalidateQueries").mockImplementation(async (f) => {
      if (JSON.stringify(f?.queryKey) === JSON.stringify(["recurring_streams"]))
        order.push("refetch recurring_streams");
    });
    await saveType(client);
    await waitFor(() =>
      expect(order).toEqual(["invoke refresh-recurring", "refetch recurring_streams"]),
    );
    spy.mockRestore();
  });

  it("doesn't re-check when the type save fails", async () => {
    failTable = "transactions";
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    try {
      await saveType(client);
      await new Promise((r) => setTimeout(r, 50));
      expect(invoke).not.toHaveBeenCalled();
    } finally {
      failTable = null;
    }
  });

  it("still refetches when the re-check is rate limited (429)", async () => {
    invoke.mockResolvedValue({ data: null, error: { context: { status: 429 } } });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const spy = vi.spyOn(client, "invalidateQueries");
    await saveType(client);
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ["recurring_streams"] }));
  });

  // polish-5 E3: a 429 (server allows one re-check per 5 s) was never retried, so the nav badge
  // stayed stale. fails_when=no second re-check after the window, a ran/failed check is retried,
  // or a retry fires after the page closed
  describe("re-check after a rate limit", () => {
    afterEach(() => vi.useRealTimers());
    const LIMITED = { data: null, error: { context: { status: 429 } } };
    // Save with real timers, then switch to fake ones before the first answer comes back.
    const saveThenAnswer = async (first: unknown) => {
      let answer!: () => void;
      invoke.mockImplementationOnce(() => new Promise((res) => (answer = () => res(first))));
      invoke.mockResolvedValue({ data: { streams: 1 }, error: null });
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const spy = vi.spyOn(client, "invalidateQueries");
      await saveType(client);
      await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
      vi.useFakeTimers();
      return { spy, answer };
    };
    const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    const recurringRefetches = (spy: { mock: { calls: Array<Array<unknown>> } }) =>
      spy.mock.calls.filter(
        ([f]) =>
          JSON.stringify((f as { queryKey?: unknown })?.queryKey) === '["recurring_streams"]',
      ).length;

    it("retries once after 5 s, then refetches the recurring streams", async () => {
      const { spy, answer } = await saveThenAnswer(LIMITED);
      answer();
      await advance(4_900);
      expect(invoke).toHaveBeenCalledTimes(1);
      const before = recurringRefetches(spy);
      await advance(200);
      expect(invoke).toHaveBeenCalledTimes(2);
      expect(recurringRefetches(spy)).toBe(before + 1);
      await advance(10_000);
      expect(invoke).toHaveBeenCalledTimes(2);
    });

    it("stops after one retry, even when the retry is rate limited too", async () => {
      const { answer } = await saveThenAnswer(LIMITED);
      invoke.mockResolvedValue(LIMITED);
      answer();
      await advance(5_100);
      expect(invoke).toHaveBeenCalledTimes(2);
      await advance(30_000);
      expect(invoke).toHaveBeenCalledTimes(2);
    });

    it("doesn't retry a check that ran", async () => {
      const { answer } = await saveThenAnswer({ data: { streams: 1 }, error: null });
      answer();
      await advance(10_000);
      expect(invoke).toHaveBeenCalledTimes(1);
    });

    it("doesn't retry a check that failed for another reason", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const { answer } = await saveThenAnswer({ data: null, error: new Error("Load failed") });
      answer();
      await advance(10_000);
      expect(invoke).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    });

    it("sends no retry once the page has closed", async () => {
      const { answer } = await saveThenAnswer(LIMITED);
      answer();
      await advance(100);
      cleanup();
      await advance(10_000);
      expect(invoke).toHaveBeenCalledTimes(1);
    });

    it("sends no retry when the page closes before the 429 comes back", async () => {
      await saveThenAnswer(LIMITED).then(({ answer }) => {
        cleanup();
        answer();
      });
      await advance(10_000);
      expect(invoke).toHaveBeenCalledTimes(1);
    });
  });
});

// Native feel batch 5: switching month used to drop the list to skeletons, then fill it.
// fails_when=the list empties or stays tappable while the next month loads
describe("Month switch while the next month loads", () => {
  it("keeps this month's rows on screen, dimmed and not tappable", async () => {
    const today = new Date().toISOString().slice(0, 10);
    rows["v_transactions_eur"] = [
      {
        account_uid: "a",
        booking_date: today,
        category: "Travel",
        currency: "EUR",
        amount: 10,
        signed_amount_eur: -10,
        credit_debit_indicator: "DBIT",
        flow_type: "spend",
        entry_reference: "1",
        creditor_name: "Hotel Alpha",
      },
    ];
    renderPage();
    const row = (await screen.findAllByText("Hotel Alpha"))[0]!;
    expect(row.closest("[aria-busy]")).toBeNull();
    hangTable = "v_transactions_eur";
    await userEvent.click(screen.getAllByRole("button", { name: "Previous month" })[0]!);
    const stale = (await screen.findAllByText("Hotel Alpha"))[0]!.closest("[aria-busy]");
    hangTable = null;
    expect(stale).toHaveClass("opacity-50", "pointer-events-none");
  });
});

// protects=the Activity sheet asks "Is this a subscription?" for a charge of an unsure stream
// and answers through stream_action; fails_when=the question is missing, asked for another
// merchant, or Yes doesn't confirm the stream
describe("Is this a subscription? on Activity", () => {
  const today = new Date().toISOString().slice(0, 10);
  const charge = (ref: string, name: string) => ({
    entry_reference: ref,
    account_uid: "a1",
    booking_date: today,
    category: "Health",
    creditor_name: name,
    currency: "EUR",
    amount: 39,
    signed_amount_eur: -39,
    credit_debit_indicator: "DBIT",
    flow_type: "spend",
    transaction_type: "One-time",
  });

  beforeEach(() => {
    rpcCalls.length = 0;
    rows["v_transactions_eur"] = [charge("y1", "Yoga Studio"), charge("g1", "Gym Other")];
    rows["transactions"] = [
      {
        account_uid: "a1",
        entry_reference: "y1",
        merchant_key: "yoga studio",
        transaction_type_source: null,
      },
      {
        account_uid: "a1",
        entry_reference: "g1",
        merchant_key: "gym other",
        transaction_type_source: null,
      },
    ];
    rows["recurring_streams"] = [
      {
        id: "st-1",
        merchant_key: "yoga studio",
        account_uid: "a1",
        display_name: "Yoga Studio",
        typical_amount: 39,
        first_charged: "2020-01-01",
        last_charged: today,
        next_expected: null,
        cadence: "monthly",
        detected_status: "suggested",
        user_status: null,
        prev_user_status: null,
        cancelled_on: null,
      },
    ];
  });

  it("asks only for the unsure stream's charge, and Yes confirms it", async () => {
    renderPage();
    await screen.findAllByText("Subscription?");
    // Phone cards and the desktop table both render here: every hint sits on the yoga charge.
    for (const hint of screen.getAllByText("Subscription?"))
      expect(hint.closest("li,tr")?.textContent).toContain("Yoga Studio");
    const [card] = await screen.findAllByRole("button", { name: /Yoga Studio/ });
    await userEvent.click(card!);
    const ask = await screen.findByRole("group", { name: "Is this a subscription?" });
    await userEvent.click(within(ask).getByRole("button", { name: "Yes" }));
    await waitFor(() =>
      expect(rpcCalls).toContainEqual([
        "stream_action",
        { p_stream: "st-1", p_action: "confirm", p_args: {} },
      ]),
    );
  });

  it("No dismisses the stream, Undo brings it back", async () => {
    renderPage();
    const [card] = await screen.findAllByRole("button", { name: /Yoga Studio/ });
    await userEvent.click(card!);
    const ask = await screen.findByRole("group", { name: "Is this a subscription?" });
    await userEvent.click(within(ask).getByRole("button", { name: "No" }));
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(
        rpcCalls
          .filter(([fn]) => fn === "stream_action")
          .map(([, a]) => (a as { p_action: string }).p_action),
      ).toEqual(["dismiss", "undismiss"]),
    );
  });
});

// Money a bank sent without saying where it came from: left out of income until it is explained.
describe("Money not counted yet on Activity", () => {
  const credit = (over: Record<string, unknown> = {}) => ({
    account_uid: "tr",
    entry_reference: "c1",
    booking_date: "2026-03-02",
    currency: "EUR",
    amount: 80,
    amount_eur: 80,
    pending: false,
    state: "waiting",
    question_due: true,
    credit_answer: null,
    csv_says: null,
    csv_corrected: false,
    income_kind: null,
    last_csv_date: null,
    after_last_csv: null,
    ...over,
  });
  const show = (...credits: Array<Record<string, unknown>>) => {
    rows["accounts"] = [
      { uid: "tr", label: null, currency: "EUR", bank_name: "Trade Republic" },
      { uid: "other", label: null, currency: "EUR", bank_name: "Revolut" },
    ];
    rows["v_unexplained_credits"] = credits;
    renderPage();
  };
  const open = async (name: RegExp) =>
    userEvent.click(await screen.findByRole("button", { name, expanded: false }));
  const click = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));
  const answers = () => rpcCalls.filter(([fn]) => fn === "answer_credits").map(([, args]) => args);

  beforeEach(() => {
    rpcCalls.length = 0;
    toastSuccess.mockClear();
    toastError.mockClear();
  });
  afterEach(() => {
    searchParams = {};
    failRpc.clear();
    failTable = null;
    rpcResult = { data: [], error: null };
  });

  it("asks about a payment and saves the answer", async () => {
    show(credit());
    await open(/To review \(1\)/);
    await click("Answer by hand");
    await click("Interest");
    await waitFor(() =>
      expect(answers()).toEqual([
        { p_rows: [{ account_uid: "tr", entry_reference: "c1" }], p_answer: "interest" },
      ]),
    );
  });

  it("lets several payments share one answer, only the ones picked", async () => {
    show(
      credit(),
      credit({ entry_reference: "c2", amount: 45, booking_date: "2026-02-10" }),
      credit({ entry_reference: "c3", amount: 20, booking_date: "2026-01-15" }),
    );
    await open(/To review \(3\)/);
    await click("Answer by hand");
    const answer = () => screen.getByRole("button", { name: "Salary" }) as HTMLButtonElement;
    expect(answer().disabled).toBe(true);
    await userEvent.click(screen.getByRole("checkbox", { name: /€80.00/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /€20.00/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /€45.00/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /€45.00/ }));
    expect(screen.getByText(/2 picked/)).toBeTruthy();
    await userEvent.click(answer());
    await waitFor(() =>
      expect(answers()).toEqual([
        {
          p_rows: [
            { account_uid: "tr", entry_reference: "c1" },
            { account_uid: "tr", entry_reference: "c3" },
          ],
          p_answer: "salary",
        },
      ]),
    );
  });

  const interest = { state: "answered", question_due: false, credit_answer: "interest" };

  it("lists an answer already given, outside the count, and changes it", async () => {
    show(credit(interest));
    await open(/^Your answers/);
    expect(screen.queryByText(/To review/)).toBeNull();
    const row = within(screen.getByRole("listitem", { name: /€80.00/ }));
    expect(row.getByText(/Interest/)).toBeTruthy();
    await click("Change");
    await click("My own money");
    await waitFor(() =>
      expect(answers()).toEqual([
        { p_rows: [{ account_uid: "tr", entry_reference: "c1" }], p_answer: "own_money" },
      ]),
    );
  });

  it("clears an answer, so the question comes back", async () => {
    show(credit(interest));
    await open(/^Your answers/);
    await click("Clear");
    await waitFor(() =>
      expect(answers()).toEqual([
        { p_rows: [{ account_uid: "tr", entry_reference: "c1" }], p_answer: null },
      ]),
    );
  });

  it("lists a payment that is too new or not booked yet, without asking about it", async () => {
    show(
      credit({ question_due: false }),
      credit({ entry_reference: "c2", amount: 45, pending: true }),
    );
    await open(/^Money not counted yet/);
    expect(screen.getByText(/too new to ask about/i)).toBeTruthy();
    expect(screen.getByText("€80.00")).toBeTruthy();
    expect(screen.getByText("€45.00")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Answer by hand" })).toBeNull();
  });

  it("opens the card from a link, asking for it in the address", async () => {
    searchParams = { ...parseTransactionsSearch({ review: true }) };
    show(credit());
    expect(await screen.findByRole("button", { name: "Answer by hand" })).toBeTruthy();
  });

  it("says so when the payments can't be loaded", async () => {
    failTable = "v_unexplained_credits";
    show();
    expect(await screen.findByText(/List may be incomplete/)).toBeTruthy();
  });

  it("says so when an answer isn't saved", async () => {
    rpcResult = { data: null, error: { message: "Payment not found" } };
    show(credit());
    await open(/To review \(1\)/);
    await click("Answer by hand");
    await click("Interest");
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        expect.stringContaining("Couldn't save. List refreshed."),
        expect.anything(),
      ),
    );
  });

  const owes = (person: string, amount: number) => ({
    group_name: "Trip",
    person,
    balance: -amount,
    currency: "EUR",
    is_me: false,
    updated_at: "2026-03-01T00:00:00Z",
    basis: "api",
  });
  const paybacks = () =>
    rpcCalls.filter(([fn]) => fn === "record_payback" || fn === "undo_payback");

  it("records a payment as someone paying you back", async () => {
    rows["splitwise_balances"] = [owes("Anna", 30), owes("Ben", 12)];
    rpcResult = { data: { settled: [], left_eur: null, linked: false }, error: null };
    show(credit());
    await open(/To review \(1\)/);
    await click("Answer by hand");
    await click("Payback");
    await userEvent.selectOptions(await screen.findByLabelText(/Who paid you €80.00/), "Ben");
    await click("Confirm");
    await waitFor(() =>
      expect(paybacks()).toEqual([
        ["record_payback", { p_account: "tr", p_ref: "c1", p_contact: "Ben", p_remember: true }],
      ]),
    );
    expect(toastSuccess).toHaveBeenCalledWith(
      "Marked as Ben paying you back. Say where it goes in Money to place, on Who owes you.",
      // The name "Undo payback" in the list uses to take this message away.
      expect.objectContaining({ id: "payback:tr|c1" }),
    );
  });

  it("records it once on a double click, and undoes it once", async () => {
    rows["splitwise_balances"] = [owes("Ben", 12)];
    rpcResult = { data: { settled: [], left_eur: null, linked: false }, error: null };
    show(credit());
    await open(/To review \(1\)/);
    await click("Answer by hand");
    await click("Payback");
    await userEvent.selectOptions(await screen.findByLabelText(/Who paid you €80.00/), "Ben");
    const confirm = screen.getByRole("button", { name: "Confirm" });
    act(() => {
      confirm.click();
      confirm.click();
    });
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 100));
    expect(paybacks()).toHaveLength(1);

    // Its Undo too: the message stays a moment after the click.
    const { action } = toastSuccess.mock.calls[0]![1];
    action.onClick();
    action.onClick();
    await waitFor(() => expect(paybacks()).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 100));
    expect(paybacks()).toHaveLength(2);
  });

  it("offers Payback for one payment at a time", async () => {
    rows["splitwise_balances"] = [owes("Anna", 30)];
    show(credit(), credit({ entry_reference: "c2", amount: 45 }));
    await open(/To review \(2\)/);
    await click("Answer by hand");
    await userEvent.click(screen.getByRole("checkbox", { name: /€80.00/ }));
    await click("Payback");
    expect(await screen.findByLabelText(/Who paid you €80.00/)).toBeTruthy();
    await userEvent.click(screen.getByRole("checkbox", { name: /€45.00/ }));
    const payback = screen.getByRole("button", { name: "Payback" }) as HTMLButtonElement;
    expect(payback.disabled).toBe(true);
    expect(screen.queryByLabelText(/Who paid you/)).toBeNull();
    expect(screen.getByText(/Payback takes one payment at a time/)).toBeTruthy();
  });

  it("says so when nobody owes you, so there is no payback to record", async () => {
    show(credit());
    await open(/To review \(1\)/);
    await click("Answer by hand");
    await click("Payback");
    expect(await screen.findByText(/Nobody owes you anything/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
  });

  it("says so when who owes you can't be loaded", async () => {
    failTable = "splitwise_balances";
    show(credit());
    await open(/To review \(1\)/);
    await click("Answer by hand");
    await click("Payback");
    expect(await screen.findByText(/Couldn't load who owes you/)).toBeTruthy();
    expect(screen.queryByText(/Nobody owes you/)).toBeNull();
  });

  it("takes a payback back from the message, keeping a contact it didn't link", async () => {
    rows["splitwise_balances"] = [owes("Anna", 30)];
    rpcResult = { data: { settled: [], left_eur: null, linked: false }, error: null };
    show(credit());
    await open(/To review \(1\)/);
    await click("Answer by hand");
    await click("Payback");
    await userEvent.selectOptions(await screen.findByLabelText(/Who paid you/), "Anna");
    await click("Confirm");
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    toastSuccess.mock.calls[0]![1].action.onClick();
    await waitFor(() =>
      expect(paybacks().at(-1)).toEqual([
        "undo_payback",
        { p_account: "tr", p_ref: "c1", p_forget: false },
      ]),
    );
  });

  it("turns an answer into a payback: takes the answer back first", async () => {
    rows["splitwise_balances"] = [owes("Anna", 30)];
    rpcResult = { data: { settled: [], left_eur: null, linked: false }, error: null };
    show(credit({ state: "answered", question_due: false, credit_answer: "own_money" }));
    await open(/^Your answers/);
    await click("Change");
    await click("Payback");
    await userEvent.selectOptions(await screen.findByLabelText(/Who paid you €80.00/), "Anna");
    await click("Confirm");
    await waitFor(() => expect(paybacks()).toHaveLength(1));
    expect(rpcCalls.map(([fn]) => fn).filter((fn) => /answer|payback/.test(fn))).toEqual([
      "answer_credits",
      "record_payback",
    ]);
    expect(answers()[0]).toEqual({
      p_rows: [{ account_uid: "tr", entry_reference: "c1" }],
      p_answer: null,
    });
  });

  it("puts the answer back when the payback can't be recorded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    rows["splitwise_balances"] = [owes("Anna", 30)];
    failRpc.add("record_payback");
    show(credit({ state: "answered", question_due: false, credit_answer: "own_money" }));
    await open(/^Your answers/);
    await click("Change");
    await click("Payback");
    await userEvent.selectOptions(await screen.findByLabelText(/Who paid you/), "Anna");
    await click("Confirm");
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(answers().map((a) => (a as { p_answer: unknown }).p_answer)).toEqual([
      null,
      "own_money",
    ]);
    expect(toastError.mock.calls[0]![0]).toBe("Couldn't save");
  });

  it("brings the earlier answer back when the payback is undone", async () => {
    rows["splitwise_balances"] = [owes("Anna", 30)];
    rpcResult = { data: { settled: [], left_eur: null, linked: false }, error: null };
    show(credit({ state: "answered", question_due: false, credit_answer: "own_money" }));
    await open(/^Your answers/);
    await click("Change");
    await click("Payback");
    await userEvent.selectOptions(await screen.findByLabelText(/Who paid you/), "Anna");
    await click("Confirm");
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    toastSuccess.mock.calls[0]![1].action.onClick();
    await waitFor(() => expect(answers()).toHaveLength(2));
    expect(answers()[1]).toMatchObject({ p_answer: "own_money" });
    expect(paybacks()).toHaveLength(2);
  });

  // Asks first: the button lists what changes, and the second press undoes it.
  const undoPayback = async () => {
    await click("Undo payback");
    expect(await screen.findByRole("list", { name: "What changes" })).toBeTruthy();
    expect(paybacks()).toEqual([]);
    await click("Undo payback");
  };

  it("undoes a payback once, however often the button is pressed before the list reloads", async () => {
    show(credit({ state: "payback", question_due: false }));
    await open(/^Your answers/);
    // The list reloads with the row still in it, as a slow reload leaves it on screen.
    await undoPayback();
    await waitFor(() => expect(paybacks()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    await click("Undo payback");
    expect(paybacks()).toHaveLength(1);
  });

  it("takes the message's Undo away once the payback is undone in the list", async () => {
    show(credit({ state: "payback", question_due: false }));
    await open(/^Your answers/);
    await undoPayback();
    await waitFor(() => expect(toastDismiss).toHaveBeenCalledWith("payback:tr|c1"));
  });

  it("keeps the message's Undo when the payback couldn't be undone", async () => {
    show(credit({ state: "payback", question_due: false }));
    await open(/^Your answers/);
    failRpc.add("undo_payback");
    await undoPayback();
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(toastDismiss).not.toHaveBeenCalled();
    expect(
      (screen.getByRole("button", { name: "Undo payback" }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it("shows a recorded payback, and undoes it", async () => {
    show(credit({ state: "payback", question_due: false }));
    await open(/^Your answers/);
    const row = screen.getByRole("listitem", { name: /€80.00/ });
    expect(row).toHaveTextContent("Payback");
    expect(within(row).queryByRole("button", { name: "Change" })).toBeNull();
    await undoPayback();
    await waitFor(() =>
      expect(paybacks()).toEqual([
        ["undo_payback", { p_account: "tr", p_ref: "c1", p_forget: false }],
      ]),
    );
  });

  it.each([
    ["sold_investment", "a sale"],
    ["own_money", "your own money"],
    ["interest", "interest"],
    ["dividend", "a dividend"],
    ["reward", "a reward"],
  ])("says when the CSV calls a payback %s, and changes nothing", async (says, words) => {
    show(credit({ state: "payback", question_due: false, csv_says: says }));
    await open(/^Your answers/);
    expect(screen.getByRole("listitem", { name: /€80.00/ })).toHaveTextContent(
      `The CSV says this was ${words}. Nothing was changed.`,
    );
    expect(answers()).toEqual([]);
    expect(paybacks()).toEqual([]);
  });

  it.each(["other_income", "deposit", null])(
    "says nothing when the CSV doesn't contradict a payback (%s)",
    async (says) => {
      show(credit({ state: "payback", question_due: false, csv_says: says }));
      await open(/^Your answers/);
      expect(screen.queryByText(/The CSV says/)).toBeNull();
    },
  );

  it("says when a CSV corrected an answer, and puts the answer back", async () => {
    show(
      credit({
        state: "csv",
        question_due: false,
        credit_answer: "interest",
        csv_says: "sold_investment",
        csv_corrected: true,
      }),
    );
    await open(/^Your answers/);
    const row = screen.getByRole("listitem", { name: /€80.00/ });
    expect(row).toHaveTextContent("The CSV says this was a sale. You said Interest.");
    await click("Put my answer back");
    await waitFor(() => expect(answers()).toMatchObject([{ p_answer: "interest" }]));
  });

  it("shows no card for a payment only the CSV explained", async () => {
    show(credit({ state: "csv", question_due: false, csv_says: "sold_investment" }));
    await waitFor(() =>
      expect(selects.some((s) => s.table === "v_unexplained_credits")).toBe(true),
    );
    await act(async () => {});
    expect(screen.queryByRole("button", { name: /Your answers|not counted yet/ })).toBeNull();
  });

  it("asks for a newer file when a payment came after the last import", async () => {
    show(credit({ last_csv_date: "2026-04-01", after_last_csv: true }));
    await open(/To review \(1\)/);
    expect(screen.getByText(/Your last import ends on/)).toHaveTextContent(
      /Your last import ends on .*Apr.* Import a newer file\./,
    );
  });

  it("asks for no newer file when the last import already covers the payment", async () => {
    show(credit({ last_csv_date: "2026-06-01", after_last_csv: false }));
    await open(/To review \(1\)/);
    expect(screen.queryByText(/Your last import ends on/)).toBeNull();
  });

  it("names the account each payment arrived in", async () => {
    show(credit(), credit({ account_uid: "other", entry_reference: "c2", amount: 30 }));
    await open(/To review \(2\)/);
    const rowsShown = screen.getAllByRole("listitem");
    expect(rowsShown.find((r) => /€80.00/.test(r.textContent!))).toHaveTextContent(
      "Trade Republic",
    );
    expect(rowsShown.find((r) => /€30.00/.test(r.textContent!))).toHaveTextContent("Revolut");
  });

  it("reminds you that a sale still sits in your net worth until you import it", async () => {
    show(credit({ state: "answered", question_due: false, credit_answer: "sold_investment" }));
    await open(/^Your answers/);
    expect(screen.getByRole("listitem", { name: /€80.00/ })).toHaveTextContent(
      "Your net worth is too high until you import the CSV with this sale.",
    );
  });

  it("offers the CSV before answering by hand, and opens on Trade Republic", async () => {
    show(credit());
    await open(/To review \(1\)/);
    const importCsv = await screen.findByRole("button", { name: "Import CSV" });
    await waitFor(() => expect(importCsv).toBeEnabled());
    const byHand = screen.getByRole("button", { name: "Answer by hand" });
    expect(importCsv.compareDocumentPosition(byHand)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    fireEvent.click(importCsv);
    expect(await screen.findByRole("dialog", { name: /Trade Republic/ })).toBeInTheDocument();
  });

  it("offers no CSV for a bank whose file can't explain the payment", async () => {
    show(credit({ account_uid: "other" }));
    await open(/To review \(1\)/);
    expect(screen.getByRole("button", { name: "Answer by hand" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Import CSV" })).toBeNull();
  });

  it("doesn't open an import that can't tell which trades you already have", async () => {
    failTable = "holding_trades";
    show(credit());
    await open(/To review \(1\)/);
    expect(
      await screen.findByText("Couldn't load your saved trades, so a CSV can't be imported now."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import CSV" })).toBeDisabled();
  });

  it("closes the payback form once it is saved, instead of moving to the next payment", async () => {
    rows["splitwise_balances"] = [owes("Anna", 30)];
    rpcResult = { data: { settled: [], left_eur: null, linked: false }, error: null };
    const next = credit({ entry_reference: "c2", amount: 45, amount_eur: 45 });
    show(credit(), next);
    await open(/To review \(2\)/);
    await click("Answer by hand");
    await userEvent.click(screen.getByRole("checkbox", { name: /€80.00/ }));
    await click("Payback");
    await userEvent.selectOptions(await screen.findByLabelText(/Who paid you €80.00/), "Anna");
    rows["v_unexplained_credits"] = [next];
    await click("Confirm");
    await screen.findByRole("button", { name: /To review \(1\)/ });
    expect(screen.queryByLabelText(/Who paid you/)).toBeNull();
  });

  it("keeps the payback form closed when Undo brings the payment back", async () => {
    rows["splitwise_balances"] = [owes("Anna", 30)];
    rpcResult = { data: { settled: [], left_eur: null, linked: false }, error: null };
    const first = credit();
    const next = credit({ entry_reference: "c2", amount: 45, amount_eur: 45 });
    show(first, next);
    await open(/To review \(2\)/);
    await click("Answer by hand");
    await userEvent.click(screen.getByRole("checkbox", { name: /€80.00/ }));
    await click("Payback");
    await userEvent.selectOptions(await screen.findByLabelText(/Who paid you €80.00/), "Anna");
    rows["v_unexplained_credits"] = [next];
    await click("Confirm");
    await screen.findByRole("button", { name: /To review \(1\)/ });
    rows["v_unexplained_credits"] = [first, next];
    toastSuccess.mock.calls[0]![1].action.onClick();
    await screen.findByRole("button", { name: /To review \(2\)/ });
    expect(screen.queryByLabelText(/Who paid you/)).toBeNull();
  });

  // A payment answered and then cleared is a new question: nothing said before may still apply to it.
  const second = credit({ entry_reference: "c2", amount: 45, amount_eur: 45 });
  const third = credit({ entry_reference: "c3", amount: 20, amount_eur: 20 });
  const box = (name: RegExp) => screen.getByRole("checkbox", { name }) as HTMLInputElement;
  const clearFirst = async () => {
    rows["v_unexplained_credits"] = [credit(), second, third];
    await click("Clear");
    await screen.findByRole("button", { name: /To review \(3\)/ });
  };

  it("brings a cleared answer back unticked, and keeps the other ticks", async () => {
    show(credit(), second, third);
    await open(/To review \(3\)/);
    await click("Answer by hand");
    await userEvent.click(box(/€80.00/));
    rows["v_unexplained_credits"] = [credit(interest), second, third];
    await click("Salary");
    await screen.findByRole("button", { name: /To review \(2\)/ });
    await userEvent.click(box(/€45.00/));
    await clearFirst();
    expect(box(/€80.00/).checked).toBe(false);
    expect(box(/€45.00/).checked).toBe(true);
    expect(screen.getByText(/1 picked/)).toBeTruthy();
  });

  it("keeps the ticks when an answer isn't saved", async () => {
    show(credit(), second, third);
    await open(/To review \(3\)/);
    await click("Answer by hand");
    await userEvent.click(box(/€80.00/));
    failRpc.add("answer_credits");
    await click("Salary");
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(box(/€80.00/).checked).toBe(true);
  });

  it("doesn't reopen the payback form of a payment answered another way, then cleared", async () => {
    rows["splitwise_balances"] = [owes("Anna", 30)];
    show(credit(), second, third);
    await open(/To review \(3\)/);
    await click("Answer by hand");
    await userEvent.click(box(/€80.00/));
    await click("Payback");
    await screen.findByLabelText(/Who paid you €80.00/);
    rows["v_unexplained_credits"] = [credit(interest), second, third];
    await click("Salary");
    await screen.findByRole("button", { name: /To review \(2\)/ });
    await clearFirst();
    if (!box(/€80.00/).checked) await userEvent.click(box(/€80.00/));
    expect(screen.getByText(/1 picked/)).toBeTruthy();
    expect(screen.queryByLabelText(/Who paid you/)).toBeNull();
  });

  it("closes the payback form without recording anything", async () => {
    rows["splitwise_balances"] = [owes("Anna", 30)];
    show(credit());
    await open(/To review \(1\)/);
    await click("Answer by hand");
    await click("Payback");
    await screen.findByRole("button", { name: "Confirm" });
    await click("Cancel");
    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
    expect(paybacks()).toEqual([]);
  });

  it("asks about a waiting payment once, never again in the older groups", async () => {
    const saved = (entry_reference: string, creditor_name: string, flow_type: string) => ({
      account_uid: "tr",
      entry_reference,
      booking_date: "2026-03-02",
      category: "Transfer",
      creditor_name,
      merchant_key: creditor_name.toLowerCase(),
      currency: "EUR",
      amount: 80,
      credit_debit_indicator: "CRDT",
      flow_type,
      flow_source: "default",
    });
    rows["transactions"] = [
      saved("c1", "Waiting Payment", "uncounted"),
      saved("c9", "Older Question", "income"),
    ];
    show(credit());
    await open(/To review \(2\)/);
    expect(screen.getByText("Older Question")).toBeTruthy();
    expect(screen.queryByText("Waiting Payment")).toBeNull();
  });
});

// #274: the list showed a letter for a bank with no local logo file, though Accounts had its logo.
describe("Bank logo in the transaction list", () => {
  const logo = "https://enablebanking.com/brands/IT/TradeRepublic/";
  // Two accounts, so the list says which one each row came from.
  const show = (stored: string | null) => {
    rows["accounts"] = [
      { uid: "tr", label: null, currency: "EUR", bank_name: "Trade Republic", bank_logo: stored },
      { uid: "rev", label: null, currency: "EUR", bank_name: "Revolut", bank_logo: logo },
    ];
    rows["v_transactions_eur"] = [
      row("tr", { account_uid: "tr" }),
      row("rev", { account_uid: "rev" }),
    ];
    renderPage();
  };
  const badge = async (title: string) => (await screen.findAllByTitle(title))[0]!;

  it("shows the logo stored for the bank", async () => {
    show(logo);
    const img = within(await badge("Trade Republic EUR")).getByRole("img");
    expect(img).toHaveAttribute("src", logo);
  });

  it("keeps the local file for a bank that has one", async () => {
    show(logo);
    const img = within(await badge("Revolut EUR")).getByRole("img");
    expect(img).toHaveAttribute("src", "/banks/revolut.png");
  });

  it("falls back to the letter when no logo is stored", async () => {
    show(null);
    expect(await badge("Trade Republic EUR")).toHaveTextContent("T");
  });

  it("falls back to the letter when the logo fails to load", async () => {
    show(logo);
    fireEvent.error(within(await badge("Trade Republic EUR")).getByRole("img"));
    expect(await badge("Trade Republic EUR")).toHaveTextContent("T");
  });
});
