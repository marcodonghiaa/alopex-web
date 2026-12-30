import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { brokerOfBank } from "@/lib/broker-matching";
import { formatDay } from "@/lib/date";
import { formatMoney, txId } from "@/lib/transactions";
import {
  answerLabel,
  CREDIT_ANSWERS,
  csvDisagreesWithPayback,
  csvWords,
  isAnswered,
  isDue,
  isPayback,
  isTransferAnswer,
  isUnimportedSale,
  isWaiting,
  staleImportDate,
  type CreditAnswer,
  type UnexplainedCredit,
} from "@/lib/unexplained-credits";
import { tradesQuery } from "@/lib/use-performance";
import { ImportTrades } from "@/components/holdings/import-trades";
import { Button } from "@/components/ui/button";
import { useAnswerCreditsMutation, useUndoPaybackMutation } from "./mutations";
import { PaybackForm } from "./payback-form";

const money = (c: UnexplainedCredit) => formatMoney(c.amount, c.currency);
const day = (c: UnexplainedCredit) => (c.booking_date ? formatDay(c.booking_date) : "No date");

const HEADING = "text-xs font-semibold text-foreground";
const NOTE = "text-xs text-muted-foreground";

// The part of the "To review" card about money the bank sent without saying where it came from.
export function UncountedCredits({
  credits,
  bankFor,
}: {
  credits: Array<UnexplainedCredit>;
  /** The bank of an account, by the account's id. */
  bankFor: (accountUid: string | null) => string;
}) {
  const due = credits.filter(isDue);
  const early = credits.filter((c) => isWaiting(c) && !isDue(c));
  const answered = credits.filter(isAnswered);
  const lastImport = staleImportDate(credits);
  return (
    <div className="divide-y border-t">
      {lastImport && (
        <p className="px-4 py-3 text-xs text-foreground sm:px-5">
          Your last import ends on {formatDay(lastImport)}. Import a newer file.
        </p>
      )}
      {due.length > 0 && <DueCredits due={due} bankFor={bankFor} />}
      {early.length > 0 && (
        <div className="px-4 py-3 sm:px-5">
          <h3 className={HEADING}>Too new to ask about</h3>
          <p className={NOTE}>
            The bank may still say what these are. If it doesn&apos;t, the question appears here a
            few days after the payment.
          </p>
          <ul>
            {early.map((c) => (
              <li key={txId(c)} className="flex min-h-11 items-center gap-3 text-sm">
                <Payment credit={c} bankFor={bankFor} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {answered.length > 0 && (
        <div className="px-4 py-3 sm:px-5">
          {credits.length > answered.length && <h3 className={HEADING}>Your answers</h3>}
          <ul className="divide-y">
            {answered.map((c) =>
              isPayback(c) ? (
                <PaybackCredit key={txId(c)} credit={c} bankFor={bankFor} />
              ) : (
                <AnsweredCredit key={txId(c)} credit={c} bankFor={bankFor} />
              ),
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

interface PaymentProps {
  credit: UnexplainedCredit;
  bankFor: (accountUid: string | null) => string;
}

function Payment({ credit, bankFor }: PaymentProps) {
  return (
    <>
      <span className="font-medium text-foreground">{money(credit)}</span>{" "}
      <span className={NOTE}>
        {day(credit)} · {bankFor(credit.account_uid)}
      </span>
    </>
  );
}

// The payments that wait for an answer, and the ways to give one.
function DueCredits({
  due,
  bankFor,
}: {
  due: Array<UnexplainedCredit>;
  bankFor: (accountUid: string | null) => string;
}) {
  const answer = useAnswerCreditsMutation(useQueryClient());
  const [picking, setPicking] = useState(false);
  // The payment the payback form is open for, so the form never moves on to another one.
  const [paybackFor, setPaybackFor] = useState<string | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  // A payment that left the list starts fresh if it comes back, so forget what was set for it.
  const dueIds = new Set(due.map(txId));
  if ([...ticked].some((id) => !dueIds.has(id))) {
    setTicked(new Set([...ticked].filter((id) => dueIds.has(id))));
  }
  if (paybackFor !== null && !dueIds.has(paybackFor)) setPaybackFor(null);
  // With one payment there is nothing to choose, so it needs no box to tick.
  const single = due.length === 1;
  const picked = single ? due : due.filter((c) => ticked.has(txId(c)));

  const broker = due.map((c) => brokerOfBank(bankFor(c.account_uid))).find(Boolean);

  const toggle = (id: string) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <div className="px-4 py-3 sm:px-5">
      <p className={NOTE}>
        The bank doesn&apos;t say where this money came from, so it isn&apos;t in your income yet.
      </p>
      <ul>
        {due.map((c) => (
          <li key={txId(c)}>
            <label className="flex min-h-11 items-center gap-3 text-sm">
              {picking && !single && (
                <input
                  type="checkbox"
                  checked={ticked.has(txId(c))}
                  onChange={() => toggle(txId(c))}
                  className="size-5 rounded border-border accent-primary"
                />
              )}
              <Payment credit={c} bankFor={bankFor} />
            </label>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        {broker && <ImportCsv broker={broker} />}
        <Button variant="secondary" aria-expanded={picking} onClick={() => setPicking((v) => !v)}>
          Answer by hand
        </Button>
      </div>
      {picking && (
        <>
          {!single && (
            <p className={`mt-3 ${NOTE}`}>
              {picked.length === 0
                ? "Pick the payments that share one answer."
                : `${picked.length} picked. What were they?`}
            </p>
          )}
          <AnswerButtons
            disabled={picked.length === 0 || answer.isPending}
            onPick={(value) => answer.mutate({ payments: picked, answer: value })}
            onPayback={() => picked[0] && setPaybackFor(txId(picked[0]))}
            paybackDisabled={picked.length !== 1}
          />
          {picked.length > 1 && (
            <p className={`mt-2 ${NOTE}`}>Payback takes one payment at a time.</p>
          )}
          {picked.length === 1 && picked[0] && paybackFor === txId(picked[0]) && (
            <PaybackForm
              key={txId(picked[0])}
              payment={picked[0]}
              amount={money(picked[0])}
              onClose={() => setPaybackFor(null)}
            />
          )}
        </>
      )}
    </div>
  );
}

// The import window skips trades you already have, so it stays shut until those are loaded.
function ImportCsv({ broker }: { broker: string }) {
  const trades = useQuery(tradesQuery);
  if (trades.data) {
    return (
      <ImportTrades
        kind="stock"
        saved={trades.data.filter((t) => t.kind === "stock")}
        startAt={broker}
      />
    );
  }
  return (
    <>
      <Button disabled>Import CSV</Button>
      {trades.isError && (
        <p className={`order-last basis-full ${NOTE}`}>
          Couldn&apos;t load your saved trades, so a CSV can&apos;t be imported now.
        </p>
      )}
    </>
  );
}

// One payment already explained: what was said, and the way to change it or take it back.
function AnsweredCredit({ credit, bankFor }: PaymentProps) {
  const answer = useAnswerCreditsMutation(useQueryClient());
  const [changing, setChanging] = useState(false);
  const [payback, setPayback] = useState(false);
  const send = (value: CreditAnswer | null) =>
    answer.mutate({ payments: [credit], answer: value }, { onSuccess: () => setChanging(false) });
  return (
    <li aria-label={`${money(credit)}, ${day(credit)}`} className="py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 basis-full text-sm sm:flex-1">
          <Payment credit={credit} bankFor={bankFor} />
          {credit.csv_corrected ? (
            <p className={NOTE}>
              The CSV says this was {csvWords(credit.csv_says)}. You said{" "}
              {answerLabel(credit.credit_answer)}.
            </p>
          ) : (
            <div className={NOTE}>{answerLabel(credit.credit_answer)}</div>
          )}
          {isUnimportedSale(credit) && (
            <p className={NOTE}>
              Your net worth is too high until you import the CSV with this sale.
            </p>
          )}
        </div>
        {credit.csv_corrected && (
          <Button
            variant="secondary"
            disabled={answer.isPending}
            // Saying the same answer again, now over the CSV, is what makes it win.
            onClick={() => send(credit.credit_answer as CreditAnswer)}
          >
            Put my answer back
          </Button>
        )}
        <Button
          variant="secondary"
          aria-expanded={changing}
          disabled={answer.isPending}
          onClick={() => setChanging((v) => !v)}
        >
          Change
        </Button>
        <Button variant="secondary" disabled={answer.isPending} onClick={() => send(null)}>
          Clear
        </Button>
      </div>
      {changing && (
        <AnswerButtons
          current={credit.credit_answer}
          disabled={answer.isPending}
          onPick={(value) => send(value)}
          // The database refuses a payback while a CSV decides what the payment was.
          onPayback={credit.state === "csv" ? undefined : () => setPayback(true)}
        />
      )}
      {changing && payback && (
        <PaybackForm
          payment={credit}
          amount={money(credit)}
          transferAnswer={isTransferAnswer(credit.credit_answer) ? credit.credit_answer : undefined}
          onClose={() => setPayback(false)}
        />
      )}
    </li>
  );
}

// One payment recorded as a payback. A CSV that says otherwise is only reported: bills may be settled.
function PaybackCredit({ credit, bankFor }: PaymentProps) {
  const undo = useUndoPaybackMutation(useQueryClient());
  return (
    <li aria-label={`${money(credit)}, ${day(credit)}`} className="py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 basis-full text-sm sm:flex-1">
          <Payment credit={credit} bankFor={bankFor} />
          <div className={NOTE}>Payback</div>
          {csvDisagreesWithPayback(credit) && (
            <p className={NOTE}>
              The CSV says this was {csvWords(credit.csv_says)}. Nothing was changed.
            </p>
          )}
        </div>
        <Button
          variant="secondary"
          // Off after a success too: the row stays until the list reloads, with nothing left to undo.
          disabled={undo.isPending || undo.isSuccess}
          onClick={() => undo.mutate({ payment: credit, forget: false })}
        >
          Undo payback
        </Button>
      </div>
    </li>
  );
}

function AnswerButtons({
  current,
  disabled,
  onPick,
  onPayback,
  paybackDisabled,
}: {
  /** The answer stored now: left out, as picking it would change nothing. */
  current?: string | null;
  disabled: boolean;
  onPick: (answer: CreditAnswer) => void;
  onPayback?: (() => void) | undefined;
  /** Payback is said of one payment, so it waits while several are picked. */
  paybackDisabled?: boolean;
}) {
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {CREDIT_ANSWERS.filter((a) => a.value !== current).map((a) => (
        <Button
          key={a.value}
          variant="secondary"
          disabled={disabled}
          onClick={() => onPick(a.value)}
        >
          {a.label}
        </Button>
      ))}
      {onPayback && (
        <Button variant="secondary" disabled={disabled || paybackDisabled} onClick={onPayback}>
          Payback
        </Button>
      )}
    </div>
  );
}
