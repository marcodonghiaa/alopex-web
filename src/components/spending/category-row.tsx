import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { CategoryAvatar } from "@/components/category-avatar";
import { UNCATEGORIZED_LABEL } from "@/lib/categories";
import { formatISODate } from "@/lib/date";
import { useIsMobile } from "@/lib/use-is-mobile";
import { UNCATEGORIZED, formatEur, monthParam } from "@/lib/transactions";
import { fetchCategoryPurchases } from "@/lib/category-purchases";
import { SpendSheet } from "./spend-sheet";

const ROW =
  "flex min-h-11 w-full items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors hover:bg-accent/40 active:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-5";

// One category of the month: what, how much, its share. On a phone it drills in to the month's
// purchases in a sheet (staying on Spending); on a desktop it opens Activity on that category.
export function CategoryRow({
  category,
  total,
  share,
  month,
  sorting = false,
}: {
  category: string;
  total: number;
  /** The category's share of the month, e.g. "58%". */
  share: string;
  month: Date;
  /** Some of it is rows the sync just added that post-sync hasn't sorted yet. */
  sorting?: boolean;
}) {
  const isNone = category === UNCATEGORIZED_LABEL;
  const phone = useIsMobile();
  const [open, setOpen] = useState(false);
  // Turned sideways past md, the row becomes the desktop link: close the sheet with it, so
  // turning back doesn't pop it up again.
  const [wasPhone, setWasPhone] = useState(phone);
  if (phone !== wasPhone) {
    setWasPhone(phone);
    setOpen(false);
  }
  const purchases = useQuery({
    // Refetched on each open (staleTime 0), and under the key imports and Splitwise edits refresh.
    queryKey: ["category-transactions", formatISODate(month), category],
    queryFn: () => fetchCategoryPurchases(month, category),
    enabled: open,
  });
  const content = (
    <>
      <CategoryAvatar category={isNone ? null : category} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-foreground">{category}</span>
        <span className="block font-figure text-xs text-muted-foreground">
          {sorting ? `${share} · Sorting new transactions…` : share}
        </span>
      </span>
      <span className="font-figure shrink-0 text-foreground">{formatEur(total)}</span>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </>
  );
  if (!phone) {
    return (
      <li>
        <Link
          to="/transactions"
          search={{ category: isNone ? UNCATEGORIZED : category, month: monthParam(month) }}
          className={ROW}
        >
          {content}
        </Link>
      </li>
    );
  }
  return (
    <li>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className={ROW}>
        {content}
      </button>
      <SpendSheet
        open={open}
        onOpenChange={setOpen}
        category={category}
        caption={`${share} of ${month.toLocaleDateString("en-GB", { month: "long" })}`}
        total={total}
        month={month}
        purchases={purchases.data}
        error={purchases.error}
      />
    </li>
  );
}
