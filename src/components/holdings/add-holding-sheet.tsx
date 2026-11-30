import { useState } from "react";
import { Plus } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { GroupedList } from "@/components/ui/grouped-list";
import { PhoneBarAction } from "@/components/phone-bar-action";
import { AddHoldingPanel } from "./add-holding-panel";
import { ImportTrades } from "./import-trades";
import type { usePerformance } from "@/lib/use-performance";

const TITLE = { stock: "Add an investment", crypto: "Add a coin" } as const;

/**
 * Phone: "+" in the top bar opens one sheet to add a holding or import trades, the iOS place for a
 * page's main action. Desktop keeps the panel and link under the holdings.
 */
export function AddHoldingSheet({
  kind,
  perf,
}: {
  kind: "stock" | "crypto";
  perf: ReturnType<typeof usePerformance>;
}) {
  const [open, setOpen] = useState(false);
  const title = TITLE[kind];
  return (
    <PhoneBarAction>
      <button
        type="button"
        aria-label={title}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="flex size-11 items-center justify-center rounded-full text-primary active:opacity-60"
      >
        <Plus aria-hidden className="size-6" strokeWidth={2.25} />
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="bottom"
          aria-describedby={undefined}
          className="max-h-[88dvh] gap-0 overflow-y-auto rounded-t-xl border-0 bg-background px-4 pt-2 pb-[calc(1.5rem+env(safe-area-inset-bottom))] [&>button]:size-11"
        >
          <div aria-hidden className="mx-auto mb-3 h-1 w-9 rounded-md bg-muted-foreground/40" />
          <SheetHeader className="mb-4 text-left">
            <SheetTitle className="text-xl">{title}</SheetTitle>
          </SheetHeader>
          <AddHoldingPanel kind={kind} bare />
          {!perf.isPending && !perf.error && (
            <GroupedList className="mt-6">
              <ImportTrades kind={kind} saved={[...perf.tradesByKey.values()].flat()} asRow />
            </GroupedList>
          )}
        </SheetContent>
      </Sheet>
    </PhoneBarAction>
  );
}
