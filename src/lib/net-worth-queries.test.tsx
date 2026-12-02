import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { queryWrapper } from "@/test/query-wrapper";
import { cappedClient } from "@/test/capped-client";

// 1500 days of snapshots, more than PostgREST's default 1000-row cap. Stored newest first, so
// only a query that orders and pages gets them all back in date order.
const days = Array.from({ length: 1500 }, (_, i) => ({
  snapshot_date: new Date(Date.UTC(2022, 0, 1 + 1499 - i)).toISOString().slice(0, 10),
  total_eur: 1499 - i,
}));
const newest = days[0]!.snapshot_date;

const fake = vi.hoisted(() => ({ current: null as unknown as { from: unknown; rpc?: unknown } }));
const demo = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/demo/mode", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/demo/mode")>()),
  isDemoMode: () => demo.on,
}));
vi.mock("@/integrations/supabase/client", () => ({
  get supabase() {
    return fake.current;
  },
}));

import { QueryClient } from "@tanstack/react-query";
import {
  DEVICE_KEY,
  NET_WORTH_KEY,
  fetchHistory,
  fetchNetWorth,
  fetchNetWorthSeries,
  fetchReconstructed,
  primeNetWorth,
  useNetWorthSources,
} from "./net-worth-queries";

const MISSING = {
  code: "PGRST202",
  message: "Could not find the function public.net_worth_series",
};
const SERIES = {
  live: [{ snapshot_date: "2026-03-01", total_eur: 300 }],
  history: [{ snapshot_date: "2026-01-31", total_eur: 100, stocks_eur: 100 }],
  reconstructed: [],
};
// The RPC answering with `answer`, and the paged tables behind the fallback.
function client(
  answer: { data: unknown; error: unknown },
  tables: Record<string, Array<Record<string, unknown>>> = {},
) {
  const capped = cappedClient(tables);
  const rpc = vi.fn(async () => answer);
  return { client: { ...capped.client, rpc }, rpc, requests: capped.requests };
}

describe("net worth queries past the 1000-row cap", () => {
  // protects=the headline shows today's net worth; fails_when=a long history is cut at the
  // server's row cap and the newest days are dropped
  it.each([
    ["v_net_worth_daily", fetchNetWorth],
    ["net_worth_history", fetchHistory],
    ["net_worth_reconstructed", fetchReconstructed],
  ] as const)("reads every row of %s up to the newest day", async (table, fetch) => {
    fake.current = cappedClient({ [table]: days }).client;
    const rows = await fetch();
    expect(rows).toHaveLength(1500);
    expect(rows.at(-1)?.snapshot_date).toBe(newest);
    expect(rows[0]?.snapshot_date).toBe("2022-01-01");
  });
});

describe("fetchNetWorthSeries", () => {
  afterEach(() => {
    localStorage.clear();
    demo.on = false;
  });

  // protects=Net Worth loads with one request; fails_when=the page goes back to paging the three
  // sources (6+ requests, the daily view computed again for each page)
  it("asks once, with the RPC, and reads no table", async () => {
    const c = client({ data: SERIES, error: null });
    fake.current = c.client;
    await expect(fetchNetWorthSeries()).resolves.toEqual(SERIES);
    expect(c.rpc).toHaveBeenCalledWith("net_worth_series");
    expect(c.requests).toEqual([]);
  });

  // protects=a dashboard updated before `supabase db push` still shows net worth;
  // fails_when=a missing function is shown as an error instead of reading the tables
  it("falls back to the three paged reads on a backend without the function", async () => {
    const c = client(
      { data: null, error: MISSING },
      {
        v_net_worth_daily: SERIES.live,
        net_worth_history: SERIES.history,
        net_worth_reconstructed: [],
      },
    );
    fake.current = c.client;
    await expect(fetchNetWorthSeries()).resolves.toEqual(SERIES);
  });

  it("throws any other error", async () => {
    fake.current = client({ data: null, error: { code: "42501", message: "denied" } }).client;
    await expect(fetchNetWorthSeries()).rejects.toMatchObject({ message: "denied" });
  });
});

