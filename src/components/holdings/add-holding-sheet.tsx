import { useState } from "react";
import { Plus } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { GroupedList } from "@/components/ui/grouped-list";
import { PhoneBarAction } from "@/components/phone-bar-action";
import { useMediaQuery } from "@/lib/use-is-mobile";
import { AddHoldingPanel } from "./add-holding-panel";
import { ImportTrades } from "./import-trades";
import type { usePerformance } from "@/lib/use-performance";

const TITLE = { stock: "Add an investment", crypto: "Add a coin" } as const;

/**
 * One sheet to add a holding or import trades. Phone: "+" in the top bar, the iOS place for a
 * page's main action, and the sheet rises from the bottom. Desktop: an "Add" button where this
 * sits (the page header), and the sheet slides in from the side.
 */
export function AddHoldingSheet({
  kind,
  perf,
}: {
  kind: "stock" | "crypto";
  perf: ReturnType<typeof usePerformance>;
}) {
  const [open, setOpen] = useState(false);
  const wide = useMediaQuery("(min-width: 768px)");
  const title = TITLE[kind];
  return (
    <>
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
      </PhoneBarAction>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="max-md:hidden"
      >
        <Plus aria-hidden />
        {title}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side={wide ? "right" : "bottom"}
          aria-describedby={undefined}
          className={
            wide
              ? "gap-0 overflow-y-auto bg-background p-6 sm:max-w-md [&>button]:size-11"
              : "max-h-[88dvh] gap-0 overflow-y-auto rounded-t-xl border-0 bg-background px-4 pt-2 pb-[calc(1.5rem+env(safe-area-inset-bottom))] [&>button]:size-11"
          }
        >
          {!wide && (
            <div aria-hidden className="mx-auto mb-3 h-1 w-9 rounded-md bg-muted-foreground/40" />
          )}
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
    </>
  );
}
