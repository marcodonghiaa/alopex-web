import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { CategoryAvatar } from "@/components/category-avatar";
import { Alert } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { supabase } from "@/integrations/supabase/client";
import { UNCATEGORIZED_LABEL } from "@/lib/categories";
import { formatDay, monthBounds } from "@/lib/date";
import { cleanMerchantName } from "@/lib/merchant-name";
import { readPages } from "@/lib/read-pages";
import { useIsMobile } from "@/lib/use-is-mobile";
import {
  SHARE_PREFIX,
  UNCATEGORIZED,
  formatEur,
  monthParam,
  personalAmountEur,
} from "@/lib/transactions";

/** One purchase in a Spending drill-in: my share, in euros. */
export interface Purchase {
  /** Its Activity row (entry_reference), to open it there. */
  ref: string | null;
  name: string | null;
  date: string | null;
  amount: number;
}

interface BankRow {
  entry_reference: string;
  creditor_name: string | null;
  booking_date: string | null;
  personal_signed_amount_eur: number | null;
  signed_amount_eur: number | null;
}

interface ShareRow {
  id: number | string;
  description: string | null;
  booking_date: string | null;
  amount_eur: number | null;
}

/**
 * The purchases behind one category's month on Spending, newest first: the same rows
 * v_spend_by_category_monthly adds up (bank spend that cost me something, plus my Splitwise
 * shares), so the list sums to the row's total. A month imported from a spreadsheet has none.
 */
export async function fetchCategoryPurchases(
  month: Date,
  category: string,
): Promise<Array<Purchase>> {
  const { start, end } = monthBounds(month);
  const none = category === UNCATEGORIZED_LABEL;
  const bank = readPages<BankRow>((from, to) => {
    const q = supabase
      .from("v_transactions_eur")
      .select(
        "entry_reference,creditor_name,booking_date,personal_signed_amount_eur,signed_amount_eur",
      )
      .eq("flow_type", "spend")
      .lt("personal_signed_amount_eur", 0);
    return (none ? q.is("category", null) : q.eq("category", category))
      .gte("booking_date", start)
      .lt("booking_date", end)
      .order("booking_date", { ascending: false })
      .order("entry_reference", { ascending: false })
      .order("account_uid", { ascending: false })
      .range(from, to);
  });
  const sharesQuery = supabase
    .from("v_splitwise_eur")
    .select("id,description,booking_date,amount_eur");
  const shares = (none ? sharesQuery.is("category", null) : sharesQuery.eq("category", category))
    .gte("booking_date", start)
    .lt("booking_date", end)
    .order("booking_date", { ascending: false });
  const [bankRows, sharesResult] = await Promise.all([bank, shares]);
  if (sharesResult.error) throw sharesResult.error;
  return [
    ...bankRows.map((r) => ({
      ref: r.entry_reference,
      name: cleanMerchantName(r.creditor_name),
      date: r.booking_date,
      amount: personalAmountEur(r),
    })),
    ...((sharesResult.data ?? []) as Array<ShareRow>).map((s) => ({
      ref: `${SHARE_PREFIX}${s.id}`,
      name: cleanMerchantName(s.description),
      date: s.booking_date,
      amount: Math.abs(s.amount_eur ?? 0),
    })),
  ].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
}

/**
 * A category's purchases in a sheet (Spending's drill-in, as Portfolio's holdings): bottom on a
 * phone, at the side on a desktop. Each purchase opens on its row in Activity; the last row
 * opens Activity on the whole category and month.
 */
export function SpendSheet({
  open,
  onOpenChange,
  category,
  caption,
  total,
  month,
  purchases,
  error,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  category: string;
  /** Under the title: "58% of November", "2 purchases". */
  caption: string;
  total: number;
  month: Date;
  /** Undefined while loading. */
  purchases: Array<Purchase> | undefined;
  error?: Error | null;
}) {
  const phone = useIsMobile();
  const isNone = category === UNCATEGORIZED_LABEL;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={phone ? "bottom" : "right"}
        aria-describedby={undefined}
        className={`gap-0 overflow-y-auto border-0 bg-background px-4 pt-2 pb-[calc(1.5rem+env(safe-area-inset-bottom))] [&>button]:size-11 ${phone ? "max-h-[88dvh] rounded-t-xl" : "pt-6"}`}
      >
        {phone && (
          <div aria-hidden className="mx-auto mb-3 h-1 w-9 rounded-md bg-muted-foreground/40" />
        )}
        <SheetHeader className="mb-4 flex-row items-center gap-3 space-y-0 pr-10 text-left">
          <CategoryAvatar category={isNone ? null : category} />
          <div className="min-w-0">
            <SheetTitle className="text-lg leading-snug break-words">{category}</SheetTitle>
            <p className="truncate font-figure text-sm text-muted-foreground">{caption}</p>
          </div>
        </SheetHeader>
        <p className="mb-4 font-figure text-3xl font-semibold text-foreground">
          {formatEur(total)}
        </p>
        {error ? (
          <Alert>Couldn't load the purchases: {error.message}</Alert>
        ) : purchases === undefined ? (
          <div aria-label="Loading purchases" className="space-y-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-16" />
            ))}
          </div>
        ) : (
          <ul className="divide-y divide-hairline overflow-hidden rounded-lg bg-card">
            {purchases.length === 0 && (
              <li className="px-4 py-3 text-sm text-muted-foreground">
                No single purchases: this total was imported from a spreadsheet.
              </li>
            )}
            {purchases.map((p, i) => (
              <li key={p.ref ?? i}>
                <Link
                  to="/transactions"
                  // Activity scrolls to the purchase itself; a reset to the top would undo it.
                  resetScroll={false}
                  search={{ month: monthParam(month), ...(p.ref ? { highlight: p.ref } : {}) }}
                  className="flex min-h-16 items-center gap-3 px-4 py-3 text-sm transition-colors active:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                  <CategoryAvatar category={isNone ? null : category} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.9375rem] font-medium text-foreground">
                      {p.name ?? "—"}
                    </span>
                    {p.date && (
                      <span className="block text-xs text-muted-foreground">
                        {formatDay(p.date)}
                      </span>
                    )}
                  </span>
                  <span className="font-figure shrink-0 text-foreground">
                    {formatEur(p.amount)}
                  </span>
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                </Link>
              </li>
            ))}
            <li>
              <Link
                to="/transactions"
                search={{ category: isNone ? UNCATEGORIZED : category, month: monthParam(month) }}
                className="flex min-h-11 items-center gap-3 px-4 py-2.5 text-sm text-primary transition-colors active:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              >
                <span className="flex-1">Open in Activity</span>
                <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          </ul>
        )}
      </SheetContent>
    </Sheet>
  );
}