describe("net worth saved on this device", () => {
  afterEach(() => {
    localStorage.clear();
    demo.on = false;
  });

  // protects=a reopened app shows its numbers at once; fails_when=the series isn't saved, or a
  // saved one is not put back for the same user
  it("saves the series for the signed-in user and puts it back on the next start", async () => {
    primeNetWorth(new QueryClient(), "u1");
    fake.current = client({ data: SERIES, error: null }).client;
    await fetchNetWorthSeries();
    expect(JSON.parse(localStorage.getItem(DEVICE_KEY)!)).toMatchObject({
      user: "u1",
      series: SERIES,
    });
    const next = new QueryClient();
    primeNetWorth(next, "u1");
    expect(next.getQueryData(NET_WORTH_KEY)).toEqual(SERIES);
  });

  // fails_when=a saved series counts as fresh, so the page never asks for today's numbers
  it("keeps the saved series' real age, so the page still refreshes it", () => {
    localStorage.setItem(DEVICE_KEY, JSON.stringify({ user: "u1", at: 1234, series: SERIES }));
    const qc = new QueryClient();
    primeNetWorth(qc, "u1");
    expect(qc.getQueryState(NET_WORTH_KEY)?.dataUpdatedAt).toBe(1234);
  });

  // protects=another person on a shared browser never sees the last user's net worth;
  // fails_when=the saved series is shown whatever user signed in
  it("never shows one user's saved series to another", () => {
    localStorage.setItem(DEVICE_KEY, JSON.stringify({ user: "u1", at: 1, series: SERIES }));
    const qc = new QueryClient();
    primeNetWorth(qc, "u2");
    expect(qc.getQueryData(NET_WORTH_KEY)).toBeUndefined();
  });

  it("ignores an unreadable entry", () => {
    localStorage.setItem(DEVICE_KEY, "{not json");
    const qc = new QueryClient();
    expect(() => primeNetWorth(qc, "u1")).not.toThrow();
    expect(qc.getQueryData(NET_WORTH_KEY)).toBeUndefined();
  });

  // fails_when=the demo's fake numbers are saved over (or shown instead of) a real user's
  it("neither saves nor reads in the demo", async () => {
    demo.on = true;
    localStorage.setItem(DEVICE_KEY, JSON.stringify({ user: "demo", at: 1, series: SERIES }));
    const qc = new QueryClient();
    primeNetWorth(qc, "demo");
    expect(qc.getQueryData(NET_WORTH_KEY)).toBeUndefined();
    localStorage.clear();
    fake.current = client({ data: SERIES, error: null }).client;
    await fetchNetWorthSeries();
    expect(localStorage.getItem(DEVICE_KEY)).toBeNull();
  });

  it("keeps data already in the cache", () => {
    localStorage.setItem(DEVICE_KEY, JSON.stringify({ user: "u1", at: 1, series: SERIES }));
    const qc = new QueryClient();
    const fresh = { live: [], history: [], reconstructed: [] };
    qc.setQueryData(NET_WORTH_KEY, fresh);
    primeNetWorth(qc, "u1");
    expect(qc.getQueryData(NET_WORTH_KEY)).toBe(fresh);
  });
});

describe("useNetWorthSources", () => {
  // protects=Net Worth, Reports and Portfolio read one merged history; fails_when=a page reads
  // live days only and drops months imported before the banks were linked
  it("loads the three sources and merges imported months before the live days", async () => {
    fake.current = client({ data: SERIES, error: null }).client;
    const { result } = renderHook(() => useNetWorthSources(), { wrapper: queryWrapper() });
    await waitFor(() => expect(result.current.history.isSuccess).toBe(true));
    await waitFor(() => expect(result.current.live.isSuccess).toBe(true));
    const dates = result.current.rows.map((r) => r.snapshot_date);
    expect(dates[0]).toBe("2026-01-31");
    expect(dates.at(-1)).toBe("2026-03-01");
  });
});

describe("useNetWorthSources failing", () => {
  // fails_when=one request's failure shows as success on one of its three sources
  it("reports the one request's error on all three sources", async () => {
    fake.current = client({ data: null, error: { code: "500", message: "boom" } }).client;
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { QueryClientProvider } = await import("@tanstack/react-query");
    const { result } = renderHook(() => useNetWorthSources(), {
      wrapper: ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>,
    });
    await waitFor(() => expect(result.current.live.isError).toBe(true));
    expect(result.current.history.error?.message).toBe("boom");
    expect(result.current.reconstructed.isError).toBe(true);
    expect(result.current.rows).toEqual([]);
  });
});
