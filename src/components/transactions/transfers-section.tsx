import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  formatBookingDateShort,
  formatSignedMoney,
  nativeSignedAmount,
  restoredFlow,
  txId,
  type TransferRow,
} from "@/lib/transactions";
import { cleanMerchantName } from "@/lib/merchant-name";
import { paybackTitle } from "@/lib/payback-query";
import type { OpenPayment } from "./payment-in-sheet";

// Transactions marked as transfers are left out of spending and income. They are listed here so a
// wrong one can be seen and put back. A row the sync paired with its other side on its own
// (pairIdOf) asks to be kept or not instead.
export function TransfersSection({
  rows,
  savingId,
  onRestore,
  pairIdOf = new Map(),
  savingPair,
  onResolvePair,
  paybacks,
  onOpen,
}: {
  rows: Array<TransferRow>;
  savingId: string | undefined;
  onRestore: (tx: TransferRow) => void;
  pairIdOf?: Map<string, string>;
  savingPair?: string | undefined;
  onResolvePair?: (pairId: string, keep: boolean) => void;
  /** Who paid you back with which payment, by txId; undefined until that is known. */
  paybacks?: Map<string, string> | undefined;
  /** Opens a payment you received: "This is a payback", and its Undo. */
  onOpen?: (payment: OpenPayment) => void;
}) {
  return (
    <section className="mt-6 overflow-hidden rounded-lg bg-card">
      <div className="px-4 py-3 sm:px-5">
        <h2 className="text-lg font-semibold text-foreground">Transfers</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">Not counted.</p>
      </div>
      <ul className="divide-y border-t">
        {rows.map((tx) => {
          const native = nativeSignedAmount(tx);
          const pairId = pairIdOf.get(txId(tx));
          const moneyIn = tx.credit_debit_indicator === "CRDT";
          const payer = moneyIn ? paybacks?.get(txId(tx)) : undefined;
          const name = cleanMerchantName(tx.creditor_name?.trim() || null) ?? "Transfer";
          const title = payer ? paybackTitle(payer) : name;
          // Counting a payback as income would leave its bills paid: its details have the Undo.
          // While it isn't known which payments are paybacks, no money in offers it.
          const canRestore = !moneyIn || !onOpen || (paybacks !== undefined && !payer);
          const text = (
            <>
              <span className="title block truncate text-sm font-medium text-foreground">
                {title}
              </span>
              <span className="block text-xs text-muted-foreground">
                {formatBookingDateShort(tx.booking_date)}
                {pairId && " · Auto-paired"}
              </span>
            </>
          );
          return (
            <li key={txId(tx)} className="flex items-center gap-3 px-4 py-3 sm:px-5">
              {/* An auto-paired row is your own money until you say it is not a transfer. */}
              {moneyIn && onOpen && !pairId ? (
                <button
                  type="button"
                  aria-label={`Details of ${title}`}
                  onClick={() =>
                    onOpen({
                      account_uid: tx.account_uid,
                      entry_reference: tx.entry_reference,
                      title: name,
                    })
                  }
                  className="-my-1 flex min-h-11 min-w-0 flex-1 items-center gap-1 rounded-sm text-left hover:[&_.title]:underline"
                >
                  <span className="min-w-0">{text}</span>
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                </button>
              ) : (
                <div className="min-w-0 flex-1">{text}</div>
              )}
              <span className="font-figure text-sm whitespace-nowrap text-foreground">
                {native == null ? "—" : formatSignedMoney(native, tx.currency ?? "EUR")}
              </span>
              {pairId ? (
                <>
                  <Button
                    disabled={savingPair === pairId}
                    onClick={() => onResolvePair?.(pairId, true)}
                    variant="quiet"
                    size="sm"
                    className="bg-muted"
                  >
                    Keep
                  </Button>
                  <Button
                    disabled={savingPair === pairId}
                    onClick={() => onResolvePair?.(pairId, false)}
                    variant="quiet"
                    size="sm"
                    className="bg-muted"
                  >
                    Not a transfer
                  </Button>
                </>
              ) : canRestore ? (
                <Button
                  disabled={savingId === txId(tx)}
                  onClick={() => onRestore(tx)}
                  variant="quiet"
                  size="sm"
                  className="bg-muted"
                >
                  Count as {restoredFlow(tx)}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
