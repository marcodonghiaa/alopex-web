import { formatQuantity } from "@/lib/locale";
import { createFileRoute } from "@tanstack/react-router";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { CoinAvatar } from "@/components/coin-avatar";
import { colorsForAssets } from "@/lib/crypto-colors";
import { supabase } from "@/integrations/supabase/client";
import { currentValueEur, isEditableCryptoSource, priceEur, sourceLabel } from "@/lib/holdings";
import { AddHoldingPanel } from "@/components/holdings/add-holding-panel";
import { AddHoldingSheet } from "@/components/holdings/add-holding-sheet";
import { SoldHoldings } from "@/components/holdings/sold-holdings";
import { EditHolding } from "@/components/holdings/edit-holding";
import { HeadlineFigure } from "@/components/headline-figure";
import { ShareBar } from "@/components/share-bar";
import { Alert } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { GroupedList, SectionTitle } from "@/components/ui/grouped-list";
import { RangeChange, ValueHistoryChart, rangeChip } from "@/components/value-history";
import { DetailRow, HoldingRow } from "@/components/holdings/holding-row";
import { InvestingSwitch } from "@/components/investing-switch";
import { EmptyState } from "@/components/empty-state";
import { useValueHistory } from "@/lib/use-value-history";
import { tradesMatchHeld } from "@/lib/trades";
import { splitSmallBalances } from "@/lib/small-balances";
import {
  PRICES_STALE,
  prefetchPerformance,
  usePerformance,
  useStartPrices,
} from "@/lib/use-performance";
import { netWorthQuery } from "@/lib/net-worth-queries";
import { InvestmentIncome } from "@/components/holdings/investment-income";
import {
  PerformanceNotice,
  ReturnDetail,
  ReturnText,
  TradesButton,
  TradesImport,
} from "@/components/performance/performance-section";
import { formatDay } from "@/lib/date";
import { formatEur, formatUsd } from "@/lib/transactions";

