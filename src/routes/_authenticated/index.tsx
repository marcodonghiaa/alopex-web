import { formatNumber, numberFormat } from "@/lib/locale";
import { Link, createFileRoute } from "@tanstack/react-router";
import { formatMoney as formatPayment } from "@/lib/transactions";
import { useQuery } from "@tanstack/react-query";
import { isUnimportedSale, unexplainedCreditsQuery } from "@/lib/unexplained-credits";
import { useMemo, useState } from "react";
import { trendSummary } from "@/lib/chart-summary";
import { supabase } from "@/integrations/supabase/client";
import { WelcomeCard, useWelcomeChecklistShown } from "@/components/import/welcome-card";
import { AllocationChart } from "@/components/allocation-chart";
import { HeadlineFigure } from "@/components/headline-figure";
import { formatDay } from "@/lib/date";
import { ValueChart } from "@/components/value-chart";
import { SegmentedControl } from "@/components/segmented-control";
import { CHART_RANGES, RANGE_LABEL, chartPoints, inRange, type ChartRange } from "@/lib/net-worth";
import { netWorthQuery, useNetWorthSources } from "@/lib/net-worth-queries";
import { TONE_TEXT, toneOf } from "@/lib/tone";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/empty-state";
import { ActionMenu, type ActionRow } from "@/components/transactions/add-menu";
import { buttonVariants } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { GroupedList } from "@/components/ui/grouped-list";
import { Check, ChevronDown, FileUp, Landmark, LineChart } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { useSyncStatus } from "@/components/health/use-health";
import { RETURN_NOISE_BAND } from "@/lib/performance";

type FxRate = { date: string; currency: string; rate_to_eur: number };

