import { useRef, useState } from "react";
import { ChevronRight, FileUp, Plus } from "lucide-react";
import { PhoneBarAction } from "@/components/phone-bar-action";
import { GroupedList } from "@/components/ui/grouped-list";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";

/**
 * Phone: the Activity page's "+" in the top bar (iOS's place for a page's main action). It opens a
 * small sheet with both ways in: type one in, or import a statement.
 */
export function AddMenu({ onAdd, onImport }: { onAdd: () => void; onImport: () => void }) {
  const [open, setOpen] = useState(false);
  // The pick opens its dialog once this sheet has closed, so the sheet doesn't hand focus back
  // to "+" (which would close the dialog as a focus outside).
  const next = useRef<(() => void) | null>(null);
  const pick = (then: () => void) => {
    next.current = then;
    setOpen(false);
  };
  const rows = [
    {
      label: "Add a transaction",
      hint: "Cash, or a bank that isn't linked",
      icon: Plus,
      then: onAdd,
    },
    { label: "Import a statement", hint: "A file from your bank", icon: FileUp, then: onImport },
  ];
  return (
    <>
      <PhoneBarAction>
        <button
          type="button"
          aria-label="Add or import"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
          className="flex size-11 items-center justify-center rounded-full text-primary active:opacity-60"
        >
          <Plus aria-hidden className="size-6" strokeWidth={2.25} />
        </button>
      </PhoneBarAction>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="bottom"
          aria-describedby={undefined}
          onCloseAutoFocus={(e) => {
            const then = next.current;
            next.current = null;
            if (!then) return;
            e.preventDefault();
            then();
          }}
          className="gap-0 rounded-t-xl border-0 bg-background px-4 pt-2 pb-[calc(1.5rem+env(safe-area-inset-bottom))] [&>button]:size-11"
        >
          <div aria-hidden className="mx-auto mb-3 h-1 w-9 rounded-md bg-muted-foreground/40" />
          <SheetHeader className="mb-4 text-left">
            <SheetTitle className="text-xl">Add</SheetTitle>
          </SheetHeader>
          <GroupedList>
            {rows.map((r) => (
              <button
                key={r.label}
                type="button"
                onClick={() => pick(r.then)}
                className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left active:bg-accent"
              >
                <r.icon aria-hidden className="size-5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[0.9375rem] text-foreground">{r.label}</span>
                  <span className="block text-xs text-muted-foreground">{r.hint}</span>
                </span>
                <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              </button>
            ))}
          </GroupedList>
        </SheetContent>
      </Sheet>
    </>
  );
}
