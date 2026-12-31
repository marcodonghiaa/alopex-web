import { useEffect, useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { toast } from "sonner";
import { Initial } from "@/components/splitwise/owed-view";
import { PlacePicker } from "@/components/splitwise/place-picker";
import {
  useDismissPaybackMutation,
  usePlacePaybackMutation,
} from "@/components/transactions/mutations";
import { PaymentInSheet, type OpenPayment } from "@/components/transactions/payment-in-sheet";
import { Button } from "@/components/ui/button";
import { GroupedList, SectionTitle } from "@/components/ui/grouped-list";
import { useRowGestures } from "@/components/ui/row-gestures";
import { suggestPlace, type MoneyToPlace } from "@/lib/not-placed";
import { money } from "@/lib/splits";
import { addReminder, removeReminder, useSplitwiseReminders } from "@/lib/splitwise-reminders";
import { formatBookingDateShort as day, txId, type TxKey } from "@/lib/transactions";

const SWIPE_W = 88;

/** Where a card's money goes. */
type Destination = "splitwise" | (TxKey & { name: string });

/**
 * Money people paid back that lowered no debt: more than they owed, or an old payback that settled
 * nothing. One card each, with its own answer: put it on a payment, count it toward Splitwise, or
 * stop asking. A card left alone stays. Nothing is saved without a tap.
 */
export function MoneyToPlaceCards({
  items,
  afterLast,
}: {
  items: Array<MoneyToPlace>;
  /** The element (by id) that takes focus once the last card is answered and the section goes. */
  afterLast: string;
}) {
  const queryClient = useQueryClient();
  const place = usePlacePaybackMutation(queryClient);
  const dismiss = useDismissPaybackMutation(queryClient);
  // After a save the cards on screen are the old ones until the list is read again: off until then,
  // so the same money can't be answered twice.
  const [answeredList, setAnsweredList] = useState<Array<MoneyToPlace> | null>(null);
  const busy = place.isPending || dismiss.isPending || answeredList === items;
  // Two clicks before the screen draws again would both save: only the first one counts.
  const saving = useRef(false);
  // Kept here, above the cards: the card that caused a reminder is gone by the time you read it.
  const reminders = useSplitwiseReminders();
  // Saved from the sheet: it closes a moment later, and would hand focus back to "Change".
  const savedInSheet = useRef<string | null>(null);
  const [picking, setPicking] = useState<MoneyToPlace | null>(null);
  const [details, setDetails] = useState<OpenPayment | null>(null);
  const title = useId();

  // Once an answer is saved, the keyboard goes on to that card if money is left on it, else to the
  // next one, else to what follows the section. To the card, never to its button: the second half of
  // a double Return would place more money.
  const list = useRef<HTMLUListElement>(null);
  const [answered, setAnswered] = useState<string | null>(null);
  // Something to do in Splitwise comes first: with many cards it would be out of sight.
  const newReminder = useRef<HTMLLIElement>(null);
  const toRemind = useRef(false);
  const focusFrom = (id: string) => {
    if (toRemind.current && newReminder.current) {
      toRemind.current = false;
      newReminder.current.focus();
      return;
    }
    const rows = [...(list.current?.querySelectorAll<HTMLElement>("li[data-row]") ?? [])];
    const next = rows.find((r) => r.dataset["row"] === id) ?? rows[0];
    (next ?? document.getElementById(afterLast))?.focus();
  };
  useEffect(() => {
    if (answered === null || busy) return;
    setAnswered(null);
    focusFrom(answered);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- focusFrom reads the page as it is now
  }, [answered, busy, afterLast]);

  const settled = (payback: TxKey) => {
    saving.current = false;
    setAnswered(txId(payback));
  };
  const put = (
    { payback }: MoneyToPlace,
    to: Destination,
    amount: number,
    onSaved?: () => void,
  ) => {
    if (busy || saving.current) return;
    saving.current = true;
    place.mutate(
      {
        payback,
        to,
        amount,
        announce: (result) => {
          setAnsweredList(items);
          const sum = money(result.placed, payback.currency);
          const left =
            result.not_placed > 0
              ? ` ${money(result.not_placed, payback.currency)} is left to place.`
              : "";
          toast.success(
            to === "splitwise"
              ? `${sum} from ${payback.contact} counts toward Splitwise.${left}`
              : `${sum} from ${payback.contact} is now on ${to.name}.${left}`,
          );
          const groups = result.splitwise ?? [];
          toRemind.current = groups.length > 0;
          if (groups.length > 0) addReminder(queryClient, payback, groups);
          onSaved?.();
        },
      },
      { onSettled: () => settled(payback) },
    );
  };
  const stopAsking = ({ payback }: MoneyToPlace) => {
    if (busy || saving.current) return;
    saving.current = true;
    dismiss.mutate(
      {
        payback,
        announce: (result) => {
          setAnsweredList(items);
          toast.success(
            `Got it: no more questions about ${money(result.dismissed, payback.currency)} from ${payback.contact}.`,
          );
        },
      },
      { onSettled: () => settled(payback) },
    );
  };

  return (
    <>
      {reminders.length > 0 && (
        <section aria-label="Record in Splitwise" className="mt-8">
          <SectionTitle>Record in Splitwise</SectionTitle>
          <GroupedList>
            <ul className="divide-y divide-hairline">
              {reminders.map((r) => (
                <li
                  key={r.id}
                  ref={r === reminders.at(-1) ? newReminder : undefined}
                  tabIndex={-1}
                  className="flex scroll-my-24 items-start gap-3 px-4 py-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-5"
                >
                  <div className="min-w-0 flex-1" role="status">
                    {r.groups.map((g) => (
                      <p
                        key={`${g.group_name}|${g.currency}`}
                        className="text-[0.9375rem] font-medium break-words"
                      >
                        {r.payback.contact} paid you{" "}
                        <span className="font-figure">{money(g.amount, g.currency)}</span> in{" "}
                        {g.group_name}
                      </p>
                    ))}
                    <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
                      Add this in Splitwise yourself: Alopex can't. The balance below stays the same
                      until your next Splitwise import or sync.
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      removeReminder(queryClient, r.id);
                      // This button goes: the keyboard moves on to the cards.
                      requestAnimationFrame(() => focusFrom(""));
                    }}
                  >
                    Done
                  </Button>
                </li>
              ))}
            </ul>
          </GroupedList>
        </section>
      )}
      {items.length > 0 && (
        <section aria-labelledby={title} className="mt-8">
          <SectionTitle id={title}>Money to place ({items.length})</SectionTitle>
          <p className="-mt-1 pb-2 text-[0.8125rem] text-muted-foreground">
            People paid you this, but it lowered nothing yet. It is not income.
          </p>
          <GroupedList>
            <ul ref={list} className="divide-y divide-hairline">
              {items.map((item) => (
                <Card
                  key={txId(item.payback)}
                  item={item}
                  busy={busy}
                  onPut={(to, amount) => put(item, to, amount)}
                  onChange={() => setPicking(item)}
                  onDismiss={() => stopAsking(item)}
                  onDetails={() =>
                    setDetails({
                      account_uid: item.payback.account_uid,
                      entry_reference: item.payback.entry_reference,
                      title: `Payment from ${item.payback.contact}`,
                    })
                  }
                />
              ))}
            </ul>
          </GroupedList>
        </section>
      )}
      <PlacePicker
        item={picking}
        saving={busy}
        onClose={() => setPicking(null)}
        onPlace={(item, option, amount) => {
          // Saved already, and sliding away: its button is still on screen.
          if (picking === null) return;
          put(item, option, amount, () => {
            savedInSheet.current = txId(item.payback);
            setPicking(null);
          });
        }}
        onClosed={(e) => {
          if (savedInSheet.current === null) return;
          e.preventDefault();
          focusFrom(savedInSheet.current);
          savedInSheet.current = null;
        }}
      />
      <PaymentInSheet payment={details} onClose={() => setDetails(null)} />
    </>
  );
}

