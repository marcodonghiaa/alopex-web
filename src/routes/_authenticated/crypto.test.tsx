import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const coin = (over: Record<string, unknown> = {}) => ({
  asset_symbol: "BTC",
  name: "Bitcoin",
  amount: 1,
  source: "Manual",
  snapshot_date: "2026-11-17",
  price_usd: 90000,
  value_usd: 90000,
  value_eur: 80000,
  ...over,
});
const rows = vi.hoisted(() => ({}) as Record<string, Array<Record<string, unknown>>>);
beforeEach(() => {
  rows["v_crypto_latest"] = [coin()];
  rows["coinbase_unpriced"] = [];
});

vi.mock("@/integrations/supabase/client", () => {
  const query = (table: string) => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "order", "eq", "in", "gte", "lte", "neq", "limit"]) q[m] = () => q;
    q["then"] = (resolve: (v: unknown) => void) =>
      resolve({ data: rows[table] ?? [], error: null });
    return q;
  };
  return { supabase: { from: query, functions: { invoke: vi.fn() } } };
});

import { Route } from "./crypto";

const Page = Route.options.component as () => React.JSX.Element;
const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
    </QueryClientProvider>,
  );

// polish-4 #8: the table's "Edit" header label is screen-reader-only, so absolutely placed. With no
// positioned box around it, the table's own scroll box didn't clip it and the whole page scrolled
// sideways at 768-834 px. jsdom can't measure layout; the browser check is in the polish-4 log.
// fails_when=the table's scroll box isn't the containing block of what's inside it
describe("Crypto page table", () => {
  it("keeps what's inside the table in the table's own scroll box", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Page />
      </QueryClientProvider>,
    );
    const table = await screen.findByRole("table");
    expect(table.parentElement).toHaveClass("overflow-x-auto", "relative");
  });
});

describe("Crypto page (audit)", () => {
  // C3: "Coinbase syncs daily." showed for coins you added yourself.
  // fails_when=the sync note shows with no Coinbase coin, or hides with one
  it("says Coinbase syncs daily only when a coin comes from Coinbase", async () => {
    const { unmount } = renderPage();
    await screen.findByRole("table");
    expect(screen.queryByText("Coinbase syncs daily.")).toBeNull();
    unmount();
    rows["v_crypto_latest"] = [coin({ source: "Coinbase" })];
    renderPage();
    expect(await screen.findByText("Coinbase syncs daily.")).toBeInTheDocument();
  });

  // H045: a Coinbase coin with no price was left out of the totals with only a server log line.
  // fails_when=unpriced coins are not named, or the note shows when every coin is priced
  it("names Coinbase coins that have no price, even with nothing else held", async () => {
    const { unmount } = renderPage();
    await screen.findByRole("table");
    expect(screen.queryByText(/not priced/)).toBeNull();
    unmount();
    rows["v_crypto_latest"] = [];
    rows["coinbase_unpriced"] = [
      { asset_symbol: "ZZZ", amount: 12.5 },
      { asset_symbol: "EUR", amount: 120.5 },
    ];
    renderPage();
    const note = await screen.findByText(/2 Coinbase coins not priced/);
    expect(note).toHaveTextContent(
      "2 Coinbase coins not priced, so left out of your totals: 12.5 ZZZ, 120.5 EUR.",
    );
  });

  it("says coin, not coins, for one", async () => {
    rows["coinbase_unpriced"] = [{ asset_symbol: "ZZZ", amount: 1 }];
    renderPage();
    expect(
      await screen.findByText("1 Coinbase coin not priced, so left out of your totals: 1 ZZZ."),
    ).toBeInTheDocument();
  });

  // C4: the raw slug "demo-wallet" showed as a source.
  // fails_when=a source shows as stored instead of in words
  it("names each source in words", async () => {
    rows["v_crypto_latest"] = [
      coin({ amount: 0.5, value_eur: 40000, value_usd: 45000 }),
      coin({ amount: 0.5, value_eur: 40000, value_usd: 45000, source: "demo-wallet" }),
    ];
    renderPage();
    expect(await screen.findByText(/Demo wallet:/)).toBeInTheDocument();
    expect(screen.getByText(/Added by you:/)).toBeInTheDocument();
    expect(screen.queryByText(/demo-wallet/)).toBeNull();
  });

  // C6: small balances were an underlined link outside the list, and the share bar still showed
  // the hidden coin as "DOGE 0.0%".
  // fails_when=the toggle isn't the phone list's last row, or a hidden coin is in the share bar
  it("ends the phone list with the small balances row and leaves hidden coins out", async () => {
    rows["v_crypto_latest"] = [
      coin(),
      coin({
        asset_symbol: "DOGE",
        name: "Dogecoin",
        amount: 0.001,
        source: "Manual",
        price_usd: 0.1,
        value_usd: 0.0001,
        value_eur: 0.0001,
      }),
    ];
    renderPage();
    await screen.findByRole("table");
    const rowsInList = screen.getAllByRole("button", { name: /Show 1 small balance/ });
    const inList = rowsInList.find((b) => b.parentElement?.classList.contains("md:hidden"));
    expect(inList).toBeDefined();
    expect(inList?.parentElement?.lastElementChild).toBe(inList);
    expect(screen.queryAllByText(/DOGE/)).toHaveLength(0);
  });

  // C2: the green and red under each coin didn't say they're the return since purchase.
  // fails_when=the phone list or desktop table doesn't say what the row % measures
  it("says once that the rows' % is the return since purchase", async () => {
    renderPage();
    const table = await screen.findByRole("table");
    expect(
      within(table).getByRole("columnheader", { name: "Return since purchase" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Coins" }).parentElement).toHaveTextContent(
      "Return since purchase",
    );
  });
});

describe("Crypto page loader", () => {
  // protects=its requests start while the page's code loads; fails_when=the loader is dropped and
  // the requests wait for the page to render
  it("starts the page's requests before it renders", () => {
    const queryClient = new QueryClient();
    const prefetch = vi.spyOn(queryClient, "prefetchQuery").mockResolvedValue();
    const loader = Route.options.loader as (a: { context: { queryClient: QueryClient } }) => void;
    loader({ context: { queryClient } });
    expect(prefetch.mock.calls.map(([o]) => o)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ queryKey: ["net-worth"] }),
        expect.objectContaining({ queryKey: ["crypto-latest"] }),
        expect.objectContaining({ queryKey: ["coinbase-unpriced"] }),
        expect.objectContaining({ queryKey: ["holding-performance"] }),
        expect.objectContaining({ queryKey: ["holding-trades"] }),
        expect.objectContaining({ queryKey: ["investment-events"] }),
      ]),
    );
  });
});
