import { useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { GroupedList, SectionTitle } from "@/components/ui/grouped-list";
import { Skeleton } from "@/components/ui/skeleton";
import { parseOwed } from "@/lib/account-types";
import { ambiguousNumberHint, inputNumber } from "@/lib/locale";
import { cleanMerchantName } from "@/lib/merchant-name";
import {
  appliedMessage,
  owesLine,
  paybackPlan,
  payersFrom,
  type PaybackShare,
  type PaymentIn,
} from "@/lib/payback";
import {
  fetchPaybackBills,
  PAYBACK_BILLS_KEY,
  type PaybackBills,
  type PickerBill,
} from "@/lib/payback-query";
import { fetchSplitContacts, money, nameProblem, parseNames, personKey } from "@/lib/splits";
import { formatBookingDateShort, txId } from "@/lib/transactions";
import { useDebtors } from "@/lib/use-debtors";
import {
  paybackToastId,
  useApplyPaybackMutation,
  useSplitMutation,
  useUndoPaybackMutation,
} from "./mutations";
import { SplitEditor } from "./split-editor";

const ROW =
  "flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left text-sm transition-colors hover:bg-accent";

/** "This is a payback": who paid, then which bills it pays. */
export function PaybackPicker({
  payment,
  open,
  onBack,
  onSaved,
}: {
  payment: PaymentIn;
  /** False while the sheet slides away. */
  open: boolean;
  onBack: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState<string | null>(null);
  const contacts = useQuery({
    queryKey: ["split-contacts"],
    queryFn: fetchSplitContacts,
    staleTime: 5 * 60_000,
  });
  const names = contacts.data ?? [];
  return (
    <>
      <Button
        variant="ghost"
        className="-ml-2 px-2"
        onClick={() => (name === null ? onBack() : setName(null))}
      >
        <ChevronLeft aria-hidden /> Back
      </Button>
      {name === null ? (
        <PickPerson
          payment={payment}
          contacts={names}
          loading={contacts.isPending}
          onPick={setName}
        />
      ) : (
        <PickBills payment={payment} name={name} contacts={names} open={open} onSaved={onSaved} />
      )}
    </>
  );
}

function PickPerson({
  payment,
  contacts,
  loading,
  onPick,
}: {
  payment: PaymentIn;
  contacts: Array<string>;
  /** The contacts are still on their way. */
  loading: boolean;
  onPick: (name: string) => void;
}) {
  const id = useId();
  const { debtors, withoutRate, ready, failed } = useDebtors();
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const payer = payment.debtor_name ?? payment.creditor_name;
  const { owing, others } = payersFrom(ready ? debtors : [], contacts, withoutRate, payer);
  const next = () => {
    const name = typed.trim();
    const problem = name ? nameProblem(name) : "Type the person's name.";
    setError(problem);
    if (problem) return;
    // Somebody you know already keeps the name as you wrote it before.
    const known = [...owing.map((d) => d.name), ...others];
    onPick(known.find((n) => personKey(n) === personKey(name)) ?? name);
  };
  // One list, once all of it is here: names that came in later would move under the finger.
  if (loading || !(ready || failed))
    return (
      <div role="status" aria-label="Loading who owes you">
        <Skeleton className="h-24" />
      </div>
    );
  return (
    <div className="space-y-5">
      <h3 className="text-lg font-semibold">Who paid you back?</h3>
      {failed && <Alert>Couldn't load who owes you. You can still pick or type a name.</Alert>}
      {owing.length > 0 && (
        <section>
          <SectionTitle>Owes you</SectionTitle>
          <GroupedList>
            <ul aria-label="Owes you" className="divide-y divide-hairline">
              {owing.map((d) => (
                <li key={d.name}>
                  <button type="button" className={ROW} onClick={() => onPick(d.name)}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{d.name}</span>
                      <span className="block font-figure text-xs text-muted-foreground">
                        {owesLine(d, (v) => money(v, "EUR"))}
                      </span>
                    </span>
                    <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  </button>
                </li>
              ))}
            </ul>
          </GroupedList>
        </section>
      )}
      {others.length > 0 && (
        <section>
          <SectionTitle>Other names</SectionTitle>
          <GroupedList>
            <ul aria-label="Other names" className="divide-y divide-hairline">
              {others.map((n) => (
                <li key={n}>
                  <button type="button" className={ROW} onClick={() => onPick(n)}>
                    <span className="min-w-0 flex-1 truncate font-medium">{n}</span>
                    <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  </button>
                </li>
              ))}
            </ul>
          </GroupedList>
        </section>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          next();
        }}
      >
        <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
          Someone else
        </label>
        <div className="flex gap-2">
          <Input
            id={id}
            type="text"
            autoComplete="off"
            placeholder="e.g. Luca M"
            value={typed}
            aria-invalid={error !== null}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={(e) => {
              setTyped(e.target.value);
              setError(null);
            }}
            className="min-w-0 flex-1"
          />
          <Button type="submit" variant="quiet">
            Next
          </Button>
        </div>
        {error && (
          <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-negative">
            {error}
          </p>
        )}
      </form>
    </div>
  );
}

function PickBills({
  payment,
  name,
  contacts,
  open,
  onSaved,
}: {
  payment: PaymentIn;
  name: string;
  contacts: Array<string>;
  open: boolean;
  onSaved: () => void;
}) {
  const bills = useQuery({
    queryKey: [PAYBACK_BILLS_KEY, txId(payment), personKey(name)],
    queryFn: () => fetchPaybackBills(payment, name),
    enabled: open,
    // Read on every opening, and never swapped under what is being typed: only a changed split or
    // a refused save reads it again.
    gcTime: 0,
    staleTime: Infinity,
  });
  if (bills.isError)
    return (
      <div className="space-y-2">
        <Alert>
          Couldn't load {name}'s bills: {bills.error.message}
        </Alert>
        <Button variant="quiet" onClick={() => void bills.refetch()}>
          Try again
        </Button>
      </div>
    );
  if (!bills.data)
    return (
      <div role="status" aria-label="Loading bills">
        <Skeleton className="h-40" />
      </div>
    );
  return (
    <BillsForm
      payment={payment}
      name={name}
      contacts={contacts}
      data={bills.data}
      reading={bills.isFetching}
      onSaved={onSaved}
    />
  );
}

/** One bill as typed: whether it takes part, and its amount as text. */
interface Typed {
  on: boolean;
  text: string;
}
const cents = (value: number) => Math.round(value * 100);
/** An amount for its box: "20", but "14.60". */
const amountText = (value: number) => inputNumber(value, 2, cents(value) % 100 === 0 ? 0 : 2);
const OFF: Typed = { on: false, text: "" };

/** The bills as typed, with the numbers they were typed for. */
interface Form {
  shares: Array<PaybackShare>;
  typed: Array<Typed>;
  /** The user changed the suggestion: it is their choice from then on. */
  touched: boolean;
  /** The answer to "Did Anna pay in full?" */
  inFull: boolean | null;
}
const suggested = (shares: Array<PaybackShare>): Form => ({
  shares,
  typed: shares.map((s) => (s.amount > 0 ? { on: true, text: amountText(s.amount) } : OFF)),
  touched: false,
  inFull: null,
});
/**
 * The bills were read again, because a share was corrected or a save refused. The user's own choice
 * stays; only a bill that now has another amount open gets a new amount: all of it when all of it
 * was paid before, else never more than fits.
 */
function carryOver(form: Form, shares: Array<PaybackShare>, total: number): Form {
  if (!form.touched) return suggested(shares);
  const before = new Map(form.shares.map((s, i) => [txId(s), { share: s, was: form.typed[i]! }]));
  const kept = shares.map((s) => {
    const old = before.get(txId(s));
    const amount = old?.was.on ? parseOwed(old.was.text) : null;
    const same = old === undefined || cents(old.share.open_value) === cents(s.open_value);
    return { was: old?.was ?? OFF, amount, same, whole: amount === old?.share.open_value };
  });
  let left =
    cents(total) - kept.reduce((sum, k) => sum + (k.same && k.amount ? cents(k.amount) : 0), 0);
  const typed = kept.map(({ was, amount, same, whole }, i) => {
    if (same || !was.on || amount === null) return was;
    const open = cents(shares[i]!.open_value);
    const next = Math.max(Math.min(whole ? open : Math.min(cents(amount), open), left), 0);
    left -= next;
    return { on: true, text: next > 0 ? amountText(next / 100) : "" };
  });
  return { shares, typed, touched: true, inFull: null };
}

function BillsForm({
  payment,
  name,
  contacts,
  data,
  reading,
  onSaved,
}: {
  payment: PaymentIn;
  name: string;
  contacts: Array<string>;
  data: PaybackBills;
  reading: boolean;
  onSaved: () => void;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  const apply = useApplyPaybackMutation(queryClient);
  const undo = useUndoPaybackMutation(queryClient);
  const split = useSplitMutation(queryClient, "");
  const { debtors } = useDebtors();
  const { shares } = data.preview;
  const { currency } = payment;
  const [last, setForm] = useState(() => suggested(shares));
  const form = last.shares === shares ? last : carryOver(last, shares, payment.amount);
  if (form !== last) setForm(form);
  const { typed, inFull } = form;
  const setInFull = (answer: boolean) => setForm({ ...form, inFull: answer });
  const [showNoName, setShowNoName] = useState(false);

  const picked = shares.map((share, i) => {
    const { on, text } = typed[i]!;
    // Zero on a bill that is ticked is an amount still to type, not a bill left out.
    return { share, amount: on ? parseOwed(text) || null : 0 };
  });
  const plan = paybackPlan(payment.amount, currency, picked);
  const unclear = typed
    .map(({ on, text }) => (on && parseOwed(text) === null ? ambiguousNumberHint(text) : null))
    .find(Boolean);
  const problem = unclear ?? plan.problem;

  const change = (i: number, next: Typed) => {
    setForm({
      shares,
      typed: typed.map((t, j) => (j === i ? next : t)),
      touched: true,
      // The question is about these amounts: other amounts, another answer.
      inFull: null,
    });
  };
  const toggle = (i: number, on: boolean) => {
    const others = picked.reduce((sum, p, j) => (j === i ? sum : sum + cents(p.amount ?? 0)), 0);
    const left = Math.max(cents(payment.amount) - others, 0) / 100;
    const amount = Math.min(shares[i]!.open_value, left);
    change(i, { on, text: on && amount > 0 ? amountText(amount) : "" });
  };
  const save = () => {
    const sent = plan.send(inFull === true);
    apply.mutate({
      payment,
      contact: name,
      shares: sent,
      announce: (result) => {
        toast.success(
          appliedMessage(name, sent.length, result.not_placed, (v) => money(v, currency)),
          {
            id: paybackToastId(payment),
            duration: 10_000,
            action: {
              label: "Undo",
              onClick: () => undo.mutate({ payment, forget: result.linked }),
            },
          },
        );
        onSaved();
      },
    });
  };

  const onSplitwise = debtors.find((d) => personKey(d.name) === personKey(name))?.onSplitwise ?? 0;
  const editor = (bill: PickerBill, action: string) => (
    <SplitEditor
      tx={bill}
      action={action}
      contacts={contacts}
      saving={split.isPending || apply.isPending}
      onSave={(parts) => split.mutate({ tx: bill, split: parts })}
    />
  );
  return (
    <div className="space-y-4">
      <h3 className="text-lg font-semibold">Which bills did {name} pay?</h3>
      {shares.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {name} has no open bills this payment can go on. You can still save it as a payback, so it
          doesn't count as income.
        </p>
      ) : (
        <GroupedList>
          <ul aria-label={`Bills ${name} owes`} className="divide-y divide-hairline">
            {shares.map((share, i) => (
              <BillRow
                key={txId(share)}
                share={share}
                bill={data.bills.get(txId(share))}
                equalParts={
                  !data.saved.has(txId(share)) &&
                  parseNames(data.bills.get(txId(share))?.owed_by).length > 1
                }
                currency={currency}
                typed={typed[i]!}
                invalid={
                  typed[i]!.on &&
                  (picked[i]!.amount === null ||
                    cents(picked[i]!.amount ?? 0) > cents(share.open_value))
                }
                problemId={`${id}-problem`}
                onToggle={(on) => toggle(i, on)}
                onText={(text) => change(i, { on: true, text })}
                editor={editor}
              />
            ))}
          </ul>
        </GroupedList>
      )}
      {data.noName.length > 0 && (
        <div>
          <button
            type="button"
            aria-expanded={showNoName}
            onClick={() => setShowNoName((v) => !v)}
            className="flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ChevronRight
              aria-hidden
              className={`size-4 transition-transform ${showNoName ? "rotate-90" : ""}`}
            />
            Bills with no name ({data.noName.length})
          </button>
          {showNoName && (
            <GroupedList>
              <ul className="divide-y divide-hairline">
                {data.noName.map((bill) => (
                  <li key={txId(bill)} className="flex items-center gap-3 px-4 py-2 text-sm">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{billName(bill)}</span>
                      <span className="block text-xs text-muted-foreground">
                        {formatBookingDateShort(bill.booking_date)}
                      </span>
                    </span>
                    {editor(bill, "Add names")}
                  </li>
                ))}
              </ul>
            </GroupedList>
          )}
        </div>
      )}
      {problem ? (
        <p id={`${id}-problem`} role="status" className="font-figure text-sm text-negative">
          {problem}
        </p>
      ) : (
        !plan.ask &&
        plan.notPlaced > 0 && (
          <p className="text-sm text-muted-foreground">
            <span className="font-figure">{money(plan.notPlaced, currency)}</span> is not placed on
            a bill. It won't count as income.
          </p>
        )
      )}
      {onSplitwise > 0 && !problem && !plan.ask && plan.notPlaced > 0 && (
        <p className="text-sm text-muted-foreground">
          {name} owes you <span className="font-figure">{money(onSplitwise, "EUR")}</span> on
          Splitwise. If this payment covers that, record it in Splitwise too.
        </p>
      )}
      {plan.ask && (
        <fieldset
          aria-label={`Did ${name} pay in full?`}
          className="rounded-lg bg-card px-4 py-3 text-sm"
        >
          <p className="font-medium">Did {name} pay in full?</p>
          <p className="mt-0.5 text-muted-foreground">
            The payment is <span className="font-figure">{money(plan.ask.gap, currency)}</span>{" "}
            {plan.ask.over ? "more" : "less"} than the bill at that day's exchange rate.
          </p>
          {(
            [
              [true, "Yes", "Close the bill and ignore the difference."],
              [
                false,
                "No",
                plan.ask.over
                  ? "Close the bill and keep the rest as not placed."
                  : "Keep the difference open.",
              ],
            ] as const
          ).map(([value, label, hint]) => (
            <label key={label} className="flex min-h-11 cursor-pointer items-center gap-3">
              <input
                type="radio"
                name={`${id}-full`}
                aria-label={label}
                checked={inFull === value}
                onChange={() => setInFull(value)}
                className="size-4 accent-primary"
              />
              <span>
                {label}. <span className="text-muted-foreground">{hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <Button
        className="w-full"
        disabled={
          problem !== null ||
          (plan.ask !== null && inFull === null) ||
          apply.isPending ||
          split.isPending ||
          reading
        }
        onClick={save}
      >
        Save payback
      </Button>
    </div>
  );
}

const billName = (bill: PickerBill | undefined) =>
  cleanMerchantName(bill?.creditor_name?.trim() || null) ?? "Bill";

function BillRow({
  share,
  bill,
  equalParts,
  currency,
  typed,
  invalid,
  problemId,
  onToggle,
  onText,
  editor,
}: {
  share: PaybackShare;
  bill: PickerBill | undefined;
  equalParts: boolean;
  currency: string;
  typed: Typed;
  invalid: boolean;
  problemId: string;
  onToggle: (on: boolean) => void;
  onText: (text: string) => void;
  editor: (bill: PickerBill, action: string) => React.ReactNode;
}) {
  const name = billName(bill);
  const day = formatBookingDateShort(share.booking_date);
  return (
    <li className="px-4 py-2 text-sm">
      <div className="flex items-center gap-3">
        <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3">
          <input
            type="checkbox"
            checked={typed.on}
            onChange={(e) => onToggle(e.target.checked)}
            className="size-4 shrink-0 accent-primary"
          />
          <span className="min-w-0">
            <span className="block truncate font-medium">{name}</span>
            <span className="block text-xs text-muted-foreground">
              {day} · <span className="font-figure">{money(share.open, share.currency)}</span> open
              {share.currency !== currency && (
                <>
                  {" "}
                  (<span className="font-figure">{money(share.open_value, currency)}</span>)
                </>
              )}
            </span>
          </span>
        </label>
        {typed.on && (
          <>
            <span aria-hidden className="text-xs text-muted-foreground">
              {currency}
            </span>
            <Input
              type="text"
              inputMode="decimal"
              aria-label={`Amount for ${name}, ${day}`}
              aria-invalid={invalid}
              aria-describedby={invalid ? problemId : undefined}
              value={typed.text}
              onFocus={(e) => e.target.select()}
              onChange={(e) => onText(e.target.value)}
              className="font-figure w-24 text-right"
            />
          </>
        )}
      </div>
      {bill && (
        <div className="flex flex-wrap items-center gap-x-2 pl-7 text-xs text-muted-foreground">
          {equalParts && <span>Counted in equal parts.</span>}
          {editor(bill, "Change shares")}
        </div>
      )}
    </li>
  );
}