function Card({
  item,
  busy,
  onPut,
  onChange,
  onDismiss,
  onDetails,
}: {
  item: MoneyToPlace;
  busy: boolean;
  onPut: (to: Destination, amount: number) => void;
  onChange: () => void;
  onDismiss: () => void;
  onDetails: () => void;
}) {
  const { payback } = item;
  const { contact, currency } = payback;
  const id = useId();
  const [asking, setAsking] = useState(false);
  const surface = useRef<HTMLLIElement>(null);
  const face = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const swipe = useRowGestures({ surface, content: face, width: asking || busy ? 0 : SWIPE_W });
  const ask = () => {
    swipe.close();
    setAsking(true);
  };
  const keep = () => {
    setAsking(false);
    // Back to the X, once it is on screen again.
    requestAnimationFrame(() => close.current?.focus());
  };
  const sum = (value: number) => money(value, currency);
  const suggestion = suggestPlace(item);
  const amount = "amount" in suggestion ? suggestion.amount : 0;
  const rest = Math.round((payback.not_placed - amount) * 100) / 100;

  return (
    <li
      ref={surface}
      data-row={txId(payback)}
      tabIndex={-1}
      className="group relative scroll-my-24 overflow-hidden outline-none"
    >
      <div
        aria-hidden={!swipe.open}
        className="absolute inset-y-0 right-0 flex w-[88px] items-center justify-center"
      >
        <button
          type="button"
          tabIndex={swipe.open ? 0 : -1}
          onClick={ask}
          className="flex w-full flex-col items-center gap-1 text-[0.6875rem] font-medium text-muted-foreground"
        >
          <span className="flex size-11 items-center justify-center rounded-full bg-negative text-white">
            <X className="size-5" aria-hidden />
          </span>
          Stop asking
        </button>
      </div>
      <div
        ref={face}
        style={{ touchAction: "pan-y" }}
        className="relative bg-card px-4 py-3 group-focus-visible:outline-2 group-focus-visible:-outline-offset-2 group-focus-visible:outline-ring sm:px-5"
      >
        {asking ? (
          <div
            role="group"
            aria-labelledby={id}
            onKeyDown={(e) => {
              if (e.key === "Escape") keep();
            }}
          >
            <p id={id} className="text-[0.9375rem] font-medium">
              Stop asking about this <span className="font-figure">{sum(payback.not_placed)}</span>?
            </p>
            <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
              It came from {contact}. It stays out of your income and lowers nothing.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button disabled={busy} onClick={onDismiss}>
                Dismiss
              </Button>
              <Button variant="ghost" autoFocus disabled={busy} onClick={keep}>
                Keep it
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-start gap-3">
              <button
                type="button"
                aria-describedby={id}
                onClick={onDetails}
                className="flex min-h-11 min-w-0 flex-1 items-start gap-3 text-left"
              >
                <Initial name={contact} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[0.9375rem] font-medium">
                    <span className="font-figure">{sum(payback.not_placed)}</span> from {contact}
                  </span>
                  <span className="block text-[0.8125rem] text-muted-foreground">
                    {day(payback.booking_date)}
                    {payback.not_placed < payback.amount && (
                      <>
                        , part of <span className="font-figure">{sum(payback.amount)}</span>
                      </>
                    )}
                  </span>
                </span>
              </button>
              <Button
                ref={close}
                variant="ghost"
                size="icon"
                className="-mt-1 -mr-2"
                disabled={busy}
                aria-label={`Stop asking about ${sum(payback.not_placed)} from ${contact}`}
                onClick={ask}
              >
                <X aria-hidden />
              </Button>
            </div>
            <div className="sm:pl-[3.25rem]">
              <p id={id} className="mt-1 text-[0.8125rem] break-words text-muted-foreground">
                {suggestion.to === "bill" && (
                  <>
                    {contact} owes{" "}
                    <span className="font-figure">
                      {money(suggestion.bill.open, suggestion.bill.currency)}
                    </span>{" "}
                    on {suggestion.bill.name}, {day(suggestion.bill.booking_date)}.
                  </>
                )}
                {suggestion.to === "splitwise" && <>{contact} owes you in Splitwise.</>}
                {suggestion.to === "waiting" && (
                  <>
                    {contact} owes{" "}
                    <span className="font-figure">
                      {money(suggestion.bill.open, suggestion.bill.currency)}
                    </span>{" "}
                    on {suggestion.bill.name}, but your bank hasn't confirmed that payment yet. Wait
                    for it, or choose another payment.
                  </>
                )}
                {suggestion.to === "no-rate" && (
                  <>
                    {contact} owes{" "}
                    <span className="font-figure">
                      {money(suggestion.bill.open, suggestion.bill.currency)}
                    </span>{" "}
                    on {suggestion.bill.name}, but there is no exchange rate for the day this money
                    came.
                  </>
                )}
                {suggestion.to === "nothing" && <>{contact} owes you nothing. What was this for?</>}
                {amount > 0 && rest > 0 && (
                  <>
                    {" "}
                    <span className="font-figure">{sum(rest)}</span> is left to place after that.
                  </>
                )}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {suggestion.to === "bill" && (
                  <Button
                    // A long name shortens with "…" rather than leaving the card on a phone.
                    className="max-w-full shrink"
                    aria-describedby={id}
                    disabled={busy}
                    onClick={() => onPut(suggestion.bill, amount)}
                  >
                    <span className="truncate">
                      Put {sum(amount)} on {suggestion.bill.name}
                    </span>
                  </Button>
                )}
                {suggestion.to === "splitwise" && (
                  <Button
                    aria-describedby={id}
                    disabled={busy}
                    onClick={() => onPut("splitwise", amount)}
                  >
                    Send {sum(amount)} to Splitwise
                  </Button>
                )}
                <Button
                  variant="secondary"
                  aria-describedby={id}
                  disabled={busy}
                  onClick={onChange}
                >
                  {amount > 0 ? "Change" : "Choose a payment"}
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </li>
  );
}
