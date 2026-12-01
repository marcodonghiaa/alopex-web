import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// jsdom has no ResizeObserver; the donut itself is not under test.
vi.mock("recharts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("recharts")>()),
  ResponsiveContainer: () => null,
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...rest }: { to: string; children: React.ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

import { AllocationChart } from "./allocation-chart";

const live = (liabilities_eur?: number) => ({
  snapshot_date: "2026-10-19",
  total_eur: 1000 - (liabilities_eur ?? 0),
  bank_total_eur: 400,
  portfolio_total_eur: 600,
  crypto_total_eur: 0,
  ...(liabilities_eur === undefined ? {} : { liabilities_eur }),
});

describe("AllocationChart", () => {
  // protects=the short label from the iOS view board; fails_when="Stocks & ETFs" comes back
  it("labels non-bond holdings as Stocks", () => {
    render(<AllocationChart history={[]} snapshots={[live()]} />);
    expect(screen.getByText("Stocks")).toBeInTheDocument();
    expect(screen.queryByText(/ETFs/)).toBeNull();
  });

  // protects=the breakdown adds up to net worth; fails_when=debts are left out of it
  it("lists debts as a negative line after the assets", () => {
    render(<AllocationChart history={[]} snapshots={[live(300)]} />);
    expect(screen.getByText("Debts")).toBeInTheDocument();
    // N8: a real minus, like the hero figure (Intl gives a hyphen).
    expect(screen.getByText("−€300.00")).toBeInTheDocument();
    // Shares stay of what you hold.
    expect(screen.getByText("40.0%")).toBeInTheDocument();
  });

  // H391: an overdrawn total cash was dropped, so the rows added up to more than net worth.
  it("lists negative cash as a negative line, out of the shares", () => {
    render(
      <AllocationChart
        history={[]}
        snapshots={[{ ...live(), bank_total_eur: -200, total_eur: 400 }]}
      />,
    );
    expect(screen.getByRole("button", { name: /^Cash/ })).toHaveTextContent("−€200.00");
    expect(screen.getByRole("button", { name: /^Cash/ })).not.toHaveTextContent("%");
    expect(screen.getByText("100.0%")).toBeInTheDocument(); // Stocks: all that is held
  });

  it("has no debts line without debts", () => {
    render(<AllocationChart history={[]} snapshots={[live()]} />);
    expect(screen.queryByText("Debts")).not.toBeInTheDocument();
  });

  // Net Worth audit N4: a row tap switched tab (Stocks → Investing) with no way back. It now opens
  // the class in a sheet on this page; the sheet's link is the way to the page behind it.
  // fails_when=a row navigates away directly, or its sheet has no way on to its page
  it.each([
    [/^Stocks/, "Stocks", "Open Portfolio", "/portfolio"],
    [/^Crypto/, "Crypto", "Open Crypto", "/crypto"],
    [/^Cash/, "Cash", "Open Accounts", "/accounts"],
    [/^Debts/, "Debts", "Open Accounts", "/accounts"],
  ])("opens %s in a sheet with a link on to its page", async (row, title, link, href) => {
    render(<AllocationChart history={[]} snapshots={[{ ...live(300), crypto_total_eur: 50 }]} />);
    expect(screen.queryByRole("link")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: row }));
    const sheet = await screen.findByRole("dialog", { name: title });
    expect(
      within(sheet)
        .getByRole("link", { name: new RegExp(link) })
        .getAttribute("href"),
    ).toBe(href);
  });

  // fails_when=the sheet doesn't say the class's value, share and change over the chart's range
  it("shows the value, share and change over the chart range in the sheet", async () => {
    const start = { ...live(), snapshot_date: "2026-01-01", portfolio_total_eur: 500 };
    render(
      <AllocationChart
        history={[]}
        snapshots={[start, live()]}
        rangeStart="2026-01-01"
        rangeLabel="Year to date"
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /^Stocks/ }));
    const sheet = await screen.findByRole("dialog", { name: "Stocks" });
    expect(within(sheet).getByText("€600.00")).toBeInTheDocument();
    expect(within(sheet).getByText("60.0%")).toBeInTheDocument();
    expect(within(sheet).getByText("Year to date")).toBeInTheDocument();
    expect(within(sheet).getByText("+€100.00")).toBeInTheDocument();
  });

  it("writes a fall over the range with a real minus", async () => {
    const start = { ...live(), snapshot_date: "2026-01-01", bank_total_eur: 450 };
    render(
      <AllocationChart
        history={[]}
        snapshots={[start, live()]}
        rangeStart="2026-01-01"
        rangeLabel="Year to date"
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /^Cash/ }));
    const sheet = await screen.findByRole("dialog", { name: "Cash" });
    expect(within(sheet).getByText("−€50.00")).toBeInTheDocument();
  });

  // polish P2-5 (UX P2-1): a change that rounds to zero read "−€0". Also the debts change sign:
  // debts going down is a rise in net worth. fails_when=a rounded-away change keeps a sign, or
  // a fall in debts shows as a fall
  it("writes a change that rounds to zero without a sign, and a fall in debts as a rise", async () => {
    const whole = (v: number) =>
      new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "EUR",
        maximumFractionDigits: 0,
      }).format(v);
    const start = { ...live(300.2), snapshot_date: "2026-01-01" };
    const { unmount } = render(
      <AllocationChart
        history={[]}
        snapshots={[start, live(300)]}
        rangeStart="2026-01-01"
        rangeLabel="Year to date"
        format={whole}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /^Debts/ }));
    let sheet = await screen.findByRole("dialog", { name: "Debts" });
    expect(within(sheet).getByText("€0")).toBeInTheDocument();
    unmount();
    render(
      <AllocationChart
        history={[]}
        snapshots={[{ ...live(300), snapshot_date: "2026-01-01" }, live(100)]}
        rangeStart="2026-01-01"
        rangeLabel="Year to date"
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /^Debts/ }));
    sheet = await screen.findByRole("dialog", { name: "Debts" });
    expect(within(sheet).getByText("+€200.00")).toBeInTheDocument();
  });

  // polish P2-6: the desktop branch (side sheet) never ran under jsdom's no-match matchMedia.
  // fails_when=a wide screen gets the phone's bottom sheet, or the other way round
  it.each([
    [true, "right-0", "bottom-0"],
    [false, "bottom-0", "right-0"],
  ])("wide=%s opens the row sheet at the matching side", async (wide, has, hasNot) => {
    const saved = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: wide && query.includes("min-width"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    try {
      render(<AllocationChart history={[]} snapshots={[live()]} />);
      await userEvent.click(screen.getByRole("button", { name: /^Stocks/ }));
      const sheet = await screen.findByRole("dialog", { name: "Stocks" });
      expect(sheet.className).toContain(has);
      expect(sheet.className).not.toContain(hasNot);
    } finally {
      window.matchMedia = saved;
    }
  });

  it("leaves the change out when the range starts before any breakdown", async () => {
    render(
      <AllocationChart
        history={[]}
        snapshots={[live()]}
        rangeStart="2020-01-01"
        rangeLabel="All time"
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /^Stocks/ }));
    const sheet = await screen.findByRole("dialog", { name: "Stocks" });
    expect(within(sheet).queryByText("All time")).toBeNull();
  });

  // N6: "Section titles sit above the list" (DESIGN.md), like Portfolio. N11: on desktop the list
  // is capped so label and value stay a pair beside the donut.
  // fails_when=the title moves back inside the card, or the list runs the card's full width
  it("titles the section above its card and caps the list width", () => {
    render(<AllocationChart history={[]} snapshots={[live()]} />);
    const title = screen.getByRole("heading", { name: "Breakdown" });
    expect(title.closest(".bg-card")).toBeNull();
    expect(screen.getByRole("list").className).toContain("sm:max-w-md");
    // polish (UX P2-3): at 768px the donut + list overflowed the card; the list may shrink and
    // the donut is smaller until lg. fails_when=the list can't shrink below its content
    expect(screen.getByRole("list").className).toContain("min-w-0");
    expect(screen.getByRole("img").className).toContain("lg:size-48");
  });

  it("leaves the unallocated row unlinked", () => {
    render(
      <AllocationChart
        history={[
          {
            snapshot_date: "2025-01-31",
            stocks_eur: 0,
            bonds_eur: 0,
            crypto_eur: 0,
            cash_eur: 0,
            other_eur: 100,
            liabilities_eur: 0,
            total_eur: 100,
          },
        ]}
        snapshots={[]}
      />,
    );
    expect(screen.getByText("Unallocated")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  // Issue #148: a scrubbed day before the first row showed today's breakdown. polish-4 U5: showing
  // the first row instead didn't match the headline either (other date, other total).
  // fails_when=a day before every row shows any row's mix
  it("says there is no breakdown for a day before the first row", () => {
    const first = { ...live(), snapshot_date: "2026-01-05", bank_total_eur: 111 };
    const today = { ...live(), snapshot_date: "2026-10-19", bank_total_eur: 999 };
    render(<AllocationChart history={[]} snapshots={[first, today]} asOf="2025-12-01" />);
    expect(screen.getByText("No breakdown before 5 Jan 2026.")).toBeInTheDocument();
    // The first row's mix stays only as a greyed, unreachable placeholder (the card keeps its height).
    expect(screen.getByText("€111.00").closest("[inert]")).not.toBeNull();
    expect(screen.queryByText("€999.00")).toBeNull();
  });

  // fails_when=the first row's own day counts as "before" it
  it("shows the first row on its own day", () => {
    const first = { ...live(), snapshot_date: "2026-01-05", bank_total_eur: 111 };
    render(<AllocationChart history={[]} snapshots={[first]} asOf="2026-01-05" />);
    expect(screen.getByText("€111.00").closest("[inert]")).toBeNull();
    // iOS view board: no "As of" line; a stale sync is flagged at the top of the page instead.
    expect(screen.queryByText(/As of/)).toBeNull();
  });
});
