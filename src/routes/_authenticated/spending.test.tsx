import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const worthItBounds: Array<[string, string]> = [];
// "column<value" filters other than the month bounds, per v_transactions_eur read.
const txLt: Array<string> = [];
let failTable: string | null = null;
// v_spend_by_category_monthly rows by month ("2026-10-01").
let spendByMonth: Record<string, Array<{ category: string | null; spend_eur: number }>> = {};
// v_transactions_eur rows answered "not worth it".
let regretRows: Array<Record<string, unknown>> = [];
// Uncategorized rows the sync added in the last 30 minutes (the limit(1) query).
let sortingRows: Array<Record<string, unknown>> = [];
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => {
      const filters: Record<string, string> = {};
      const q: Record<string, unknown> = {};
      for (const m of ["select", "order", "is"]) q[m] = () => q;
      q["eq"] = (c: string, v: string) => (c === "month" && (filters["month"] = v), q);
      q["gte"] = (_c: string, v: string) => ((filters["gte"] = v), q);
      q["lt"] = (c: string, v: string) => (
        c === "booking_date" ? (filters["lt"] = v) : txLt.push(`${c}<${v}`),
        q
      );
      q["limit"] = () => ((filters["limit"] = "1"), q);
      q["then"] = (resolve: (v: unknown) => void) => {
        if (filters["limit"]) return resolve({ data: sortingRows, error: null });
        if (table === "v_transactions_eur") {
          worthItBounds.push([filters["gte"] ?? "", filters["lt"] ?? ""]);
        }
        resolve(
          table === failTable
            ? { data: null, error: { message: "boom" } }
            : {
                data:
                  table === "v_spend_by_category_monthly"
                    ? (spendByMonth[filters["month"] ?? ""] ?? [])
                    : table === "v_transactions_eur"
                      ? regretRows
                      : [],
                error: null,
              },
        );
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
    resetScroll,
    className,
  }: {
    children: React.ReactNode;
    className?: string;
    to?: string;
    hash?: string;
    search?: Record<string, string>;
    resetScroll?: boolean;
  }) => (
    <a
      href={
        search ? `/transactions?${new URLSearchParams(search).toString()}` : `${to}#${hash ?? ""}`
      }
      data-reset-scroll={String(resetScroll ?? true)}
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

import { Route } from "./spending";

const Page = Route.options.component as () => React.JSX.Element;
let search: { month?: string } = {};
vi.spyOn(Route, "useSearch").mockImplementation((() => search) as never);

describe("Spending page 'not worth it' section", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-10-20T12:00:00"));
  });
  afterEach(() => vi.useRealTimers());

  // protects=October's page never shows August's regretted purchases;
  // fails_when=the not-worth-it query is not limited to the selected month
  it("only asks for the selected month", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Page />
      </QueryClientProvider>,
    );
    await screen.findByText(/No spending recorded/);
    expect(worthItBounds).toContainEqual(["2026-10-01", "2026-11-01"]);
  });

  // Polish 5 #1: Cash flow's Spending row opens this page on its month (?month=YYYY-MM).
  it("opens on the month in the link", async () => {
    search = { month: "2026-08" };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Page />
      </QueryClientProvider>,
    );
    await screen.findByText(/No spending recorded/);
    expect(worthItBounds).toContainEqual(["2026-08-01", "2026-09-01"]);
    search = {};
  });
});

describe("Spending page when the 'not worth it' answers fail to load", () => {
  // protects=a failed check-in query is reported, not mistaken for "nothing regretted";
  // fails_when=the page ignores the error state of that query
  it("shows an error", async () => {
    failTable = "v_transactions_eur";
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <Page />
      </QueryClientProvider>,
    );
    expect((await screen.findByRole("alert")).textContent).toContain("boom");
    failTable = null;
  });
});

