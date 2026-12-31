import { useId, useRef, useState, type FormEvent } from "react";
import { formatDayMonth as day } from "@/lib/date";
import { ChevronDown } from "lucide-react";
import { handPayments, money, NO_NAME, peopleFrom } from "@/lib/splits";
import type { SplitPerson, SplitRow } from "@/lib/splits";
import { parseOwed } from "@/lib/account-types";
import { ambiguousNumberHint, inputNumber } from "@/lib/locale";
import { txId } from "@/lib/transactions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { GroupedList } from "@/components/ui/grouped-list";
import { cleanMerchantName } from "@/lib/merchant-name";

const eur = (value: number) => money(value, "EUR");

const bills = (n: number) => `${n} open ${n === 1 ? "bill" : "bills"}`;

/** Initial in a neutral circle: tells a person row from a group row at a glance. */
export function Initial({ name, size = "size-10" }: { name: string; size?: string }) {
  return (
    <span
      aria-hidden
      className={`${size} inline-flex shrink-0 items-center justify-center rounded-full bg-muted text-[0.9375rem] font-semibold text-muted-foreground`}
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

/** The small box under a bill: what was paid, filled in with all that is open. */
function SettleBox({
  row,
  onSettle,
  onReopen,
}: {
  row: SplitRow;
  onSettle: (amount?: number) => void;
  onReopen: () => void;
}) {
  const id = useId();
  const [text, setText] = useState(() => inputNumber(row.open, 2));
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const amount = parseOwed(text);
    const full = Number(row.open.toFixed(2));
    if (amount == null || amount <= 0 || amount > full)
      return setError(
        ambiguousNumberHint(text) ?? `Enter an amount above 0, up to ${money(full, row.currency)}.`,
      );
    // All of it goes without an amount: the database then closes what is open to the last decimal.
    onSettle(amount === full ? undefined : amount);
  };
  return (
    <form onSubmit={submit} className="pt-1 pb-2">
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-muted-foreground">
        {row.open_eur < 0 ? `You paid ${row.person}` : `${row.person} paid`} ({row.currency})
      </label>
      <div className="flex flex-wrap gap-2">
        <Input
          id={id}
          autoFocus
          // Typing a part replaces the filled-in amount.
          onFocus={(e) => e.target.select()}
          type="text"
          inputMode="decimal"
          value={text}
          aria-invalid={error != null}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
          className="font-figure w-28"
        />
        <Button type="submit">Settle</Button>
        {row.reopen && (
          <Button variant="ghost" onClick={onReopen}>
            Reopen bill
          </Button>
        )}
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-negative">
          {error}
        </p>
      )}
    </form>
  );
}

/** One bill in a person's list: what is open on it, and settling or reopening it. */
function OwedBill({
  row,
  rows,
  onSettle,
  onReopen,
}: {
  row: SplitRow;
  rows: Array<SplitRow>;
  onSettle: (row: SplitRow, amount?: number) => void;
  onReopen: (row: SplitRow) => void;
}) {
  const [panel, setPanel] = useState<"settle" | "reopen" | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const isPaid = row.open <= 0;
  const label = cleanMerchantName(row.creditor_name) ?? "Transaction";
  const share = eur(isPaid ? row.owed_eur : row.open_eur);
  const about = `${label}, ${day(row.booking_date)}, ${share}`;
  const byHand = handPayments(rows, [row]);
  const close = () => {
    setPanel(null);
    // The box is about to go: keep the keyboard on this bill.
    button.current?.focus();
  };
  const reopen = () => {
    if (panel !== "reopen" && byHand.count > 1) return setPanel("reopen");
    close();
    onReopen(row);
  };
  const press = () => {
    if (panel) return close();
    if (isPaid) return reopen();
    // Nobody is named, so there is no share to pay a part of: the whole bill or nothing.
    if (row.person === NO_NAME) return onSettle(row, undefined);
    setPanel("settle");
  };
  return (
    <li
      className="px-4 py-2 pl-[4.25rem] sm:pr-5"
      onKeyDown={(e) => {
        if (e.key === "Escape" && panel) close();
      }}
    >
      <div className="flex items-center gap-3">
        <div className={`min-w-0 flex-1 ${isPaid ? "text-muted-foreground" : ""}`}>
          <div className="truncate text-sm">{label}</div>
          <div className="text-xs text-muted-foreground">
            {day(row.booking_date)}
            {row.people > 1 && ` · shared with ${row.people - 1} more`}
          </div>
          {!isPaid && row.paid > 0 && (
            <div className="text-xs text-muted-foreground">
              <span className="font-figure">
                {money(row.paid, row.currency)} of {money(row.owed, row.currency)}
              </span>{" "}
              paid
            </div>
          )}
          {!isPaid && row.person === NO_NAME && (
            <div className="text-xs text-muted-foreground">
              Name who owes it in Transactions to settle a part.
            </div>
          )}
        </div>
        <span
          className={`font-figure text-sm ${isPaid ? "text-muted-foreground line-through" : ""}`}
        >
          {share}
        </span>
        {isPaid && !row.reopen ? (
          <span className="min-w-20 shrink-0 px-3 text-center text-xs font-medium text-muted-foreground">
            Paid back ✓
          </span>
        ) : (
          <button
            ref={button}
            type="button"
            aria-label={panel ? "Cancel" : `${isPaid ? "Reopen bill" : "Settle"}: ${about}`}
            aria-expanded={panel != null}
            onClick={press}
            className={`min-h-11 min-w-20 shrink-0 rounded-sm px-3 text-xs font-medium transition-colors ${
              isPaid || panel
                ? "text-muted-foreground hover:bg-accent"
                : "bg-muted text-foreground hover:bg-accent"
            }`}
          >
            {panel ? "Cancel" : isPaid ? "Reopen bill" : "Settle"}
          </button>
        )}
      </div>
      {panel === "settle" && (
        <SettleBox
          row={row}
          onSettle={(amount) => {
            close();
            onSettle(row, amount);
          }}
          onReopen={reopen}
        />
      )}
      {panel === "reopen" && (
        <div className="pt-1 pb-2">
          <p role="alert" className="text-sm">
            Reopening removes what was settled by hand on this bill:{" "}
            <span className="font-figure">{byHand.list}</span>.
          </p>
          <Button className="mt-2" autoFocus onClick={reopen}>
            Reopen bill
          </Button>
        </div>
      )}
    </li>
  );
}