export const Route = createFileRoute("/_authenticated/crypto")({
  head: () => ({
    meta: [
      { title: "Crypto — Alopex" },
      {
        name: "description",
        content: "Track your cryptocurrency holdings and allocation.",
      },
      { property: "og:title", content: "Crypto — Alopex" },
      {
        property: "og:description",
        content: "Track your cryptocurrency holdings and allocation.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  // Started as the route opens, in parallel with the page's code.
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(netWorthQuery);
    void context.queryClient.prefetchQuery(cryptoQuery);
    void context.queryClient.prefetchQuery(unpricedQuery);
    prefetchPerformance(context.queryClient);
  },
  component: CryptoPage,
});

interface CryptoRow {
  asset_symbol: string | null;
  name: string | null;
  amount: number | null;
  source: string | null;
  snapshot_date: string | null;
  price_usd: number | null;
  value_usd: number | null;
  value_eur: number | null;
  price_eur?: number | null;
}

interface AssetGroup {
  symbol: string;
  name: string;
  amount: number;
  priceUsd: number | null;
  priceEur: number | null;
  valueEur: number;
  bySource: Array<{ source: string; amount: number; valueEur: number }>;
}

async function fetchCrypto(): Promise<Array<CryptoRow>> {
  const { data, error } = await supabase
    .from("v_crypto_latest")
    .select("asset_symbol,name,amount,source,snapshot_date,price_usd,value_usd,value_eur")
    .order("value_eur", { ascending: false });
  if (error) throw error;
  return (data ?? []) as Array<CryptoRow>;
}

/** H045: coins Coinbase holds for you that have no price (the price sync lists them). */
async function fetchUnpriced(): Promise<Array<{ asset_symbol: string; amount: number }>> {
  const { data, error } = await supabase
    .from("coinbase_unpriced")
    .select("asset_symbol,amount")
    .order("asset_symbol");
  if (error) throw error;
  return data ?? [];
}

/** "2 Coinbase coins not priced, so left out of your totals: 12.5 ZZZ, 120.5 EUR." */
function unpricedNote(coins: Array<{ asset_symbol: string; amount: number }>): string {
  const list = coins.map((c) => `${formatQuantity(c.amount, 8)} ${c.asset_symbol}`).join(", ");
  const noun = coins.length === 1 ? "coin" : "coins";
  return `${coins.length} Coinbase ${noun} not priced, so left out of your totals: ${list}.`;
}

// EUR like every other figure on the page; USD only when the snapshot has no rate to convert with.
function formatPrice(asset: AssetGroup): string {
  if (asset.priceEur != null) return formatEur(asset.priceEur);
  return asset.priceUsd != null ? formatUsd(asset.priceUsd) : "—";
}

/** Merge per-source rows for the same asset into one line, keeping the
 * per-source split for display (e.g. BTC held in both Ledger and Coinbase). */
function groupBySymbol(rows: Array<CryptoRow>): Array<AssetGroup> {
  const bySymbol = new Map<string, AssetGroup>();
  for (const row of rows) {
    const symbol = row.asset_symbol ?? "—";
    const existing = bySymbol.get(symbol);
    const amount = row.amount ?? 0;
    const valueEur = row.value_eur ?? 0;
    if (existing) {
      existing.amount += amount;
      existing.valueEur += valueEur;
      existing.priceEur ??= row.price_eur ?? null; // first source that has a rate
      existing.bySource.push({ source: row.source ?? "—", amount, valueEur });
    } else {
      bySymbol.set(symbol, {
        symbol,
        name: row.name ?? symbol,
        amount,
        priceUsd: row.price_usd,
        priceEur: row.price_eur ?? null,
        valueEur,
        bySource: [{ source: row.source ?? "—", amount, valueEur }],
      });
    }
  }
  return Array.from(bySymbol.values()).sort((a, b) => b.valueEur - a.valueEur);
}

const cryptoQuery = queryOptions({
  queryKey: ["crypto-latest"],
  queryFn: fetchCrypto,
  staleTime: PRICES_STALE,
});
const unpricedQuery = queryOptions({
  queryKey: ["coinbase-unpriced"],
  queryFn: fetchUnpriced,
  staleTime: PRICES_STALE,
});

function CryptoPage() {
  const query = useQuery(cryptoQuery);
  // A failed read (or a backend without the list yet) just shows no note.
  const unpriced = useQuery(unpricedQuery).data ?? [];

  // Sold coins (amount 0) drop out; values follow an amount edited since the last price sync.
  const rows = useMemo(
    () =>
      (query.data ?? [])
        .filter((row) => row.amount !== 0)
        .map((row) => {
          // price_eur uses the snapshot's own value_eur/value_usd rate, before the rescale below.
          const snapshot = {
            price: row.price_usd,
            valueAtPrice: row.value_usd,
            valueEur: row.value_eur,
          };
          return {
            ...row,
            price_eur: priceEur(snapshot),
            value_eur:
              row.amount == null
                ? row.value_eur
                : currentValueEur({ ...snapshot, quantity: row.amount }),
          };
        }),
    [query.data],
  );
  const assets = useMemo(() => groupBySymbol(rows), [rows]);
  // Coins under €1 hide behind a link (iOS view board); the total still counts them.
  const [showSmall, setShowSmall] = useState(false);
  const { shown, small } = useMemo(() => splitSmallBalances(assets), [assets]);
  const listed = showSmall ? assets : shown;
  // The sync note only means something when a coin comes from Coinbase.
  const smallLabel = showSmall
    ? "Hide small balances"
    : `Show ${small.length} small ${small.length === 1 ? "balance" : "balances"} (under €1)`;
  const hasCoinbase = rows.some((row) => row.source === "Coinbase");
  const assetColors = useMemo(() => colorsForAssets(assets.map((a) => a.symbol)), [assets]);

  const totalEur = useMemo(() => assets.reduce((sum, a) => sum + a.valueEur, 0), [assets]);

  // Scrubbing shows that day's value; otherwise today's, from the coins below.
  const history = useValueHistory("crypto_total_eur", totalEur);
  const { scrubbed } = history;
  const perf = usePerformance("crypto");
  const startPrices = useStartPrices(history.first?.snapshot_date, "crypto");

  return (
    <div className="mx-auto max-w-5xl px-4 pt-4 pb-8 sm:px-8 md:py-12">
      <InvestingSwitch current="/crypto" />
      {/* Titled like Net Worth and the Breakdown card (iOS view board). On a phone the top bar and
          the switch above already name the page, and the range line shows a scrubbed day. */}
      <header className="mb-3 flex items-center justify-between gap-3 text-lg max-md:sr-only">
        <div>
          <h1 className="inline font-semibold text-foreground">Crypto</h1>
          {scrubbed && (
            <span className="text-[0.9375rem] text-muted-foreground">
              {" "}
              · {formatDay(scrubbed.snapshot_date)}
            </span>
          )}
        </div>
        {/* Phone: its "+" goes to the top bar. Desktop: an Add button here, the same sheet. */}
        <AddHoldingSheet kind="crypto" perf={perf} />
      </header>

      {query.isError && (
        <Alert className="mb-6">Couldn't load crypto data: {query.error.message}</Alert>
      )}

      {history.error && (
        <Alert className="mb-6">Couldn't load your crypto history: {history.error.message}</Alert>
      )}

      {/* Headline: total value, its change over the chart range, then notices about returns */}
      <section aria-label="Total crypto value" className="mb-6">
        <div className="min-h-12" aria-live="polite">
          {query.isPending ? (
            <Skeleton className="h-12 w-72" />
          ) : (
            <HeadlineFigure
              value={history.shownEur}
              currency="EUR"
              change={rangeChip(history, perf, startPrices)}
            />
          )}
        </div>
        {!query.isPending && <RangeChange {...history} />}
        {!query.isPending && <PerformanceNotice perf={perf} />}
      </section>

      {/* Chart: crypto value over time; scrub it to read any day */}
      <ValueHistoryChart history={history} title="Crypto value over time" perf={perf} />

      {/* How it splits by coin */}
      <section aria-label="Allocation by holding" className="mb-6">
        {!query.isPending && assets.length > 0 && (
          <div>
            <ShareBar
              title="Allocation by holding"
              // The coins listed below: a hidden small balance would only add a "0.0%".
              shares={listed.map((a) => ({
                label: a.symbol,
                value: a.valueEur,
                color: assetColors[assets.indexOf(a)] ?? "var(--color-muted-foreground)",
              }))}
            />
          </div>
        )}
      </section>

      {query.isPending ? (
        <>
          <Skeleton className="mb-6 h-80" />
          <Skeleton className="h-64" />
        </>
      ) : assets.length === 0 ? (
        <EmptyState
          className="rounded-lg bg-card"
          title="No coins yet."
          hint="Search for your first one below."
        />
      ) : (
        <>
          {/* Desktop table */}
          <section className="hidden overflow-hidden rounded-lg bg-card md:block">
            {/* relative: the sr-only header label is absolute; without it the page scrolls sideways. */}
            <div className="relative overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b text-left text-xs font-medium text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-medium sm:px-5">Holding</th>
                    <th className="px-4 py-3 font-medium sm:px-5">Amount</th>
                    <th className="px-4 py-3 font-medium sm:px-5">Price</th>
                    <th className="px-4 py-3 text-right font-medium sm:px-5">
                      Return since purchase
                    </th>
                    <th className="px-4 py-3 text-right font-medium sm:px-5">Value</th>
                    <th className="w-24 px-2 py-3">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {listed.map((asset) => {
                    const i = assets.indexOf(asset);
                    return (
                      <tr key={asset.symbol}>
                        <td className="px-4 py-3 sm:px-5">
                          <div className="flex items-center gap-3">
                            <CoinAvatar symbol={asset.symbol} color={assetColors[i]} />
                            <div className="min-w-0">
                              <div className="font-medium text-foreground">{asset.name}</div>
                              <div className="mt-0.5 text-xs text-muted-foreground">
                                {asset.symbol}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 sm:px-5">
                          <div className="font-figure text-foreground">
                            {formatQuantity(asset.amount, 8)} {asset.symbol}
                          </div>
                          {asset.bySource.length > 1 && (
                            <div className="mt-1 flex flex-wrap gap-1.5">
                              {asset.bySource.map((s) => (
                                <span
                                  key={s.source}
                                  className="inline-flex items-center rounded-sm bg-muted px-2 py-0.5 text-xs text-muted-foreground"
                                >
                                  {sourceLabel(s.source)}: {formatQuantity(s.amount, 8)}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 font-figure text-foreground sm:px-5">
                          {formatPrice(asset)}
                        </td>
                        <td className="px-4 py-3 text-right sm:px-5">
                          <ReturnDetail
                            perf={perf}
                            holdingKey={asset.symbol}
                            name={asset.name}
                            quantity={asset.amount}
                          />
                        </td>
                        <td className="px-4 py-3 text-right font-figure text-foreground sm:px-5">
                          {formatEur(asset.valueEur)}
                        </td>
                        <td className="px-2 py-1 text-right">
                          <div className="flex justify-end">
                            <TradesButton
                              perf={perf}
                              holdingKey={asset.symbol}
                              name={asset.name}
                              quantity={asset.amount}
                              iconOnly
                            />
                            <AssetEdits
                              asset={asset}
                              tradesMatch={tradesMatchHeld(perf, asset.symbol)}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Mobile rows: coin and amount left, value and return right; tap for price and edit.
              The title says once what the green and red under each value measure. */}
          <SectionTitle
            className="md:hidden"
            action={<span className="text-xs text-muted-foreground">Return since purchase</span>}
          >
            Coins
          </SectionTitle>
          <GroupedList className="md:hidden">
            {listed.map((asset) => (
              <HoldingRow
                key={asset.symbol}
                avatar={
                  <CoinAvatar symbol={asset.symbol} color={assetColors[assets.indexOf(asset)]} />
                }
                name={asset.name}
                amount={
                  <span className="font-figure">
                    {formatQuantity(asset.amount, 8)} {asset.symbol}
                  </span>
                }
                value={formatEur(asset.valueEur)}
                returnText={<ReturnText perf={perf} holdingKey={asset.symbol} />}
              >
                <DetailRow label="Price">
                  <span className="font-figure">{formatPrice(asset)}</span>
                </DetailRow>
                <DetailRow label="Return since purchase">
                  <ReturnDetail
                    perf={perf}
                    holdingKey={asset.symbol}
                    name={asset.name}
                    quantity={asset.amount}
                  />
                </DetailRow>
                {/* One line per source; the ones you entered yourself can be edited. */}
                {asset.bySource.map((s) => (
                  <DetailRow key={s.source} label={sourceLabel(s.source)}>
                    <span className="font-figure">
                      {formatQuantity(s.amount, 8)} {asset.symbol}
                    </span>
                  </DetailRow>
                ))}
                {/* Under the details, so every value above lines up on the right. */}
                {asset.bySource
                  .filter((s) => isEditableCryptoSource(s.source))
                  .map((s) => (
                    <div key={`edit-${s.source}`} className="flex py-1">
                      <EditHolding
                        target={{ kind: "crypto", symbol: asset.symbol, source: s.source }}
                        name={
                          asset.bySource.length > 1
                            ? `${asset.name} (${sourceLabel(s.source)})`
                            : asset.name
                        }
                        quantity={s.amount}
                        tradesMatch={tradesMatchHeld(perf, asset.symbol)}
                        label={
                          asset.bySource.length > 1
                            ? `Edit ${sourceLabel(s.source)} amount`
                            : "Edit amount"
                        }
                      />
                    </div>
                  ))}
                {/* Empty when the return itself still opens the trades. */}
                <div className="flex py-1 empty:hidden">
                  <TradesButton
                    perf={perf}
                    holdingKey={asset.symbol}
                    name={asset.name}
                    quantity={asset.amount}
                  />
                </div>
              </HoldingRow>
            ))}
            {/* The list's last row on a phone, as iOS lists end with "Show more". */}
            {small.length > 0 && (
              <button
                type="button"
                onClick={() => setShowSmall((v) => !v)}
                aria-expanded={showSmall}
                className="flex min-h-11 w-full items-center px-4 text-left text-[0.9375rem] text-muted-foreground transition-colors hover:bg-accent"
              >
                {smallLabel}
              </button>
            )}
          </GroupedList>
          {small.length > 0 && (
            <button
              type="button"
              onClick={() => setShowSmall((v) => !v)}
              aria-expanded={showSmall}
              className="mt-3 inline-flex min-h-11 items-center text-sm text-muted-foreground underline decoration-hairline underline-offset-4 hover:text-foreground max-md:hidden"
            >
              {smallLabel}
            </button>
          )}
          {hasCoinbase && (
            <p className="mt-2 px-4 text-xs text-muted-foreground md:px-0">Coinbase syncs daily.</p>
          )}
        </>
      )}

      {unpriced.length > 0 && (
        <p className="mt-2 px-4 text-xs text-muted-foreground md:px-0">{unpricedNote(unpriced)}</p>
      )}

      {/* With something held, adding and importing live behind the "+" (phone) or Add (desktop). */}
      {!query.isPending && assets.length === 0 && <TradesImport perf={perf} />}

      {/* Under the holdings and the import that fills it: the holdings are the everyday task. */}
      {!query.isPending && (
        <InvestmentIncome
          events={perf.events}
          trades={[...perf.tradesByKey.values()].flat()}
          page="crypto"
        />
      )}

      {/* Coinbase coins come back on their own when the sync sees them again. */}
      <SoldHoldings
        items={(query.data ?? []).flatMap((row) =>
          row.amount === 0 && row.asset_symbol && row.source && isEditableCryptoSource(row.source)
            ? [
                {
                  key: `${row.asset_symbol}:${row.source}`,
                  name: `${row.name ?? row.asset_symbol} (${sourceLabel(row.source)})`,
                  target: { kind: "crypto" as const, symbol: row.asset_symbol, source: row.source },
                },
              ]
            : [],
        )}
      />

      {!query.isPending && assets.length === 0 && (
        <div className="mt-6">
          <AddHoldingPanel kind="crypto" defaultOpen />
        </div>
      )}
    </div>
  );
}

// One edit control per source you entered yourself; Coinbase amounts come from the sync.
function AssetEdits({ asset, tradesMatch }: { asset: AssetGroup; tradesMatch: boolean }) {
  const editable = asset.bySource.filter((s) => isEditableCryptoSource(s.source));
  // A synced coin has no edit: keep its slot, so the Trades icons line up row to row.
  if (editable.length === 0) return <span aria-hidden className="inline-block size-11 shrink-0" />;
  return (
    <>
      {editable.map((s) => (
        <EditHolding
          key={s.source}
          target={{ kind: "crypto", symbol: asset.symbol, source: s.source }}
          name={asset.bySource.length > 1 ? `${asset.name} (${sourceLabel(s.source)})` : asset.name}
          quantity={s.amount}
          tradesMatch={tradesMatch}
        />
      ))}
    </>
  );
}
