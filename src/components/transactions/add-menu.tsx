import { useRef, useState } from "react";
import { Link, type LinkProps } from "@tanstack/react-router";
import { ChevronRight, FileUp, Plus, type LucideIcon } from "lucide-react";
import { PhoneBarAction } from "@/components/phone-bar-action";
import { Button } from "@/components/ui/button";
import { GroupedList } from "@/components/ui/grouped-list";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useMediaQuery } from "@/lib/use-is-mobile";

type RowBase = { label: string; hint: string; icon: LucideIcon };
/** A menu row: `then` runs once the sheet has closed; `to` is a link to another page. */
export type ActionRow = RowBase &
  (
    | { then: () => void; to?: never }
    | { to: NonNullable<LinkProps["to"]>; hash?: string; then?: never }
  );

const ROW =
  "flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left active:bg-accent focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring";

/**
 * A page's "+" in the phone top bar (iOS's place for a page's main action), opening a small sheet
 * of ways in. With `desktop`, the page also gets a button of that name (from md up) opening the
 * same menu as a side sheet.
 */
export function ActionMenu({
  label,
  title,
  rows,
  desktop,
}: {
  /** The "+" button's name. */
  label: string;
  title: string;
  rows: Array<ActionRow>;
  desktop?: string;
}) {
  const [open, setOpen] = useState(false);
  const wide = useMediaQuery("(min-width: 768px)");
  // The pick opens its dialog once this sheet has closed, so the sheet doesn't hand focus back
  // to "+" (which would close the dialog as a focus outside).
  const next = useRef<(() => void) | null>(null);
  const pick = (then: () => void) => {
    next.current = then;
    setOpen(false);
  };
  const body = (r: ActionRow) => (
    <>
      <r.icon aria-hidden className="size-5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        <span className="block text-[0.9375rem] text-foreground">{r.label}</span>
        <span className="block text-xs text-muted-foreground">{r.hint}</span>
      </span>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </>
  );
  const side = desktop && wide;
  return (
    <>
      <PhoneBarAction>
        <button
          type="button"
          aria-label={label}
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
          className="flex size-11 items-center justify-center rounded-full text-primary active:opacity-60"
        >
          <Plus aria-hidden className="size-6" strokeWidth={2.25} />
        </button>
      </PhoneBarAction>
      {desktop && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
          className="max-md:hidden"
        >
          <Plus aria-hidden />
          {desktop}
        </Button>
      )}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side={side ? "right" : "bottom"}
          aria-describedby={undefined}
          onCloseAutoFocus={(e) => {
            const then = next.current;
            next.current = null;
            if (!then) return;
            e.preventDefault();
            then();
          }}
          className={
            side
              ? "gap-0 overflow-y-auto bg-background p-6 sm:max-w-md [&>button]:size-11"
              : "gap-0 rounded-t-xl border-0 bg-background px-4 pt-2 pb-[calc(1.5rem+env(safe-area-inset-bottom))] [&>button]:size-11"
          }
        >
          {!side && (
            <div aria-hidden className="mx-auto mb-3 h-1 w-9 rounded-md bg-muted-foreground/40" />
          )}
          <SheetHeader className="mb-4 text-left">
            <SheetTitle className="text-xl">{title}</SheetTitle>
          </SheetHeader>
          <GroupedList>
            {rows.map((r) =>
              r.then ? (
                <button key={r.label} type="button" onClick={() => pick(r.then)} className={ROW}>
                  {body(r)}
                </button>
              ) : (
                <Link
                  key={r.label}
                  to={r.to}
                  {...(r.hash ? { hash: r.hash } : {})}
                  onClick={() => setOpen(false)}
                  className={ROW}
                >
                  {body(r)}
                </Link>
              ),
            )}
          </GroupedList>
        </SheetContent>
      </Sheet>
    </>
  );
}

/** Phone: the Activity page's "+": type one in, or import a statement. */
export function AddMenu({ onAdd, onImport }: { onAdd: () => void; onImport: () => void }) {
  return (
    <ActionMenu
      label="Add or import"
      title="Add"
      rows={[
        {
          label: "Add a transaction",
          hint: "Cash, or a bank that isn't linked",
          icon: Plus,
          then: onAdd,
        },
        {
          label: "Import a statement",
          hint: "A file from your bank",
          icon: FileUp,
          then: onImport,
        },
      ]}
    />
  );
}
