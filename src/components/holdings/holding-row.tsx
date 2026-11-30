import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";

/**
 * A holding on a phone: name and amount left, value and return right. Tapping the row opens its
 * details (price, return's trades, edit) in a sheet, as an iOS list drills in, instead of
 * unfolding under the row inside a group that already unfolded.
 */
export function HoldingRow({
  avatar,
  name,
  title,
  amount,
  value,
  returnText,
  children,
}: {
  avatar?: ReactNode;
  name: string;
  /** The full name, when `name` is shortened. */
  title?: string | undefined;
  amount: ReactNode;
  value: string;
  returnText: ReactNode;
  /** The details shown when the row is open: DetailRow lines. */
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-accent"
      >
        {avatar}
        <span className="min-w-0 flex-1">
          <span
            className="line-clamp-2 text-[0.9375rem] font-medium break-words text-foreground"
            title={title}
          >
            {name}
          </span>
          <span className="block truncate text-xs text-muted-foreground">{amount}</span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block font-figure text-[0.9375rem] text-foreground">{value}</span>
          <span className="block text-sm">{returnText}</span>
        </span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="bottom"
          aria-describedby={undefined}
          className="max-h-[88dvh] gap-0 overflow-y-auto rounded-t-xl border-0 bg-background px-4 pt-2 pb-[calc(1.5rem+env(safe-area-inset-bottom))] [&>button]:size-11"
        >
          <div aria-hidden className="mx-auto mb-3 h-1 w-9 rounded-md bg-muted-foreground/40" />
          <SheetHeader className="mb-4 flex-row items-center gap-3 space-y-0 pr-10 text-left">
            {avatar}
            <div className="min-w-0">
              <SheetTitle className="text-lg leading-snug break-words">{title ?? name}</SheetTitle>
              <p className="truncate text-sm text-muted-foreground">{amount}</p>
            </div>
          </SheetHeader>
          <p className="mb-4">
            <span className="block font-figure text-3xl font-semibold text-foreground">
              {value}
            </span>
            <span className="block text-[0.9375rem]">{returnText}</span>
          </p>
          <dl className="divide-y divide-hairline rounded-lg bg-card px-4 text-sm">{children}</dl>
        </SheetContent>
      </Sheet>
    </>
  );
}

/** One label and value in an open HoldingRow, 44px tall so a value that is a button fits. */
export function DetailRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-3">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 items-center gap-1 text-right">{children}</dd>
    </div>
  );
}
