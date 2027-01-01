import { useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  formatMoney,
  isSplit,
  myShare,
  stillOwed,
  txId,
  type TransactionRow,
} from "@/lib/transactions";
import {
  equalSplit,
  fetchBillSplit,
  money,
  nameProblem,
  personKey,
  splitProblem,
  togglePerson,
  type BillSplit,
  type SplitEntry,
  type SplitParts,
} from "@/lib/splits";
import { parseOwed } from "@/lib/account-types";
import { ambiguousNumberHint, inputNumber } from "@/lib/locale";
import { cleanMerchantName } from "@/lib/merchant-name";
import { SheetValue } from "./sheet-value";

const pill = (on: boolean) =>
  `inline-flex min-h-11 items-center rounded-sm border px-3 text-sm transition-colors disabled:opacity-60 ${
    on
      ? "border-primary bg-primary text-primary-foreground"
      : "bg-background text-foreground hover:bg-accent"
  }`;

/** The amounts as typed: text, so a half-typed number stays as it is. */
interface Typed {
  mine: string;
  shares: Array<{ person: string; text: string }>;
}
const amountText = (value: number | null) => (value === null ? "" : inputNumber(value, 2));
const asTyped = (entry: SplitEntry): Typed => ({
  mine: amountText(entry.mine),
  shares: entry.shares.map((s) => ({ person: s.person, text: amountText(s.amount) })),
});
const readTyped = (typed: Typed): SplitEntry => ({
  mine: parseOwed(typed.mine),
  shares: typed.shares.map((s) => ({ person: s.person, amount: parseOwed(s.text) })),
});

