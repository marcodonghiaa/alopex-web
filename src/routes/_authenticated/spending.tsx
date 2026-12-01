import { dateLocale } from "@/lib/locale";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { CategoryAvatar } from "@/components/category-avatar";
import { CategoryRow } from "@/components/spending/category-row";
import { supabase } from "@/integrations/supabase/client";
import { formatISODate, monthBounds } from "@/lib/date";
import { categoryColor, SORTING_WINDOW_MS, UNCATEGORIZED_LABEL } from "@/lib/categories";
import { shareSummary } from "@/lib/chart-summary";
import { categorySpend, sharePercent, spendChange, type MonthlySpendRow } from "@/lib/spending";
import { TONE_TEXT } from "@/lib/tone";
import {
  formatEur,
  monthFromParam,
  monthParam,
  monthSearch,
  startOfMonth,
} from "@/lib/transactions";
import { PhoneBarTitle } from "@/components/phone-bar-action";
import { SpendSheet } from "@/components/spending/spend-sheet";
import { bankPurchase, type Purchase } from "@/lib/category-purchases";
import { MonthSwitcher } from "@/components/month-switcher";
import { HeadlineFigure } from "@/components/headline-figure";
import { Stripes } from "@/components/share-bar";
import { EmptyState } from "@/components/empty-state";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { GroupedList, SectionTitle } from "@/components/ui/grouped-list";
import { Skeleton } from "@/components/ui/skeleton";

