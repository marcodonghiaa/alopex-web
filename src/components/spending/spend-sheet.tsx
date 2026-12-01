import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { CategoryAvatar } from "@/components/category-avatar";
import { Alert } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { UNCATEGORIZED_LABEL } from "@/lib/categories";
import { formatDay } from "@/lib/date";
import type { Purchase } from "@/lib/category-purchases";
import { useIsMobile } from "@/lib/use-is-mobile";
import { cn } from "@/lib/utils";
import { UNCATEGORIZED, formatEur, monthParam } from "@/lib/transactions";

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
  activityLabel = "Open in Activity",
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
  /** The last row, to Activity on the whole category and month. Name it when the sheet lists
   *  only some of those (e.g. the ones not worth it). */
  activityLabel?: string;
}) {
  const phone = useIsMobile();
  const isNone = category === UNCATEGORIZED_LABEL;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={phone ? "bottom" : "right"}
        aria-describedby={undefined}
        className={cn(
          // Only the body scrolls: the title and close button stay in view down a long list.
          "flex flex-col gap-0 overflow-hidden bg-background px-4 [&>button]:size-11",
          phone ? "max-h-[88dvh] rounded-t-xl border-0 pt-2" : "border-0 border-l pt-6",
        )}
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
        <div
          data-sheet-body
          className="-mx-4 min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
        >
          <p className="mb-4 font-figure text-3xl font-semibold text-foreground">
            {formatEur(total)}
          </p>
          {error ? (
            <Alert>Couldn't load the purchases: {error.message}</Alert>
          ) : purchases === undefined ? (
            <div role="status" aria-label="Loading purchases" className="space-y-2">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-16" />
              ))}
            </div>
          ) : (
            <ul className="divide-y divide-hairline overflow-hidden rounded-lg bg-card">
              {purchases.length === 0 ? (
                <li className="px-4 py-3 text-sm text-muted-foreground">
                  No single purchases: this total was imported from a spreadsheet.
                </li>
              ) : (
                // A spreadsheet month keeps its imported total beside any Splitwise shares.
                purchases.reduce((sum, p) => sum + p.amount, 0) < total - 0.005 && (
                  <li className="px-4 py-3 text-sm text-muted-foreground">
                    Part of this total was imported from a spreadsheet.
                  </li>
                )
              )}
              {purchases.map((p, i) => (
                <li key={`${p.ref ?? ""}|${i}`}>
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
            </ul>
          )}
          {/* Also when the list fails: Activity is still a way to the purchases. */}
          <Link
            to="/transactions"
            search={{ category: isNone ? UNCATEGORIZED : category, month: monthParam(month) }}
            className="mt-3 flex min-h-11 items-center gap-3 rounded-lg bg-card px-4 py-2.5 text-sm text-primary transition-colors active:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          >
            <span className="flex-1">{activityLabel}</span>
            <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          </Link>
        </div>
      </SheetContent>
    </Sheet>
  );
}
