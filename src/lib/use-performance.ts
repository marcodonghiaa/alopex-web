import { queryOptions, useQuery, type QueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useMemo } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { ofKind } from "@/lib/performance";
import { isMissingFunction } from "@/lib/pg-errors";
import type { PerformanceRow } from "@/lib/performance";
import { fetchAllRows } from "@/lib/export/fetch-all";
import type { ExportRow } from "@/lib/export/tables";
import { measure, summarizeTrades } from "@/lib/trades";
import type { Measured, Trade } from "@/lib/trades";
import { incomeByKey } from "@/lib/investment-events";
import type { EventRow, InvestmentEvent } from "@/lib/investment-events";

export type SavedTrade = Trade & { id: string };

/**
 * The per-holding prices behind a range. One row per stock, fund or coin (about 25), so there is
 * no paging: nothing here can hit the 1000-row limit that silently cuts a long table.
 */
export async function fetchPerformance(
  client: SupabaseClient<Database>,
  from: string,
): Promise<Array<PerformanceRow>> {
  // p_last_move is left at its default (false).
  const { data, error } = await client.rpc("holding_performance", { p_from: from });
  if (error) throw error;
  return data ?? [];
}

/** Every trade, paged: savings plans over 25 holdings can pass the 1000-row limit. */
export async function fetchTrades(client: SupabaseClient<Database>): Promise<Array<SavedTrade>> {
  const rows = await fetchAllRows("holding_trades", async (from, to) => {
    const { data, error, count } = await client
      .from("holding_trades")
      .select(
        "id,kind,key,side,trade_date,shares,price_eur,fee_eur,tax_eur,traded_at,source,external_id,note",
        {
          count: "exact",
        },
      )
      .order("id")
      .range(from, to);
    return { data: data as Array<ExportRow> | null, error, count };
  });
  return rows as unknown as Array<SavedTrade>;
}

export type SavedEvent = EventRow &
  Pick<InvestmentEvent, "source" | "external_id" | "sender"> & { id: string };

/** Every dividend, fee, tax and transfer, paged. */
export async function fetchEvents(client: SupabaseClient<Database>): Promise<Array<SavedEvent>> {
  const rows = await fetchAllRows("investment_events", async (from, to) => {
    const { data, error, count } = await client
      .from("investment_events")
      .select(
        "kind,asset_kind,key,event_date,amount_eur,tax_eur,fee_eur,source,external_id,id,sender",
        {
          count: "exact",
        },
      )
      .order("id")
      .range(from, to);
    return { data: data as Array<ExportRow> | null, error, count };
  });
  return rows as unknown as Array<SavedEvent>;
}

/**
 * Each of `days` (the Return line's days) with its rows, in one request. A backend without
 * holding_performance_days yet (dashboard updated before `supabase db push`): one request a day.
 */
export async function fetchPerformanceDays(
  client: SupabaseClient<Database>,
  days: Array<string>,
): Promise<Record<string, Array<PerformanceRow>>> {
  const { data, error } = await client.rpc("holding_performance_days", { p_days: days });
  if (error && isMissingFunction(error)) {
    const rows = await Promise.all(days.map((day) => fetchPerformance(client, day)));
    return Object.fromEntries(days.map((day, i) => [day, rows[i]!]));
  }
  if (error) throw error;
  return (data ?? {}) as unknown as Record<string, Array<PerformanceRow>>;
}

// Every holding's latest price: total return has no range, so any early date will do.
const EARLIEST = "1970-01-01";

// Prices move once a day (the sync); trades and events when you change them, which invalidates
// them (invalidateHoldings). So a range or page seen in the last minutes shows without asking.
export const PRICES_STALE = 5 * 60_000;

/** Every query behind returns, refreshed after anything that changes holdings, trades or events. */
export const PERFORMANCE_KEYS = [
  "holding-performance",
  "holding-performance-from",
  "holding-performance-days",
  "holding-trades",
  "investment-events",
] as const;

export const performanceQuery = queryOptions({
  queryKey: ["holding-performance"],
  queryFn: () => fetchPerformance(supabase, EARLIEST),
  staleTime: PRICES_STALE,
});
export const tradesQuery = queryOptions({
  queryKey: ["holding-trades"],
  queryFn: () => fetchTrades(supabase),
  staleTime: PRICES_STALE,
});
export const eventsQuery = queryOptions({
  queryKey: ["investment-events"],
  queryFn: () => fetchEvents(supabase),
  staleTime: PRICES_STALE,
});