export const Route = createFileRoute("/_authenticated/")({
  head: () => ({
    meta: [
      { title: "Net Worth — Alopex" },
      {
        name: "description",
        content: "Track your net worth over time with daily snapshots and currency conversion.",
      },
      { property: "og:title", content: "Net Worth — Alopex" },
      {
        property: "og:description",
        content: "Track your net worth over time with daily snapshots and currency conversion.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  // Start the request as the page's code loads (or a finger lands on its tab), not after it renders.
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(netWorthQuery);
  },
  component: NetWorthPage,
});

type Currency = "EUR" | "USD" | "GBP";
const CURRENCIES: Array<Currency> = ["EUR", "USD", "GBP"];

async function fetchLatestFxRates(): Promise<Record<string, FxRate>> {
  // Latest fx_rates row per non-EUR currency.
  const { data, error } = await supabase
    .from("fx_rates")
    .select("date,currency,rate_to_eur")
    .order("date", { ascending: false })
    .limit(500);
  if (error) throw error;
  const latest: Record<string, FxRate> = {};
  for (const row of (data ?? []) as Array<FxRate>) {
    if (!(row.currency in latest)) latest[row.currency] = row;
  }
  return latest;
}

/**
 * A sale the user named by hand but hasn't imported: the money is in the bank and the investment is
 * still in the portfolio, so the figure above counts it twice.
 */
function UnimportedSales() {
  const credits = useQuery(unexplainedCreditsQuery);
  const sales = (credits.data ?? []).filter(isUnimportedSale);
  const [first] = sales;
  if (!first) return null;
  return (
    <p className="mt-1.5 text-sm text-muted-foreground">
      Too high until you import{" "}
      {sales.length === 1
        ? `a sale of ${formatPayment(first.amount, first.currency)}`
        : `${sales.length} sales`}
      .{" "}
      <Link
        to="/transactions"
        search={{ review: true }}
        className="underline underline-offset-2 hover:text-foreground"
      >
        Import the CSV
      </Link>
    </p>
  );
}

function formatMoney(value: number, currency: Currency): string {
  return numberFormat({
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(value);
}

// The ways in to a net worth, for "+" and the empty page alike (the welcome checklist's steps).
const ADD_ROWS: Array<ActionRow> = [
  { label: "Connect a bank", hint: "Balances show at once", icon: Landmark, to: "/accounts" },
  {
    label: "Add investments",
    hint: "Stocks, ETFs, funds, bonds or crypto",
    icon: LineChart,
    to: "/portfolio",
  },
  {
    label: "Import past months",
    hint: "Net worth history from a spreadsheet",
    icon: FileUp,
    to: "/settings/import",
    hash: "net-worth",
  },
];

// Phone: the display currency is a preference, so it is a small muted button on the range line
// opening a short sheet, not a pill in the title row.
function CurrencyPicker({ value, onChange }: { value: Currency; onChange: (c: Currency) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={`Display currency: ${value}`}
        onClick={() => setOpen(true)}
        className="-my-2.5 inline-flex min-h-11 shrink-0 items-center gap-0.5 rounded-sm pl-2 text-[0.9375rem] text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring md:hidden"
      >
        {value}
        <ChevronDown aria-hidden className="size-4" />
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="bottom"
          aria-describedby={undefined}
          className="gap-0 rounded-t-xl border-0 bg-background px-4 pt-2 pb-[calc(1.5rem+env(safe-area-inset-bottom))] [&>button]:size-11"
        >
          <div aria-hidden className="mx-auto mb-3 h-1 w-9 rounded-md bg-muted-foreground/40" />
          <SheetHeader className="mb-4 text-left">
            <SheetTitle className="text-xl">Display currency</SheetTitle>
          </SheetHeader>
          <GroupedList role="radiogroup" aria-label="Display currency">
            {CURRENCIES.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={c === value}
                onClick={() => {
                  onChange(c);
                  setOpen(false);
                }}
                className="flex min-h-14 w-full items-center justify-between gap-3 px-4 text-left text-[0.9375rem] text-foreground active:bg-accent focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
              >
                {c}
                {c === value && <Check aria-hidden className="size-5 text-primary" />}
              </button>
            ))}
          </GroupedList>
        </SheetContent>
      </Sheet>
    </>
  );
}

// Loading the breakdown: its title and row-shaped placeholders, the shape that is coming.
function BreakdownSkeleton() {
  return (
    <div role="status" aria-label="Loading breakdown">
      <Skeleton className="mb-3 h-6 w-28" />
      <div className="flex flex-col items-center rounded-lg bg-card sm:flex-row sm:justify-center sm:gap-6 sm:p-4 lg:gap-10 lg:p-6">
        <Skeleton className="hidden size-36 shrink-0 rounded-full sm:block lg:size-48" />
        <div className="w-full min-w-0 flex-1 divide-y divide-hairline sm:max-w-md">
          {[0, 1, 2, 3, 4].map((i) => (
            <div
              key={i}
              data-skeleton-row
              className="flex min-h-16 items-center gap-3 px-4 py-2.5 sm:px-2"
            >
              <Skeleton className="size-10 shrink-0 rounded-full" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-3.5 w-24" />
                <Skeleton className="h-3 w-12" />
              </div>
              <Skeleton className="h-3.5 w-16" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function NetWorthPage() {
  const [currency, setCurrency] = useState<Currency>("EUR");
  const [range, setRange] = useState<ChartRange>("YTD");

  // Empty history just means no pre-snapshot data.
  const {
    live: netWorthQuery,
    history: historyQuery,
    reconstructed: reconstructedQuery,
    rows: allRows,
  } = useNetWorthSources();
  const fxQuery = useQuery({
    queryKey: ["fx-rates-latest"],
    queryFn: fetchLatestFxRates,
    staleTime: 5 * 60_000,
  });

  // Everything on this page waits for all three sources, so no figure shows from one source and
  // then changes when the next lands (the breakdown used to show older months, then jump).
  const settled =
    !netWorthQuery.isPending && !historyQuery.isPending && !reconstructedQuery.isPending;

  const snapshots = useMemo(() => netWorthQuery.data ?? [], [netWorthQuery.data]);
  const chartData = useMemo(() => inRange(chartPoints(allRows), range), [allRows, range]);
  const chartFirst = chartData.at(0);
  const latest = snapshots.at(-1);
  const sync = useSyncStatus();

  // The three sources are one request, so its failure is the alert below; the rates feed the
  // other currencies, say so when they fail.
  const extraError = fxQuery.isError ? fxQuery.error : undefined;

  const rateToEur = useMemo(() => {
    if (currency === "EUR") return 1;
    return fxQuery.data?.[currency]?.rate_to_eur ?? null;
  }, [currency, fxQuery.data]);

  // Conversion: value in target currency = total_eur / rate_to_eur(target).
  const headline = latest != null && rateToEur != null ? latest.total_eur / rateToEur : null;

  // Scrubbing the chart rewrites the headline to that day; leaving it shows today again.
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const scrubbed = scrubIndex != null ? chartData.at(scrubIndex) : undefined;

  const shownEur = scrubbed?.total_eur ?? latest?.total_eur ?? null;
  const shownValue = shownEur != null && rateToEur != null ? shownEur / rateToEur : null;
  const rangeDeltaEur = chartFirst && shownEur != null ? shownEur - chartFirst.total_eur : null;
  const rangeChange =
    rangeDeltaEur != null && chartFirst && chartFirst.total_eur !== 0
      ? rangeDeltaEur / Math.abs(chartFirst.total_eur)
      : null;

  // Nothing at all yet: one way in, not an empty figure, chart and breakdown.
  // A failed load is not an empty account: then the error says so instead.
  const empty =
    netWorthQuery.isSuccess &&
    historyQuery.isSuccess &&
    reconstructedQuery.isSuccess &&
    latest == null &&
    chartData.length === 0;
  // A new user's checklist already offers these steps: the empty state doesn't repeat them.
  const checklistShown = useWelcomeChecklistShown(historyQuery.data?.length ?? 0);
  const rangeText =
    scrubbed && chartFirst
      ? `${formatDay(chartFirst.snapshot_date)} – ${formatDay(scrubbed.snapshot_date)}`
      : RANGE_LABEL[range];

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-8 md:py-12">
      {/* Titled like the Breakdown card (iOS view board). On a phone the top bar names the page,
          as on Portfolio; a scrubbed day is named once, on the range line under the figure. */}
      <header className="mb-3 flex items-center justify-between gap-4 max-md:mb-0">
        <h1 className="text-lg font-semibold text-foreground max-md:sr-only">Net worth</h1>
        {/* Hidden (not just visually) on a phone: the range line has its own currency button. */}
        <div className="flex shrink-0 items-center gap-3 max-md:hidden">
          {/* Phone: "+" in the top bar. Desktop: an Add button here, the same menu. */}
          <ActionMenu label="Add to net worth" title="Add" rows={ADD_ROWS} desktop="Add" />
          {/* Nothing to convert on an empty page. */}
          {!empty && (
            <SegmentedControl
              label="Display currency"
              options={CURRENCIES.map((c) => ({ value: c, label: c }))}
              value={currency}
              onChange={setCurrency}
            />
          )}
        </div>
      </header>

      {netWorthQuery.isSuccess && historyQuery.isSuccess && (
        <WelcomeCard history={historyQuery.data.length} />
      )}

      {netWorthQuery.isError && (
        <Alert className="mb-6">
          Couldn't load your net worth data: {netWorthQuery.error.message}
        </Alert>
      )}

      {extraError && <Alert className="mb-6">Some data didn't load: {extraError.message}</Alert>}

      {empty ? (
        <EmptyState
          className="rounded-lg bg-card"
          title="No balances yet"
          hint="Connect a bank or add your investments to see your net worth."
          action={
            checklistShown ? undefined : (
              <div className="flex flex-wrap justify-center gap-2">
                {ADD_ROWS.slice(0, 2).map((r, k) =>
                  r.to ? (
                    <Link
                      key={r.label}
                      to={r.to}
                      className={buttonVariants({ variant: k === 0 ? "primary" : "secondary" })}
                    >
                      {r.label}
                    </Link>
                  ) : null,
                )}
              </div>
            )
          }
        />
      ) : (
        <>
          {/* Headline: the number is the screen */}
          <section aria-label="Net worth today" className="mb-6">
            <div className="min-h-12">
              {!settled || (currency !== "EUR" && fxQuery.isPending) ? (
                <Skeleton className="h-12 w-72" />
              ) : latest == null ? (
                <p className="text-sm text-muted-foreground">
                  No balances yet: connect a bank or add an investment.
                </p>
              ) : headline != null && shownValue != null ? (
                <HeadlineFigure
                  value={shownValue}
                  currency={currency}
                  change={
                    rangeDeltaEur != null && rateToEur != null
                      ? {
                          value: rangeDeltaEur / rateToEur,
                          percent: rangeChange,
                          className: TONE_TEXT[toneOf(rangeChange ?? 0, RETURN_NOISE_BAND)],
                        }
                      : undefined
                  }
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  No {currency} exchange rate available yet.
                </p>
              )}
            </div>

            {/* The range the change beside the figure covers, named once; the phone's currency
                button sits at its end (also when a currency has no rate, to switch back). */}
            {settled && latest != null && (
              <div className="mt-1 flex min-h-6 items-center justify-between gap-3">
                <p className="text-[0.9375rem] text-muted-foreground">
                  {rangeDeltaEur != null && rateToEur != null ? rangeText : null}
                </p>
                <CurrencyPicker value={currency} onChange={setCurrency} />
              </div>
            )}
            {currency !== "EUR" && headline != null && rateToEur != null && (
              <p className="mt-1 text-xs text-muted-foreground">
                1 {currency} = {formatNumber(rateToEur, 4)} EUR · ECB
              </p>
            )}
            <UnimportedSales />
          </section>

          {/* Chart: one line, no grid; scrub it to read any day */}
          <section aria-label="Net worth over time" className="mb-8">
            <div
              className="-mx-1 h-52 sm:h-80"
              role="img"
              aria-label={
                // The chart's own range and the currency on screen, not always EUR and today.
                chartFirst && chartData.length > 0
                  ? trendSummary(
                      "Net worth over time",
                      chartFirst.total_eur,
                      chartData.at(-1)!.total_eur,
                      (v) =>
                        rateToEur != null
                          ? formatMoney(v / rateToEur, currency)
                          : formatMoney(v, "EUR"),
                    )
                  : "Net worth over time"
              }
            >
              {!settled ? (
                <Skeleton className="h-full w-full" />
              ) : chartData.length === 0 ? (
                <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                  No data to chart yet.
                </div>
              ) : (
                <ValueChart
                  data={chartData}
                  dataKey="total_eur"
                  name="Net worth"
                  estimateKey="estimated_eur"
                  onScrub={setScrubIndex}
                />
              )}
            </div>

            {/* Range full width on a phone, like Portfolio and Crypto; the sync line and legend
                go under it there, and beside it from md up. */}
            <div
              data-chart-controls
              className="mt-4 gap-3 md:flex md:items-center md:justify-between"
            >
              <SegmentedControl
                label="Chart range"
                options={CHART_RANGES.map((r) => ({ value: r, label: r }))}
                value={range}
                onChange={setRange}
              />
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.8125rem] text-muted-foreground md:mt-0 md:text-xs">
                {sync &&
                  (sync.attention > 0 ? (
                    // A failing check: the line becomes the way to it.
                    <Link
                      to="/settings/overview"
                      hash="health"
                      className="inline-flex min-h-6 items-center underline decoration-hairline underline-offset-4 hover:text-foreground"
                    >
                      {sync.text} ·{" "}
                      <span className="ml-1 text-warning">
                        {sync.attention} {sync.attention === 1 ? "check needs" : "checks need"}{" "}
                        attention
                      </span>
                    </Link>
                  ) : (
                    <span>{sync.text}</span>
                  ))}
                {chartData.some((p) => p.estimated_eur != null) && (
                  <LegendDot
                    color="var(--color-muted-foreground)"
                    label="Dashed: no data those days"
                    dashed
                  />
                )}
              </div>
            </div>
          </section>

          {!settled ? (
            <BreakdownSkeleton />
          ) : (
            <AllocationChart
              history={historyQuery.data ?? []}
              snapshots={snapshots}
              reconstructed={reconstructedQuery.data ?? []}
              asOf={scrubbed?.snapshot_date}
              rangeStart={chartFirst?.snapshot_date}
              rangeLabel={rangeText}
              format={(eur) =>
                rateToEur != null ? formatMoney(eur / rateToEur, currency) : formatMoney(eur, "EUR")
              }
            />
          )}
        </>
      )}
    </div>
  );
}

function LegendDot({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        className="inline-block size-2 rounded-full"
        style={
          dashed
            ? {
                background: "transparent",
                border: `1.5px dashed ${color}`,
              }
            : { backgroundColor: color }
        }
      />
      {label}
    </span>
  );
}
