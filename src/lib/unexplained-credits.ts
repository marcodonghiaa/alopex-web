import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { readPages } from "@/lib/read-pages";
import type { TxKey } from "@/lib/transactions";

type ViewRow = Database["public"]["Views"]["v_unexplained_credits"]["Row"];

/**
 * An "unexplained credit": money in that the bank sent with no name, note or code. It stays out of
 * income until a broker CSV or the user says what it was.
 */
export interface UnexplainedCredit
  extends
    TxKey,
    Pick<
      ViewRow,
      | "booking_date"
      | "amount_eur"
      | "pending"
      | "state"
      | "question_due"
      | "credit_answer"
      | "csv_says"
      | "csv_corrected"
      | "last_csv_date"
      | "after_last_csv"
    > {
  // The view's types say every column may be null; these two never are in the table behind it.
  currency: string;
  amount: number;
}

/** What the user can say a credit was, in the order the card offers it. "Payback" has its own flow. */
export const CREDIT_ANSWERS = [
  { value: "sold_investment", label: "I sold an investment" },
  { value: "own_money", label: "My own money" },
  { value: "interest", label: "Interest" },
  { value: "salary", label: "Salary" },
  { value: "other_income", label: "Gift or other income" },
] as const;

export type CreditAnswer = (typeof CREDIT_ANSWERS)[number]["value"];

/** Every unexplained credit, answered or not, newest first. */
export const unexplainedCreditsQuery = {
  queryKey: ["unexplained-credits"],
  queryFn: () =>
    readPages<UnexplainedCredit>((from, to) =>
      supabase
        .from("v_unexplained_credits")
        .select(
          "account_uid,entry_reference,booking_date,currency,amount,amount_eur,pending,state,question_due,credit_answer,csv_says,csv_corrected,last_csv_date,after_last_csv",
        )
        .order("booking_date", { ascending: false })
        .order("entry_reference")
        .order("account_uid")
        .range(from, to),
    ),
  staleTime: 5 * 60_000,
};

/** A credit to ask about: old enough for the bank to have said more, and really booked. */
export const isDue = (c: UnexplainedCredit): boolean => !!c.question_due && !c.pending;

export const isWaiting = (c: UnexplainedCredit): boolean => c.state === "waiting";

/** The user said what this one was (a payback too), whether or not a CSV has since said otherwise. */
export const isAnswered = (c: UnexplainedCredit): boolean =>
  c.credit_answer != null || isPayback(c);

/** An answer in the card's words; the raw value for one this version doesn't know yet. */
export const answerLabel = (answer: string | null): string =>
  CREDIT_ANSWERS.find((a) => a.value === answer)?.label ?? answer ?? "";

/** Answers that say the money only changed place, so it never counts as income. */
export const isTransferAnswer = (answer: string | null): answer is CreditAnswer =>
  answer === "sold_investment" || answer === "own_money";

export const isPayback = (c: UnexplainedCredit): boolean => c.state === "payback";

// What a CSV row says a payment was, as it reads in "The CSV says this was …".
const CSV_WORDS: Record<string, string> = {
  sold_investment: "a sale",
  own_money: "your own money",
  other_income: "money from someone else",
  interest: "interest",
  dividend: "a dividend",
  reward: "a reward",
};

export const csvWords = (says: string | null): string =>
  says === null ? "something else" : (CSV_WORDS[says] ?? says.replaceAll("_", " "));

/** Money from someone else can be a payback, and a deposit without a sender doesn't say. */
export const csvDisagreesWithPayback = (c: UnexplainedCredit): boolean =>
  isPayback(c) && c.csv_says != null && !["other_income", "deposit"].includes(c.csv_says);

/** Said to be a sale no CSV has confirmed: the investment still counts in net worth, and so does its money. */
export const isUnimportedSale = (c: UnexplainedCredit) =>
  c.credit_answer === "sold_investment" && c.state !== "csv" && !isPayback(c);

/** The last imported day, when a payment still waiting came after it: the file can't explain that one. */
export const staleImportDate = (credits: Array<UnexplainedCredit>): string | null =>
  credits.find((c) => isWaiting(c) && c.after_last_csv)?.last_csv_date ?? null;

/**
 * Money not counted yet, all months together: one sum in euros, then one per currency that has no
 * exchange rate. Pending payments are left out: the bank may still change or drop them.
 */
export function waitingTotals(
  credits: Array<UnexplainedCredit>,
): Array<{ currency: string; amount: number }> {
  const sums = new Map<string, number>();
  for (const c of credits) {
    if (!isWaiting(c) || c.pending) continue;
    const currency = c.amount_eur == null ? c.currency : "EUR";
    sums.set(currency, (sums.get(currency) ?? 0) + (c.amount_eur ?? c.amount));
  }
  return [...sums]
    .map(([currency, amount]) => ({ currency, amount }))
    .sort((a, b) => Number(b.currency === "EUR") - Number(a.currency === "EUR"));
}
