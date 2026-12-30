import { describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const dayRpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: dayRpc } }));

import {
  fetchEvents,
  fetchPerformance,
  fetchPerformanceDays,
  fetchTrades,
  startPricesOf,
  useDayPrices,
} from "./use-performance";

const client = (result: unknown) =>
  ({ rpc: vi.fn(async () => result) }) as unknown as Parameters<typeof fetchPerformance>[0];

describe("fetchPerformance", () => {
  it("asks for the range start and passes the rows through", async () => {
    const c = client({ data: [{ key: "A" }], error: null });
    expect(await fetchPerformance(c, "2026-09-30")).toEqual([{ key: "A" }]);
    expect(c.rpc).toHaveBeenCalledWith("holding_performance", { p_from: "2026-09-30" });
  });

  it("throws any other error", async () => {
    const error = { code: "42501", message: "permission denied" };
    await expect(fetchPerformance(client({ data: null, error }), "2026-09-30")).rejects.toBe(error);
  });

  it("no rows is an empty list", async () => {
    expect(await fetchPerformance(client({ data: null, error: null }), "2026-09-30")).toEqual([]);
  });
});

describe("fetchTrades", () => {
  const paged = (pages: Array<unknown>) => {
    const range = vi.fn(async () => pages.shift());
    return {
      client: {
        from: () => ({ select: () => ({ order: () => ({ range }) }) }),
      } as unknown as Parameters<typeof fetchTrades>[0],
      range,
    };
  };

  it("pages past the 1000-row limit", async () => {
    const first = Array.from({ length: 1000 }, (_, i) => ({ id: String(i) }));
    const { client, range } = paged([
      { data: first, error: null, count: 1001 },
      { data: [{ id: "last" }], error: null, count: 1001 },
    ]);
    const out = await fetchTrades(client);
    expect(out.length).toBe(1001);
    expect(range).toHaveBeenCalledTimes(2);
  });

  it("throws on any other error", async () => {
    const { client } = paged([
      { data: null, error: { code: "500", message: "boom" }, count: null },
    ]);
    await expect(fetchTrades(client)).rejects.toThrow("boom");
  });
});

describe("fetchEvents", () => {
  const client = (page: unknown) =>
    ({
      from: () => ({ select: () => ({ order: () => ({ range: async () => page }) }) }),
    }) as unknown as Parameters<typeof fetchEvents>[0];

  it("pages events like trades", async () => {
    const rows = [{ kind: "dividend" }, { kind: "fee" }];
    expect(await fetchEvents(client({ data: rows, error: null, count: 2 }))).toEqual(rows);
  });

  it("throws on an error: the table comes with trades' columns, so no fallback of its own", async () => {
    const missing = { data: null, error: { code: "PGRST205", message: "no table" }, count: null };
    await expect(fetchEvents(client(missing))).rejects.toThrow("no table");
  });
});

describe("fetchTrades and fetchEvents columns", () => {
  const columnsOf = async (fetch: typeof fetchTrades | typeof fetchEvents) => {
    const select = vi.fn(() => ({
      order: () => ({ range: async () => ({ data: [], error: null, count: 0 }) }),
    }));
    await fetch({ from: () => ({ select }) } as unknown as Parameters<typeof fetchTrades>[0]);
    return (select.mock.calls[0] as unknown as [string])[0].split(",");
  };

  it("fetch only the columns the app reads", async () => {
    expect(await columnsOf(fetchTrades)).toEqual([
      "id",
      "kind",
      "key",
      "side",
      "trade_date",
      "shares",
      "price_eur",
      "fee_eur",
      "tax_eur",
      "traded_at",
      "source",
      "external_id",
      "note",
    ]);
    expect(await columnsOf(fetchEvents)).toEqual([
      "kind",
      "asset_kind",
      "key",
      "event_date",
      "amount_eur",
      "tax_eur",
      "fee_eur",
      "source",
      "external_id",
      "id",
      "sender",
    ]);
  });
});

