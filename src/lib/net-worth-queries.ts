import { queryOptions, useQuery, type QueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { supabase } from "@/integrations/supabase/client";
import { isDemoMode } from "./demo/mode";
import { isMissingFunction } from "./pg-errors";
import { readPages } from "./read-pages";
import { withHistory, type HistoryRow, type NetWorthRow, type ReconstructedRow } from "./net-worth";

// The three sources behind every net worth view: live daily snapshots, months imported from the
// sheet, and months rebuilt from statements. Merged by withHistory.
export type NetWorthSeries = {
  live: Array<NetWorthRow>;
  history: Array<HistoryRow>;
  reconstructed: Array<ReconstructedRow>;
};

// Each has one row per date for the signed-in user, so snapshot_date is a total order and the
// reads can page past the row cap. Only for a backend without net_worth_series yet.
export function fetchNetWorth(): Promise<Array<NetWorthRow>> {
  return readPages<NetWorthRow>((from, to) =>
    supabase
      .from("v_net_worth_daily")
      .select(
        "snapshot_date,total_eur,bank_total_eur,portfolio_total_eur,crypto_total_eur,portfolio_bonds_eur,liabilities_eur",
      )
      .order("snapshot_date", { ascending: true })
      .range(from, to),
  );
}

export function fetchHistory(): Promise<Array<HistoryRow>> {
  return readPages<HistoryRow>((from, to) =>
    supabase
      .from("net_worth_history")
      .select(
        "snapshot_date,stocks_eur,bonds_eur,crypto_eur,cash_eur,other_eur,liabilities_eur,total_eur",
      )
      .order("snapshot_date", { ascending: true })
      .range(from, to),
  );
}

export function fetchReconstructed(): Promise<Array<ReconstructedRow>> {
  return readPages<ReconstructedRow>((from, to) =>
    supabase
      .from("net_worth_reconstructed")
      .select("snapshot_date,stocks_eur,bonds_eur,cash_eur,crypto_eur")
      .order("snapshot_date", { ascending: true })
      .range(from, to),
  );
}

/** All three in one request (one JSON value, so no row cap and no paging). */
export async function fetchNetWorthSeries(): Promise<NetWorthSeries> {
  const { data, error } = await supabase.rpc("net_worth_series");
  if (error && isMissingFunction(error)) {
    // Dashboard updated before `supabase db push`: the three reads, as before.
    const [live, history, reconstructed] = await Promise.all([
      fetchNetWorth(),
      fetchHistory(),
      fetchReconstructed(),
    ]);
    return { live, history, reconstructed };
  }
  if (error) throw error;
  const series = data as unknown as NetWorthSeries;
  saveOnDevice(series);
  return series;
}

/** Shared by every page that shows net worth; invalidate it after anything that moves a balance. */
export const NET_WORTH_KEY = ["net-worth"] as const;

export const netWorthQuery = queryOptions({
  queryKey: NET_WORTH_KEY,
  queryFn: fetchNetWorthSeries,
  // Balances move once a day (the sync) or when you change something, which invalidates it.
  staleTime: 5 * 60_000,
});

// The last series kept on this device, so a reopened app shows its numbers at once and refreshes
// them in the background. Per user, never in the demo, and the alopex. prefix means sign-out
// forgets it (forgetBrowserData).
export const DEVICE_KEY = "alopex.net-worth";
const MAX_SAVED = 2_000_000; // characters; a few years of days is ~0.4M
let deviceUser: string | null = null;

function saveOnDevice(series: NetWorthSeries) {
  if (!deviceUser || isDemoMode()) return;
  try {
    const text = JSON.stringify({ user: deviceUser, at: Date.now(), series });
    if (text.length <= MAX_SAVED) localStorage.setItem(DEVICE_KEY, text);
  } catch {
    // Storage full or blocked: the page only loads as before.
  }
}

/** On sign-in to the app shell: show this user's saved series until the fresh one lands. */
export function primeNetWorth(queryClient: QueryClient, userId: string) {
  deviceUser = userId;
  if (isDemoMode() || queryClient.getQueryData(NET_WORTH_KEY)) return;
  try {
    const saved = JSON.parse(localStorage.getItem(DEVICE_KEY) ?? "null") as {
      user?: string;
      at?: number;
      series?: NetWorthSeries;
    } | null;
    if (saved?.user !== userId || !saved.series || typeof saved.at !== "number") return;
    // Its real age: older than staleTime, so the first page that uses it refetches at once.
    queryClient.setQueryData(NET_WORTH_KEY, saved.series, { updatedAt: saved.at });
  } catch {
    // Unreadable entry: ignore it, the request fills the page.
  }
}

type Part<T> =
  | { data: undefined; isPending: true; isSuccess: false; isError: false; error: null }
  | { data: T; isPending: false; isSuccess: true; isError: false; error: null }
  | { data: T | undefined; isPending: false; isSuccess: false; isError: true; error: Error };

/** The series, its three sources (one request, so they load and fail together), and `rows`: them
 * merged by withHistory. */
export function useNetWorthSources() {
  const q = useQuery(netWorthQuery);
  const part = <T>(pick: (s: NetWorthSeries) => T) =>
    ({
      data: q.data && pick(q.data),
      isPending: q.isPending,
      isSuccess: q.isSuccess,
      isError: q.isError,
      error: q.error,
    }) as Part<T>;
  const { data } = q;
  const rows = useMemo(
    () => withHistory(data?.history ?? [], data?.live ?? [], undefined, data?.reconstructed ?? []),
    [data],
  );
  return {
    live: part((s) => s.live),
    history: part((s) => s.history),
    reconstructed: part((s) => s.reconstructed),
    rows,
  };
}