// H128: a failed spending query showed "No spending recorded" under the error, as if the
// month had none.
describe("Spending page when spending fails to load", () => {
  it("shows the error and no empty state", async () => {
    failTable = "v_spend_by_category_monthly";
    try {
      render(
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <Page />
        </QueryClientProvider>,
      );
      expect((await screen.findByRole("alert")).textContent).toContain("boom");
      expect(screen.queryByText(/No spending recorded/)).toBeNull();
    } finally {
      failTable = null;
    }
  });
});

const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
    </QueryClientProvider>,
  );

// protects=the page answers "where did it go, and is that normal?" once per number;
// fails_when=the total or shares repeat, rows are dead ends, or the comparison reads the wrong way
describe("Spending page breakdown", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-11-10T12:00:00"));
  });
  afterEach(() => {
    vi.useRealTimers();
    spendByMonth = {};
  });

  const october = [
    { category: "Housing", spend_eur: 800 },
    { category: null, spend_eur: 200 },
  ];

  it("shows each category once, with its share, and no Total row", async () => {
    spendByMonth = { "2026-11-01": october };
    renderPage();
    const links = await screen.findAllByRole("link", { name: /%/ });
    expect(links.map((l) => l.textContent)).toEqual([
      "Housing80.0%€800.00",
      "Uncategorized20.0%€200.00",
    ]);
    expect(screen.queryByText("Total")).toBeNull();
  });

  // Bug 2026-12-01: rows the sync had just added read as €1,006.97 Uncategorized until post-sync
  // sorted them 15 minutes later.
  it("says Uncategorized has new rows still being sorted", async () => {
    spendByMonth = { "2026-11-01": october };
    sortingRows = [{ entry_reference: "x" }];
    try {
      renderPage();
      expect(await screen.findByText(/Sorting new transactions/)).toBeInTheDocument();
    } finally {
      sortingRows = [];
    }
  });

  // S6 (native feel): importing is for months with nothing in them, so the link sits in the empty
  // month (and Settings › Import), not as a stray caption under every month.
  it("offers Settings › Import for past months in an empty month only", async () => {
    spendByMonth = { "2026-11-01": october };
    renderPage();
    await screen.findAllByRole("link", { name: /%/ });
    expect(screen.queryByRole("link", { name: /Import past months/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Previous month" }));
    await screen.findByText("No spending recorded for October 2026.");
    expect(
      screen.getByRole("link", { name: "Import past months from a spreadsheet" }),
    ).toHaveAttribute("href", "/settings/import#spending");
    // A link, not a caption: underlined before any hover (phones have none).
    expect(screen.getByRole("link", { name: /Import past months/ })).toHaveClass("underline");
  });

  // iOS view (fonts): the label over the figure is set like Net Worth's "Year to date".
  it("labels the figure in Net Worth's range-line style", async () => {
    spendByMonth = { "2026-11-01": october };
    renderPage();
    expect(await screen.findByText("So far")).toHaveClass(
      "text-[0.9375rem]",
      "text-muted-foreground",
    );
    expect(screen.getByText("So far")).not.toHaveClass("font-medium");
  });

  // Whiteboard: the comparison is the headline chip (like Net Worth), not a sentence.
  it("shows a finished month's drop as a green chip, with the month it compares to", async () => {
    spendByMonth = {
      "2026-10-01": [{ category: "Housing", spend_eur: 900 }],
      "2026-09-01": [{ category: "Housing", spend_eur: 1000 }],
    };
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Previous month" }));
    const chip = await screen.findByRole("button", { name: "Show change as amount" });
    expect(chip).toHaveTextContent("▼ 10.00%");
    expect(chip).toHaveClass("text-positive");
    expect(screen.getByText("vs September")).toBeInTheDocument();
    await userEvent.click(chip);
    expect(chip).toHaveTextContent("▼ €100.00");
    expect(screen.queryByText(/less than/)).toBeNull();
  });

  it("shows a finished month that cost more in the alarm colour", async () => {
    spendByMonth = {
      "2026-10-01": [{ category: "Housing", spend_eur: 1100 }],
      "2026-09-01": [{ category: "Housing", spend_eur: 1000 }],
    };
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Previous month" }));
    const chip = await screen.findByRole("button", { name: "Show change as amount" });
    expect(chip).toHaveTextContent("▲ 10.00%");
    expect(chip).toHaveClass("text-negative");
  });

  it("keeps a sub-euro move neutral", async () => {
    spendByMonth = {
      "2026-10-01": [{ category: "Housing", spend_eur: 1000.4 }],
      "2026-09-01": [{ category: "Housing", spend_eur: 1000 }],
    };
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Previous month" }));
    expect(await screen.findByRole("button", { name: "Show change as amount" })).toHaveClass(
      "text-muted-foreground",
    );
  });

  // S5 (native feel): on Dec 1 one day against all of November read as a green -68%. The
  // running month says "So far", its chip stays neutral and names the whole month it compares to.
  it("keeps the running month's comparison neutral, against the whole last month", async () => {
    spendByMonth = {
      "2026-11-01": october,
      "2026-10-01": [{ category: "Housing", spend_eur: 1500 }],
    };
    renderPage();
    const chip = await screen.findByRole("button", { name: "Show change as amount" });
    expect(chip).toHaveClass("text-muted-foreground");
    expect(chip).not.toHaveClass("text-positive");
    expect(screen.getByText("So far")).toBeInTheDocument();
    expect(screen.queryByText("Spent")).toBeNull();
    expect(screen.getByText("vs all of October")).toBeInTheDocument();
  });

  it("keeps the toned chip and 'Spent' once the month is over", async () => {
    spendByMonth = {
      "2026-10-01": [{ category: "Housing", spend_eur: 900 }],
      "2026-09-01": [{ category: "Housing", spend_eur: 1000 }],
    };
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Previous month" }));
    expect(await screen.findByText("Spent")).toBeInTheDocument();
    expect(screen.queryByText("So far")).toBeNull();
    expect(screen.queryByText(/all of/)).toBeNull();
  });

  // S4: the bar keeps the month once the month row has scrolled away, as on Activity.
  it("puts the month in the phone top bar", async () => {
    const slot = document.createElement("div");
    slot.id = "phone-bar-title";
    document.body.append(slot);
    try {
      spendByMonth = { "2026-11-01": october };
      renderPage();
      await screen.findAllByRole("link", { name: /%/ });
      expect(slot).toHaveTextContent("Spending · Nov 2026");
    } finally {
      slot.remove();
    }
  });

  // S8: a desktop opened on the month with no page name; the phone bar names it already.
  it("names the page on a desktop only", async () => {
    spendByMonth = { "2026-11-01": october };
    renderPage();
    const h1 = screen.getByRole("heading", { level: 1, name: "Spending" });
    expect(h1).toHaveClass("max-md:sr-only");
    expect(h1).not.toHaveClass("sr-only");
  });

  // S7: on a desktop the list ran 960px wide, the name 790px from its amount.
  it("keeps the page to the stripes' width", async () => {
    spendByMonth = { "2026-11-01": october };
    renderPage();
    const [row] = await screen.findAllByRole("link", { name: /%/ });
    expect(row!.closest(".max-w-2xl")).not.toBeNull();
  });

  // S11: loading looks like the page it turns into: figure, bar and rows.
  it("loads in the page's shape", () => {
    renderPage();
    const loading = screen.getByLabelText("Loading spending");
    expect(loading.querySelectorAll("[data-skeleton-row]")).toHaveLength(4);
  });

  it("shows no comparison when last month has no spend", async () => {
    spendByMonth = { "2026-11-01": october };
    renderPage();
    await screen.findAllByRole("link");
    expect(screen.queryByText(/October/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Show change/ })).toBeNull();
  });

  // Back from a purchase opened in Activity returns to the month you were on, not this one.
  it("keeps the month in the address", async () => {
    window.history.replaceState(null, "", "/spending#top");
    renderPage();
    await screen.findByText("No spending recorded for November 2026.");
    expect(window.location.search).toBe(""); // the current month keeps a bare address
    await userEvent.click(screen.getAllByRole("button", { name: "Previous month" })[0]!);
    await screen.findByText("No spending recorded for October 2026.");
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(
      "/spending?month=2026-10#top",
    );
    window.history.replaceState(null, "", "/");
  });

  it("offers the previous month when this one is empty", async () => {
    renderPage();
    await screen.findByText("No spending recorded for November 2026.");
    await userEvent.click(screen.getByText("Previous month", { selector: "button" }));
    expect(await screen.findByText("No spending recorded for October 2026.")).toBeInTheDocument();
  });
});