function AmountField({
  label,
  currency,
  value,
  invalid,
  problemId,
  onChange,
}: {
  label: string;
  currency: string;
  value: string;
  invalid: boolean;
  problemId: string;
  onChange: (text: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-3">
      <label htmlFor={id} className="min-w-0 flex-1 truncate text-sm">
        {label}
      </label>
      <span aria-hidden className="text-xs text-muted-foreground">
        {currency}
      </span>
      {/* Text, not number: a number box follows the browser's own decimal mark, which can
          differ from the format picked in Settings. 6.25 and 6,25 both work. */}
      <Input
        id={id}
        type="text"
        inputMode="decimal"
        value={value}
        aria-invalid={invalid}
        aria-describedby={invalid ? problemId : undefined}
        // Typing replaces the amount that is there.
        onFocus={(e) => e.target.select()}
        onChange={(e) => onChange(e.target.value)}
        className="font-figure w-28 text-right"
      />
    </div>
  );
}

function SplitForm({
  start,
  full,
  currency,
  moneyIn,
  canClear,
  contacts,
  newName,
  setNewName,
  onSave,
}: {
  start: BillSplit;
  full: number;
  currency: string;
  moneyIn: boolean;
  canClear: boolean;
  contacts: Array<string>;
  /** The name being typed; null when none is. */
  newName: string | null;
  setNewName: (name: string | null) => void;
  onSave: (split: SplitParts | null) => void;
}) {
  const problemId = useId();
  const [typed, setTyped] = useState(() => asTyped(start));
  const [nameError, setNameError] = useState<string | null>(null);
  const entry = readTyped(typed);
  const { paid } = start;

  const picked = new Set(typed.shares.map((s) => personKey(s.person)));
  const known = new Set(contacts.map(personKey));
  const shown = [
    ...contacts,
    ...typed.shares.map((s) => s.person).filter((p) => !known.has(personKey(p))),
  ];

  const toggle = (name: string) => {
    const next = asTyped(togglePerson(full, entry, name));
    // An amount that can't be read yet stays as typed, so it can be corrected.
    const texts = new Map(typed.shares.map((s) => [personKey(s.person), s.text]));
    setTyped({
      mine: next.mine || typed.mine,
      shares: next.shares.map((s) => ({
        ...s,
        text: s.text || (texts.get(personKey(s.person)) ?? ""),
      })),
    });
  };
  const addNew = () => {
    const name = (newName ?? "").trim();
    const error = nameProblem(name);
    setNameError(error);
    if (error) return;
    setNewName(null);
    if (!name || picked.has(personKey(name))) return;
    toggle(shown.find((p) => personKey(p) === personKey(name)) ?? name);
  };

  const unclear = [typed.mine, ...typed.shares.map((s) => s.text)]
    .map((text) => (parseOwed(text) === null ? ambiguousNumberHint(text) : null))
    .find(Boolean);
  const problem =
    typed.shares.length === 0 && moneyIn
      ? "Add who gets the rest."
      : (unclear ?? splitProblem(full, entry, paid, currency));
  const save = () => {
    const shares = entry.shares.map((s) => ({ person: s.person, amount: s.amount! }));
    const others = shares.reduce((sum, s) => sum + s.amount, 0);
    // The database wants the exact total: your part is what the shares leave.
    onSave({
      mine: Number((full - others).toFixed(6)),
      shares,
      ...(paid.size > 0 && { partPaid: true }),
    });
  };

  const paidList = typed.shares
    .filter((s) => (paid.get(personKey(s.person)) ?? 0) > 0)
    .map((s) => `${s.person} ${money(paid.get(personKey(s.person))!, currency)}`)
    .join(", ");
  const rest = moneyIn ? "Who gets the rest" : "Who owes the rest";
  return (
    <>
      <div>
        <span className="mb-1 block text-xs font-medium text-muted-foreground">{rest}</span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={rest}>
          {shown.map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={picked.has(personKey(name))}
              disabled={(paid.get(personKey(name)) ?? 0) > 0}
              onClick={() => toggle(name)}
              className={`${pill(picked.has(personKey(name)))} max-w-full`}
            >
              <span className="truncate">{name}</span>
            </button>
          ))}
          {newName === null ? (
            <button
              type="button"
              onClick={() => {
                setNameError(null);
                setNewName("");
              }}
              className="inline-flex min-h-11 items-center rounded-sm border border-dashed px-3 text-sm text-muted-foreground transition-colors hover:bg-accent"
            >
              + New
            </button>
          ) : (
            <Input
              autoFocus
              type="text"
              aria-label="New name"
              aria-invalid={nameError != null}
              aria-describedby={nameError ? `${problemId}-name` : undefined}
              placeholder="e.g. Luca M"
              value={newName}
              onChange={(e) => {
                setNewName(e.target.value);
                setNameError(null);
              }}
              onBlur={addNew}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addNew();
                }
              }}
              className="w-32"
            />
          )}
        </div>
        {newName !== null && nameError && (
          <p id={`${problemId}-name`} role="alert" className="mt-1 text-xs text-negative">
            {nameError}
          </p>
        )}
      </div>
      {paidList && (
        <p className="text-xs text-muted-foreground">
          Already paid: <span className="font-figure">{paidList}</span>.{" "}
          {start.byPayback
            ? "This split can't be cleared while a payback counts on it. To undo the payback, open it under Transfers."
            : "To clear this split, first reopen it on Who owes you."}
        </p>
      )}
      <div className="space-y-1.5">
        <AmountField
          label="Your part"
          currency={currency}
          value={typed.mine}
          invalid={entry.mine === null}
          problemId={problemId}
          onChange={(mine) => setTyped((t) => ({ ...t, mine }))}
        />
        {typed.shares.map((s, i) => {
          const amount = entry.shares[i]!.amount;
          return (
            <AmountField
              key={personKey(s.person)}
              label={s.person}
              currency={currency}
              value={s.text}
              invalid={
                amount === null || amount <= 0 || amount < (paid.get(personKey(s.person)) ?? 0)
              }
              problemId={problemId}
              onChange={(text) =>
                setTyped((t) => ({
                  ...t,
                  shares: t.shares.map((x, j) => (j === i ? { ...x, text } : x)),
                }))
              }
            />
          );
        })}
      </div>
      <Button
        variant="secondary"
        disabled={typed.shares.length === 0}
        onClick={() =>
          setTyped(
            asTyped(
              equalSplit(
                full,
                typed.shares.map((s) => s.person),
              ),
            ),
          )
        }
        className="min-h-11 w-full"
      >
        Split equally
      </Button>
      {/* Always in view, however many people make the box scroll. */}
      <div className="sticky -bottom-3 -mx-3 -mb-3 space-y-2 border-t bg-popover p-3">
        {/* Here and not under the amounts: why Save is off must never scroll out of view. */}
        {problem && (
          <p
            id={problemId}
            role="status"
            className={`text-xs ${typed.shares.length ? "text-negative" : "text-muted-foreground"}`}
          >
            {problem}
          </p>
        )}
        <div className="flex gap-2">
          {canClear && (
            <Button
              variant="ghost"
              disabled={paid.size > 0}
              onClick={() => onSave(null)}
              className="min-h-11 flex-1 px-3"
            >
              Clear
            </Button>
          )}
          <Button disabled={problem !== null} onClick={save} className="min-h-11 flex-1 px-3">
            Save
          </Button>
        </div>
      </div>
    </>
  );
}

