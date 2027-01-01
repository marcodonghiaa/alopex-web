import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { GroupedList } from "@/components/ui/grouped-list";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { notPaybackReason, type PaymentIn } from "@/lib/payback";
import { fetchPaymentIn, paybackTitle } from "@/lib/payback-query";
import { formatBookingDate, formatSignedMoney, txId, type TxKey } from "@/lib/transactions";
import { useIsMobile } from "@/lib/use-is-mobile";
import { PaybackPicker } from "./payback-picker";
import { UndoPayback } from "./undo-payback";

/** The payment to show, with the name its list gives it. */
export interface OpenPayment extends TxKey {
  title: string;
}

/** A payment you received: what it is, "This is a payback", and Undo once it is one. */
export function PaymentInSheet({
  payment,
  onClose,
}: {
  payment: OpenPayment | null;
  onClose: () => void;
}) {
  const isMobile = useIsMobile();
  // The last payment stays while the sheet slides away.
  const last = useRef(payment);
  if (payment) last.current = payment;
  const shown = payment ?? last.current;
  return (
    <Sheet open={payment !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side={isMobile ? "bottom" : "right"}
        aria-describedby={undefined}
        className="max-h-[88dvh] gap-0 overflow-y-auto rounded-t-xl border-0 bg-background p-0 pb-[env(safe-area-inset-bottom)] md:max-h-none md:w-full md:max-w-md md:rounded-none md:border-l [&>button]:size-11"
      >
        <div
          aria-hidden
          className="mx-auto mt-2 h-1 w-9 rounded-full bg-muted-foreground/40 md:hidden"
        />
        {shown && (
          <Details key={txId(shown)} payment={shown} open={payment !== null} onClose={onClose} />
        )}
      </SheetContent>
    </Sheet>
  );
}

function Details({
  payment,
  open,
  onClose,
}: {
  payment: OpenPayment;
  open: boolean;
  onClose: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const query = useQuery({
    queryKey: ["payment-in", txId(payment)],
    queryFn: () => fetchPaymentIn(payment),
    // Not while sliding away: a payment just saved would change under the closing sheet.
    enabled: open,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const p = query.data;
  const title = p?.payback_contact ? paybackTitle(p.payback_contact) : payment.title;
  const note = p?.remittance_info?.trim();
  return (
    <>
      <SheetHeader className="items-center px-12 pt-4 pb-5 text-center md:pt-8">
        <SheetTitle className="max-w-full truncate text-base font-medium">{title}</SheetTitle>
        {p && (
          <>
            <p className="figure-display mt-1">{formatSignedMoney(p.amount, p.currency)}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {formatBookingDate(p.booking_date)}
              {p.payback_contact && ` · ${payment.title}`}
            </p>
            {note && note !== payment.title && (
              <p className="mt-1 max-w-full text-sm break-words text-muted-foreground">{note}</p>
            )}
          </>
        )}
      </SheetHeader>
      <div className="space-y-4 px-4 pb-6">
        {query.isError ? (
          <Alert>Couldn't load this payment. Close it and try again.</Alert>
        ) : !p ? (
          <div role="status" aria-label="Loading this payment">
            <Skeleton className="h-12" />
          </div>
        ) : picking ? (
          <PaybackPicker
            payment={p}
            open={open}
            onBack={() => setPicking(false)}
            onSaved={onClose}
          />
        ) : (
          <Answer payment={p} onPick={() => setPicking(true)} onUndone={onClose} />
        )}
      </div>
    </>
  );
}

function Answer({
  payment,
  onPick,
  onUndone,
}: {
  payment: PaymentIn;
  onPick: () => void;
  onUndone: () => void;
}) {
  if (payment.payback_contact !== null) {
    const isPayback = payment.payback_contact !== "";
    return (
      <div className="space-y-3 rounded-lg bg-card p-4">
        <p className="text-sm">
          {isPayback
            ? "Counts as money paid back to you, not as income."
            : "You said this is not a payback."}
        </p>
        <UndoPayback
          payment={payment}
          label={isPayback ? "Undo payback" : "Undo"}
          onUndone={onUndone}
        />
      </div>
    );
  }
  const reason = notPaybackReason(payment);
  if (reason) return <p className="px-2 text-center text-sm text-muted-foreground">{reason}</p>;
  return (
    <GroupedList>
      <button
        type="button"
        onClick={onPick}
        className="flex min-h-12 w-full items-center justify-between gap-3 px-4 text-left text-[0.9375rem] font-medium transition-colors hover:bg-accent"
      >
        This is a payback
        <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
      </button>
    </GroupedList>
  );
}