// protects=the Return line doesn't price a day with a later price; fails_when=days before prices
// were kept read as a flat "no gain" line
describe("startPricesOf", () => {
  const row = (key: string, status: string) => ({
    kind: "stock",
    key,
    name: null,
    quantity: 1,
    start_date: "2026-08-20",
    start_price_eur: 10,
    end_date: "2026-11-17",
    end_price_eur: 12,
    status,
  });
  const data = [row("A", "ok"), row("B", "since"), { ...row("C", "ok"), kind: "crypto" }];

  it("keeps every holding of the kind for the chip's start", () => {
    expect([...startPricesOf(data, "stock").keys()]).toEqual(["A", "B"]);
  });

  it("on the day leaves out holdings first priced after it", () => {
    expect([...startPricesOf(data, "stock", true).keys()]).toEqual(["A"]);
  });
});

const row = (key: string, start: number, status = "ok") => ({
  kind: "stock",
  key,
  name: null,
  quantity: 1,
  start_date: "2026-01-01",
  start_price_eur: start,
  end_date: "2026-02-01",
  end_price_eur: 1,
  status,
});

// protects=the Return line asks once per range, not once per day; fails_when=a range change
// fires ~20 requests again
describe("fetchPerformanceDays", () => {
  it("asks for every day in one request", async () => {
    const c = client({ data: { "2026-01-01": [row("A", 5)] }, error: null });
    expect(await fetchPerformanceDays(c, ["2026-01-01", "2026-01-08"])).toEqual({
      "2026-01-01": [row("A", 5)],
    });
    expect(c.rpc).toHaveBeenCalledTimes(1);
    expect(c.rpc).toHaveBeenCalledWith("holding_performance_days", {
      p_days: ["2026-01-01", "2026-01-08"],
    });
  });

  // protects=a dashboard updated before `supabase db push` still draws the line; fails_when=the
  // Return line breaks until the migration is in
  it("without the function yet, asks day by day as before", async () => {
    const rpc = vi.fn(async (fn: string, args: { p_from?: string }) =>
      fn === "holding_performance_days"
        ? { data: null, error: { code: "PGRST202", message: "Could not find the function" } }
        : { data: [row("A", args.p_from === "2026-01-01" ? 5 : 6)], error: null },
    );
    const c = { rpc } as unknown as Parameters<typeof fetchPerformance>[0];
    expect(await fetchPerformanceDays(c, ["2026-01-01", "2026-01-08"])).toEqual({
      "2026-01-01": [row("A", 5)],
      "2026-01-08": [row("A", 6)],
    });
    expect(rpc).toHaveBeenCalledTimes(3);
  });

  it("throws any other error", async () => {
    const error = { code: "57014", message: "canceling statement due to statement timeout" };
    await expect(fetchPerformanceDays(client({ data: null, error }), ["2026-01-01"])).rejects.toBe(
      error,
    );
  });

  it("nothing back is no days", async () => {
    expect(await fetchPerformanceDays(client({ data: null, error: null }), ["2026-01-01"])).toEqual(
      {},
    );
  });
});

describe("useDayPrices", () => {
  const wrapper = () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: qc }, children);
  };

  it("gives each day its start prices from the one request, undefined until it lands", async () => {
    dayRpc.mockReset();
    dayRpc.mockResolvedValue({
      data: { "2026-01-01": [row("A", 5), row("B", 7, "since")], "2026-01-08": [row("A", 6)] },
      error: null,
    });
    const { result } = renderHook(
      () => useDayPrices(["2026-01-01", "2026-01-08", "2026-01-15"], "stock"),
      { wrapper: wrapper() },
    );
    expect(result.current).toEqual([undefined, undefined, undefined]);
    await waitFor(() => expect(result.current[0]).toBeDefined());
    // B was first priced after that day; a day with no rows has no prices.
    expect(result.current).toEqual([new Map([["A", 5]]), new Map([["A", 6]]), new Map()]);
    expect(dayRpc).toHaveBeenCalledTimes(1);
  });

  it("asks nothing when there are no days", () => {
    dayRpc.mockReset();
    const { result } = renderHook(() => useDayPrices([], "stock"), { wrapper: wrapper() });
    expect(result.current).toEqual([]);
    expect(dayRpc).not.toHaveBeenCalled();
  });
});