/** What a Portfolio or Crypto visit needs first, started as the route opens. */
export function prefetchPerformance(queryClient: QueryClient) {
  void queryClient.prefetchQuery(performanceQuery);
  void queryClient.prefetchQuery(tradesQuery);
  void queryClient.prefetchQuery(eventsQuery);
}

/** Total return from your trades. */
export function usePerformance(kind: "stock" | "crypto") {
  const prices = useQuery(performanceQuery);
  const saved = useQuery(tradesQuery);
  const events = useQuery(eventsQuery);
  const income = useMemo(() => incomeByKey(events.data ?? []), [events.data]);

  const tradesByKey = useMemo(() => {
    const out = new Map<string, Array<SavedTrade>>();
    for (const t of saved.data ?? []) {
      if (t.kind === kind) out.set(t.key, [...(out.get(t.key) ?? []), t]);
    }
    return out;
  }, [saved.data, kind]);

  const measured = useMemo(() => {
    const rows = ofKind(prices.data ?? [], kind);
    // Trades of something no longer in your holdings: sold, so their profit still counts.
    const known = new Set(rows.map((r) => r.key));
    const sold: Array<PerformanceRow> = [...tradesByKey.keys()]
      .filter((key) => !known.has(key))
      .map((key) => ({
        kind,
        key,
        name: null,
        quantity: 0,
        start_date: null,
        start_price_eur: null,
        end_date: null,
        end_price_eur: null,
        status: "no_price",
      }));
    return [...rows, ...sold].map((row) => ({
      row,
      measured: measure(row, tradesByKey.get(row.key) ?? [], income.get(`${kind}|${row.key}`) ?? 0),
    }));
  }, [prices.data, tradesByKey, kind, income]);

  const summary = useMemo(() => summarizeTrades(measured, 1), [measured]);
  const measuredByKey = useMemo(
    () => new Map<string, Measured>(measured.map((m) => [m.row.key, m.measured])),
    [measured],
  );

  // Today's price per holding, for valuing what your trades hold now (the range chip).
  const endPrices = useMemo(() => {
    const rows = ofKind(prices.data ?? [], kind);
    return new Map(
      rows.flatMap((r) => (r.end_price_eur != null ? [[r.key, r.end_price_eur] as const] : [])),
    );
  }, [prices.data, kind]);

  return {
    kind,
    summary,
    measuredByKey,
    endPrices,
    tradesByKey,
    events: events.data ?? [],
    isPending: prices.isPending || saved.isPending || events.isPending,
    error: prices.error ?? saved.error ?? events.error ?? null,
  };
}

/**
 * Each holding's price on `from` (the range's first day), for valuing what your trades held then.
 * Undefined while loading.
 */
export function useStartPrices(from: string | undefined, kind: "stock" | "crypto") {
  const query = useQuery({
    queryKey: ["holding-performance-from", from],
    queryFn: () => fetchPerformance(supabase, from!),
    enabled: from != null,
    staleTime: PRICES_STALE,
  });
  return useMemo(
    () => (query.data ? startPricesOf(query.data, kind) : undefined),
    [query.data, kind],
  );
}

/**
 * Each holding's price on each of `dates` (the Return line's days), all in one request. A holding
 * first priced after the day is left out of it. Every entry is undefined while they load.
 */
export function useDayPrices(
  dates: Array<string>,
  kind: "stock" | "crypto",
): Array<Map<string, number> | undefined> {
  const query = useQuery({
    queryKey: ["holding-performance-days", dates],
    queryFn: () => fetchPerformanceDays(supabase, dates),
    enabled: dates.length > 0,
    staleTime: PRICES_STALE,
  });
  const { data } = query;
  return useMemo(
    () => dates.map((day) => (data ? startPricesOf(data[day] ?? [], kind, true) : undefined)),
    // dates is a fresh array each render; its text is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, kind, dates.join(",")],
  );
}

/** Each holding's start price; `onTheDay` leaves out holdings first priced after the day. */
export function startPricesOf(
  data: Array<PerformanceRow>,
  kind: "stock" | "crypto",
  onTheDay = false,
) {
  const rows = ofKind(data, kind).filter((r) => !onTheDay || r.status !== "since");
  return new Map(
    rows.flatMap((r) => (r.start_price_eur != null ? [[r.key, r.start_price_eur] as const] : [])),
  );
}