// Records that only part of a payment was yours (you paid a group dinner): your part is what counts
// in your spending, and each named person owes their own amount (Splitwise page, "Who owes you").
// contacts = names used on past splits, offered as pills; "+ New" adds one.
function SplitPanel(
  props: Omit<Parameters<typeof SplitForm>[0], "start" | "canClear"> & { tx: SplitTx },
) {
  const { tx, full } = props;
  const split = isSplit(tx);
  const saved = useQuery({
    queryKey: ["bill-split", txId(tx)],
    queryFn: () => fetchBillSplit(tx, full),
    enabled: split,
    // Read again on every opening, and never swapped under what is being typed.
    gcTime: 0,
    staleTime: Infinity,
  });
  if (!split) {
    const start = {
      mine: full,
      shares: [],
      paid: new Map<string, number>(),
      byPayback: false,
      settled: false,
      fromSplitwise: false,
    };
    return <SplitForm {...props} start={start} canClear={false} />;
  }
  if (saved.isError)
    return (
      <div className="space-y-2">
        <Alert>Couldn't load this split.</Alert>
        <Button variant="secondary" className="min-h-11" onClick={() => void saved.refetch()}>
          Try again
        </Button>
      </div>
    );
  if (!saved.data)
    return (
      <div role="status" aria-label="Loading this split">
        <Skeleton className="h-60" />
      </div>
    );
  if (saved.data.fromSplitwise)
    return (
      <p className="text-sm">
        This split comes from Splitwise. Change it there and import it again.
      </p>
    );
  if (saved.data.settled)
    return (
      <p className="text-sm">
        {saved.data.byPayback
          ? "A payback settled this split. To change it, first undo that payback: open it under Transfers."
          : "This split is settled. Reopen it on Who owes you to change it."}
      </p>
    );
  return <SplitForm {...props} start={saved.data} canClear />;
}

/** What the editor needs of a payment. */
export type SplitTx = Pick<
  TransactionRow,
  | "entry_reference"
  | "account_uid"
  | "amount"
  | "currency"
  | "creditor_name"
  | "credit_debit_indicator"
  | "personal_amount"
  | "owed_settled"
>;

export function SplitEditor({
  tx,
  onSave,
  saving,
  contacts = [],
  paid,
  action,
}: {
  tx: SplitTx;
  /** null: the payment is all yours again. */
  onSave: (split: SplitParts | null) => void;
  saving: boolean;
  contacts?: Array<string> | undefined;
  /** What others already paid of it, so the button says what is still owed. */
  paid?: number | undefined;
  /** Outside the transaction's own sheet: a button that says this, instead of the amount owed. */
  action?: string;
}) {
  const [open, setOpen] = useState(false);
  const [newName, setNewName] = useState<string | null>(null);
  // The box grows as people are added, and stays on the side it opened on: pick the roomier one.
  const trigger = useRef<HTMLButtonElement>(null);
  const [side, setSide] = useState<"top" | "bottom">("bottom");
  const full = Math.abs(tx.amount ?? 0);
  const currency = tx.currency ?? "EUR";
  const moneyIn = tx.credit_debit_indicator === "CRDT";
  const owed = stillOwed(tx, paid);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        const at = trigger.current?.getBoundingClientRect();
        if (next && at) setSide(at.top > window.innerHeight - at.bottom ? "top" : "bottom");
        setNewName(null);
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <button
          ref={trigger}
          type="button"
          aria-label={`${action ? `${action}:` : "Split"} ${cleanMerchantName(tx.creditor_name) ?? "transaction"}`}
          data-quick="split"
          disabled={saving}
          className="-m-2 inline-flex min-h-11 cursor-pointer items-center p-2 disabled:opacity-60"
        >
          {action ? (
            <span className="text-xs font-medium underline underline-offset-2">{action}</span>
          ) : (
            <SheetValue>
              {isSplit(tx)
                ? // Money in can't be owed to me: only part of it is mine.
                  moneyIn
                  ? `Not mine ${formatMoney(full - myShare(tx), currency)}`
                  : owed > 0
                    ? `Owed ${formatMoney(owed, currency)}`
                    : "Paid back"
                : "Add"}
            </SheetValue>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        side={side}
        aria-label="Split this payment"
        // The bottom padding keeps the amount being typed above the fixed row: a reason, Clear and Save.
        className="w-80 max-w-[calc(100vw-2rem)] scroll-pb-32 space-y-3 p-3"
        // Escape while typing a new name cancels the name, not the whole popover.
        onEscapeKeyDown={(e) => {
          if (newName === null) return;
          e.preventDefault();
          setNewName(null);
        }}
      >
        <p className="text-sm font-medium">
          Split <span className="font-figure">{formatMoney(full, currency)}</span>
        </p>
        <SplitPanel
          tx={tx}
          full={full}
          currency={currency}
          moneyIn={moneyIn}
          contacts={contacts}
          newName={newName}
          setNewName={setNewName}
          onSave={(split) => {
            setOpen(false);
            onSave(split);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