export const Route = createFileRoute("/_authenticated/spending")({
  head: () => ({
    meta: [
      { title: "Spend by Category — Alopex" },
      {
        name: "description",
        content: "See how much you spent per category, month by month.",
      },
      { property: "og:title", content: "Spend by Category — Alopex" },
      {
        property: "og:description",
        content: "See how much you spent per category, month by month.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  // ?month=YYYY-MM: the month to open on (Cash flow's rows link here with the month they show).
  validateSearch: monthSearch,
  component: SpendingPage,
});

interface RegretRow {
  category: string | null;
  personal_signed_amount_eur: number | null;
  signed_amount_eur: number | null;
  entry_reference: string | null;
  creditor_name: string | null;
  booking_date: string | null;
}

interface RegretGroup {
  category: string;
  total: number;
  count: number;
  /** Newest first. */
  purchases: Array<Purchase>;
}

async function fetchSpendForMonth(month: Date): Promise<Array<MonthlySpendRow>> {
  const { data, error } = await supabase
    .from("v_spend_by_category_monthly")
    .select("month,category,spend_eur")
    .eq("month", formatISODate(startOfMonth(month)));
  if (error) throw error;
  return (data ?? []) as Array<MonthlySpendRow>;
}

// Scoped to the selected month, like the rest of the page.
async function fetchRegretSpend(month: Date): Promise<Array<RegretGroup>> {
  const { start, end } = monthBounds(month);
  const { data, error } = await supabase
    .from("v_transactions_eur")
    .select(
      "category,personal_signed_amount_eur,signed_amount_eur,entry_reference,creditor_name,booking_date",
    )
    .eq("worth_it", "no")
    .eq("flow_type", "spend") // a refunded charge was money back, not a regret
    .lt("personal_signed_amount_eur", 0) // one others owe all of cost me nothing
    .gte("booking_date", start)
    .lt("booking_date", end);
  if (error) throw error;
  const byCategory = new Map<string, RegretGroup>();
  for (const row of (data ?? []) as Array<RegretRow>) {
    const category = row.category ?? UNCATEGORIZED_LABEL;
    const purchase = bankPurchase(row);
    const amount = purchase.amount;
    const existing = byCategory.get(category);
    if (existing) {
      existing.total += amount;
      existing.count += 1;
      existing.purchases.push(purchase);
    } else {
      byCategory.set(category, { category, total: amount, count: 1, purchases: [purchase] });
    }
  }
  const groups = Array.from(byCategory.values()).sort((a, b) => b.total - a.total);
  for (const g of groups) g.purchases.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  return groups;
}

// Whether the month has rows without a category that the sync added in the last 30 minutes:
// post-sync sorts them 15 minutes after each sync, so Uncategorized says they're on their way.
async function fetchSorting(month: Date): Promise<boolean> {
  const { start, end } = monthBounds(month);
  const { data, error } = await supabase
    .from("v_transactions_eur")
    .select("entry_reference")
    .is("category", null)
    .gte("created_at", new Date(Date.now() - SORTING_WINDOW_MS).toISOString())
    .gte("booking_date", start)
    .lt("booking_date", end)
    .limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

function SpendingPage() {
  const search = Route.useSearch();
  const [month, setMonth] = useState<Date>(() => monthFromParam(search.month));
  // The month goes into the address (like Activity drops ?highlight), so Back from a purchase
  // opened in Activity lands on this month again; the current month keeps a bare /spending.
  useEffect(() => {
    const url = new URL(window.location.href);
    const shown = url.searchParams.get("month") ?? monthParam(startOfMonth(new Date()));
    if (shown === monthParam(month)) return;
    url.searchParams.set("month", monthParam(month));
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, [month]);

  const spendQuery = useQuery({
    queryKey: ["spend-by-category", formatISODate(month)],
    queryFn: () => fetchSpendForMonth(month),
  });

  // Last month, for "is that normal?": same view and cache key as when you step back to it.
  const prevMonth = new Date(month.getFullYear(), month.getMonth() - 1, 1);
  const prevSpendQuery = useQuery({
    queryKey: ["spend-by-category", formatISODate(prevMonth)],
    queryFn: () => fetchSpendForMonth(prevMonth),
  });

  const regretQuery = useQuery({
    queryKey: ["worth-it-regret", formatISODate(month)],
    queryFn: () => fetchRegretSpend(month),
  });
  const regretRows = regretQuery.data ?? [];

  const rows = useMemo(() => categorySpend(spendQuery.data ?? []), [spendQuery.data]);
  const hasUncategorized = rows.some((r) => r.category === UNCATEGORIZED_LABEL);
  const sortingQuery = useQuery({
    queryKey: ["spend-sorting", formatISODate(month)],
    queryFn: () => fetchSorting(month),
    enabled: hasUncategorized,
  });
  const total = rows.reduce((sum, r) => sum + r.spend_eur, 0);
  const prevTotal = categorySpend(prevSpendQuery.data ?? []).reduce((s, r) => s + r.spend_eur, 0);
  const change = prevSpendQuery.data ? spendChange(total, prevTotal) : null;

  const monthLabel = month.toLocaleDateString(dateLocale(), {
    month: "long",
    year: "numeric",
  });

  const prevMonthName = prevMonth.toLocaleDateString("en-GB", { month: "long" });
  const goToPrevMonth = () => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1));

  const canGoNext = month < startOfMonth(new Date());
  // The running month is only part spent: against all of last month it always reads as a drop,
  // so it says "So far" and its chip stays neutral.
  const running = !canGoNext;
  const monthShort = month.toLocaleDateString(dateLocale(), { month: "short", year: "numeric" });

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-8 md:py-12">
      {/* Rows read name-to-amount at a glance only this wide; the stripes were already. */}
      <div className="max-w-2xl">
        {/* The page's name on a desktop; on a phone the top bar names it, with the month. */}
        <h1 className="mb-1 text-[0.9375rem] text-muted-foreground max-md:sr-only">Spending</h1>
        <PhoneBarTitle>{`Spending · ${monthShort}`}</PhoneBarTitle>

        {spendQuery.isError && (
          <Alert className="mb-6">Couldn't load spending data: {spendQuery.error.message}</Alert>
        )}

        {regretQuery.isError && (
          <Alert className="mb-6">
            Couldn't load your "worth it?" answers: {regretQuery.error.message}
          </Alert>
        )}

        <MonthSwitcher
          className="mb-6"
          label={monthLabel}
          onPrev={goToPrevMonth}
          onNext={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
          canGoNext={canGoNext}
        />

        {/* A failed load shows only the alert above: no spending is not the same as no data. */}
        {spendQuery.isPending ? (
          <SpendingSkeleton />
        ) : spendQuery.data === undefined ? null : rows.length === 0 ? (
          <EmptyState
            title={`No spending recorded for ${monthLabel}.`}
            action={
              <div className="flex flex-col items-center gap-2">
                <Button variant="quiet" onClick={goToPrevMonth} className="bg-muted">
                  Previous month
                </Button>
                <Link
                  to="/settings/import"
                  hash="spending"
                  className="inline-flex min-h-11 items-center text-sm text-primary underline-offset-2 hover:underline"
                >
                  Import past months from a spreadsheet
                </Link>
              </div>
            }
          />
        ) : (
          <>
            {/* Headline: the month's spend, then how it splits by category */}
            <section aria-label={`Spent in ${monthLabel}`} className="mb-8">
              <p className="text-[0.9375rem] text-muted-foreground">
                {running ? "So far" : "Spent"}
              </p>
              {/* The change chip as on Net Worth: less spent reads green */}
              <div className="mt-1">
                <HeadlineFigure
                  value={total}
                  currency="EUR"
                  change={
                    change
                      ? {
                          value: change.delta,
                          percent: change.delta / prevTotal,
                          className: TONE_TEXT[running ? "neutral" : change.tone],
                        }
                      : undefined
                  }
                />
              </div>
              {change && (
                <p className="mt-1 text-[0.8125rem] text-muted-foreground">
                  {running ? `vs all of ${prevMonthName}` : `vs ${prevMonthName}`}
                </p>
              )}
              {/* The stripes show the split at a glance; each row below names its own share */}
              <div className="mt-5">
                <Stripes
                  label={shareSummary(
                    "Spend by category",
                    rows.map((r) => ({ label: r.category, value: r.spend_eur })),
                  )}
                  shares={rows.map((r) => ({
                    label: r.category,
                    value: r.spend_eur,
                    color: categoryColor(r.category),
                  }))}
                />
              </div>
            </section>

            {/* Breakdown list */}
            <GroupedList>
              <ul className="divide-y divide-hairline">
                {rows.map((row) => (
                  <CategoryRow
                    key={row.category}
                    category={row.category}
                    total={row.spend_eur}
                    share={sharePercent(row.spend_eur, total)}
                    month={month}
                    sorting={row.category === UNCATEGORIZED_LABEL && sortingQuery.data === true}
                  />
                ))}
              </ul>
            </GroupedList>
          </>
        )}

        <RegretCard groups={regretRows} month={month} />
      </div>
    </div>
  );
}

// The page's shape while it loads: the figure, the stripes, and rows (avatar and two lines).
function SpendingSkeleton() {
  return (
    <div aria-label="Loading spending" role="status">
      <Skeleton className="mb-2 h-4 w-12" />
      <Skeleton className="mb-5 h-10 w-48" />
      <Skeleton className="mb-8 h-2 w-full" />
      <GroupedList>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} data-skeleton-row className="flex items-center gap-3 px-4 py-3 sm:px-5">
            <Skeleton className="size-10 shrink-0 rounded-full" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-3.5 w-1/3" />
              <Skeleton className="h-3 w-12" />
            </div>
            <Skeleton className="h-3.5 w-16" />
          </div>
        ))}
      </GroupedList>
    </div>
  );
}