/**
 * Bills split on bank transactions, grouped by person: only who still owes shows, settled people
 * fold away. Open a person to see the bills and settle them, in full or in part.
 */
export function OwedView({
  rows,
  onSettle,
  onReopen,
  onSettleAll,
}: {
  rows: Array<SplitRow>;
  /** No amount: everything still open on it. */
  onSettle: (row: SplitRow, amount?: number) => void;
  /** Opens the whole bill again, for everyone who was settled on it by hand. */
  onReopen: (row: SplitRow) => void;
  onSettleAll: (name: string, rows: Array<SplitRow>) => void;
}) {
  if (rows.length === 0) {
    return (
      <p className="rounded-lg bg-card px-4 py-6 text-center text-sm text-muted-foreground">
        No split bills yet. Split a transaction in Transactions and it shows up here.
      </p>
    );
  }
  const people = peopleFrom(rows);
  const open = people.filter((p) => p.open !== 0);
  const settled = people.filter((p) => p.open === 0);

  const card = (p: SplitPerson) => {
    const openRows = p.rows.filter((r) => r.open > 0);
    // Settling a whole bill settles everyone on it: only the bills this person owes alone.
    const alone = openRows.filter((r) => r.people === 1);
    return (
      <li key={p.name}>
        <details className="group">
          <summary className="flex min-h-16 cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-accent/40 sm:px-5 [&::-webkit-details-marker]:hidden">
            <Initial name={p.name} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[0.9375rem] font-medium">{p.name}</span>
              <span className="block truncate text-[0.8125rem] text-muted-foreground">
                {p.open === 0
                  ? "All paid back"
                  : `${p.open > 0 ? "Owes you" : "You owe"} · ${bills(openRows.length)}`}
              </span>
            </span>
            {p.open !== 0 && (
              <span className="shrink-0 font-figure text-[0.9375rem]">{eur(Math.abs(p.open))}</span>
            )}
            <ChevronDown
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground transition-transform -rotate-90 group-open:rotate-0"
            />
          </summary>
          <ul className="divide-y border-t bg-muted/30">
            {p.rows.map((r) => (
              <OwedBill key={txId(r)} row={r} rows={rows} onSettle={onSettle} onReopen={onReopen} />
            ))}
            {alone.length > 1 && (
              <li className="px-4 py-2 text-right sm:px-5">
                <Button
                  size="sm"
                  className="min-h-11 px-4"
                  onClick={() => onSettleAll(p.name, alone)}
                >
                  Settle all {alone.length} with {p.name}
                </Button>
              </li>
            )}
          </ul>
        </details>
      </li>
    );
  };

  return (
    <div>
      {open.length > 0 ? (
        <GroupedList>
          <ul className="divide-y divide-hairline">{open.map(card)}</ul>
        </GroupedList>
      ) : (
        <p className="rounded-lg bg-card px-4 py-6 text-center text-sm text-muted-foreground">
          Nobody owes you from split bills.
        </p>
      )}
      {settled.length > 0 && (
        <details className="group/settled mt-3">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-1 text-sm text-muted-foreground [&::-webkit-details-marker]:hidden">
            <ChevronDown
              aria-hidden
              className="size-4 -rotate-90 transition-transform group-open/settled:rotate-0"
            />
            Settled ({settled.length})
          </summary>
          <GroupedList className="mt-2">
            <ul className="divide-y divide-hairline">{settled.map(card)}</ul>
          </GroupedList>
        </details>
      )}
    </div>
  );
}