// protects=regretted purchases are their own clear card and lead back to each purchase;
// fails_when=the card is missing, rows don't open, or a purchase doesn't link to Activity
describe("Spending page 'not worth it' card", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-11-10T12:00:00"));
    spendByMonth = { "2026-11-01": [{ category: "Shopping", spend_eur: 100 }] };
    regretRows = [
      {
        category: "Shopping",
        personal_signed_amount_eur: -30,
        signed_amount_eur: -30,
        entry_reference: "r1",
        creditor_name: "AMAZON PAYMENTS EUROPE",
        booking_date: "2026-11-03",
      },
      {
        category: "Shopping",
        personal_signed_amount_eur: null,
        signed_amount_eur: -12,
        entry_reference: "r2",
        creditor_name: null,
        booking_date: "2026-11-05",
      },
    ];
  });
  afterEach(() => {
    vi.useRealTimers();
    spendByMonth = {};
    regretRows = [];
  });

  // S10: a muted caption over the card, like the list sections, not an 18px bold title.
  // A purchase others owe all of cost me nothing: it isn't a regret of mine (€0.00 rows).
  it("asks only for purchases that cost me something", async () => {
    txLt.length = 0;
    renderPage();
    await screen.findByRole("region", { name: "Not worth it" });
    expect(txLt).toContain("personal_signed_amount_eur<0");
  });

  it("captions the card with the total", async () => {
    renderPage();
    const card = await screen.findByRole("region", { name: "Not worth it" });
    expect(within(card).getByText("Not worth it · €42.00")).toHaveClass("text-muted-foreground");
    const row = screen.getByRole("button", { name: /Shopping/ });
    expect(row).toHaveTextContent("2 purchases");
    expect(row).toHaveClass("active:bg-accent");
    expect(row).not.toHaveAttribute("aria-expanded");
    expect(screen.queryByText("Amazon")).toBeNull();
  });

  // S3: a group drills in to a sheet of standard rows, not a web accordion.
  it("opens a category's purchases in a sheet, newest first, each linking to Activity", async () => {
    renderPage();
    const row = await screen.findByRole("button", { name: /Shopping/ });
    expect(row).toHaveAttribute("aria-haspopup", "dialog");
    await userEvent.click(row);
    const sheet = await screen.findByRole("dialog", { name: "Shopping" });
    const amazon = within(sheet).getByText("Amazon").closest("a")!;
    expect(amazon).toHaveAttribute("href", "/transactions?month=2026-11&highlight=r1");
    expect(amazon).toHaveTextContent("€30.00");
    // Activity scrolls to the row; the router's scroll-to-top must not undo it.
    expect(amazon).toHaveAttribute("data-reset-scroll", "false");
    const items = within(sheet)
      .getAllByRole("link")
      .filter((a) => a.getAttribute("href")?.includes("highlight"));
    expect(items.map((a) => a.textContent?.startsWith("Amazon"))).toEqual([false, true]);
    expect(items[0]).toHaveTextContent("—");
    expect(within(sheet).getByText("€42.00")).toBeInTheDocument();
    // Activity can't show only the regretted ones: the way out names what it opens.
    expect(within(sheet).queryByRole("link", { name: /Open in Activity/ })).toBeNull();
    expect(within(sheet).getByRole("link", { name: /All Shopping in November/ })).toHaveAttribute(
      "href",
      "/transactions?category=Shopping&month=2026-11",
    );
  });
});