// Purchases answered "not worth it", as their own card: a category drills in to its purchases
// in a sheet, and each one opens in Activity on its row.
function RegretCard({ groups, month }: { groups: Array<RegretGroup>; month: Date }) {
  // The group stays picked after the sheet closes, so the sheet can slide away with its rows.
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  if (groups.length === 0) return null;
  const total = groups.reduce((sum, g) => sum + g.total, 0);
  const openGroup = groups.find((g) => g.category === picked);
  return (
    <section aria-label="Not worth it" className="mt-8">
      <SectionTitle variant="label">{`Not worth it · ${formatEur(total)}`}</SectionTitle>
      <GroupedList>
        <ul className="divide-y divide-hairline">
          {groups.map((g) => (
            <li key={g.category}>
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => {
                  setPicked(g.category);
                  setOpen(true);
                }}
                className="flex min-h-11 w-full items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors hover:bg-accent/40 active:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-5"
              >
                <CategoryAvatar category={g.category === UNCATEGORIZED_LABEL ? null : g.category} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-foreground">{g.category}</span>
                  <span className="block text-xs text-muted-foreground">
                    {purchaseCount(g.count)}
                  </span>
                </span>
                <span className="font-figure shrink-0 text-foreground">{formatEur(g.total)}</span>
                <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      </GroupedList>
      {openGroup && (
        <SpendSheet
          open={open}
          onOpenChange={setOpen}
          category={openGroup.category}
          caption={`${purchaseCount(openGroup.count)} not worth it`}
          total={openGroup.total}
          month={month}
          purchases={openGroup.purchases}
          activityLabel={`All ${openGroup.category} in ${month.toLocaleDateString("en-GB", { month: "long" })}`}
        />
      )}
    </section>
  );
}

const purchaseCount = (n: number) => `${n} purchase${n === 1 ? "" : "s"}`;
