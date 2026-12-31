import { signedEur } from "./bank-activity";
import { type DemoDb, type Tx } from "./helpers";

type CreditRow = DemoDb["v_unexplained_credits"][number];

/** Mirror of broker_sources: the banks whose CSV Alopex can read. */
const BROKER_SOURCES: Record<string, string> = { "Trade Republic": "trade_republic" };

const DAY = 86_400_000;
const daysBefore = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) - n * DAY).toISOString().slice(0, 10);
const blank = (v: unknown) => String(v ?? "").trim() === "";

/** Mirror of is_unexplained_credit: money in that the bank sent with no name, note or code. */
export function isUnexplainedCredit(t: Tx): boolean {
  return (
    t.credit_debit_indicator === "CRDT" &&
    t.import_batch_id == null &&
    [t.creditor_name, t.debtor_name, t.remittance_info, t.bank_transaction_code].every(blank)
  );
}

export const CREDIT_ANSWERS = [
  "sold_investment",
  "own_money",
  "interest",
  "salary",
  "other_income",
];

const answerFlow = (answer: string): string =>
  answer === "sold_investment" || answer === "own_money" ? "transfer" : "income";

/** The check answer_credits makes on each payment before it writes anything. */
export const canAnswer = (t: Tx): boolean =>
  !t.payback_contact &&
  (t.flow_type === "uncounted" ||
    t.credit_answer != null ||
    (t.flow_source === "broker" && isUnexplainedCredit(t)));

/** Taking the answer away: the payment waits again, with only a category picked by hand left. */
function clearedCredit(t: Tx): Partial<Tx> {
  if (t.flow_source === "broker") return { credit_answer: null };
  const byRule = t.category_source === "rule";
  return {
    credit_answer: null,
    flow_type: "uncounted",
    flow_source: "default",
    category: byRule ? null : t.category,
    category_source: byRule ? null : t.category_source,
  };
}

/** What answer_credits writes on a payment for the given answer. */
export function answeredCredit(t: Tx, answer: string | null): Partial<Tx> {
  if (answer === null) return clearedCredit(t);
  const picked = (t.category_source === "manual" || t.category_source === "legacy") && t.category;
  const transfer = answerFlow(answer) === "transfer";
  return {
    credit_answer: answer,
    flow_type: answerFlow(answer),
    // An answer given over what a CSV says is the user's last word.
    flow_source:
      t.flow_source === "broker" || (t.flow_source === "user" && t.credit_answer != null)
        ? "user"
        : "answer",
    ...(!picked && { category: transfer ? "Transfer" : "Income", category_source: "rule" }),
  };
}

/** Which answers settle whether money in comes regularly. */
const INCOME_KIND: Record<string, string> = { salary: "regular", other_income: "one_off" };

/** The view's state column, in the order the database checks it. */
function stateOf(t: Tx): string | null {
  if (t.payback_contact) return "payback";
  if (t.flow_type === "uncounted") return "waiting";
  if (t.flow_source === "broker") return "csv";
  if (t.credit_answer == null) return null;
  if (t.flow_source === "user") return "final";
  return "answered";
}

/** Mirror of the update triggers: what else changes when the browser edits a payment. */
export function handEdit(t: Tx, patch: Partial<Tx>): Partial<Tx> {
  if (patch.flow_type !== undefined && patch.flow_type !== t.flow_type)
    return patch.flow_type === null || "payback_contact" in patch ? {} : { credit_answer: null };
  if (t.flow_type !== "uncounted" || !patch.category || patch.category === t.category) return {};
  return patch.category === "Transfer"
    ? { flow_type: "transfer", flow_source: "user" }
    : { flow_type: "income", flow_source: "default" };
}

/** What the CSV row linked to a payment says it was. */
function csvSays(db: DemoDb, ref: string | null): string | null {
  if (db.holding_trades.some((h) => ref === `trade:${h.id}`)) return "sold_investment";
  const e = db.investment_events.find((x) => ref === `event:${x.id}`);
  if (e?.kind === "deposit" && e.sender === "own") return "own_money";
  if (e?.kind === "deposit" && e.sender === "other") return "other_income";
  return e?.kind ?? null;
}

/** The last day any imported file of the account's bank covers. */
function lastCsvDate(db: DemoDb, account: string): string | null {
  const source = BROKER_SOURCES[db.accounts.find((a) => a.uid === account)?.bank_name ?? ""];
  if (!source) return null;
  const days = [
    ...db.holding_trades.filter((h) => h.source === source).map((h) => h.trade_date),
    ...db.investment_events.filter((e) => e.source === source).map((e) => e.event_date),
  ];
  return days.sort().at(-1) ?? null;
}

/**
 * Undoing a payback: a transfer and a type set by hand come back, a payment with no name is asked
 * about again, any other goes back to the bank's word (money in: income).
 */
export const flowAfterUndo = (t: Tx): Pick<Tx, "flow_type" | "flow_source"> =>
  t.payback_prior_flow
    ? { flow_type: t.payback_prior_flow, flow_source: t.payback_prior_source ?? "user" }
    : t.credit_answer
      ? { flow_type: answerFlow(t.credit_answer), flow_source: "answer" }
      : isUnexplainedCredit(t)
        ? { flow_type: "uncounted", flow_source: "default" }
        : { flow_type: null, flow_source: null };

/** Mirror of the view v_unexplained_credits. */
export function unexplainedCredits(db: DemoDb, today: string): Array<CreditRow> {
  return db.transactions.flatMap((t) => {
    if (t.deleted_at || t.credit_debit_indicator !== "CRDT") return [];
    // An answered payment stays listed even if the bank sends its name later.
    if (t.credit_answer == null && !isUnexplainedCredit(t)) return [];
    const state = stateOf(t);
    if (!state) return [];
    const says = csvSays(db, t.broker_ref);
    const lastCsv = lastCsvDate(db, t.account_uid);
    const day = t.booking_date ?? t.value_date ?? (t.created_at ?? "").slice(0, 10);
    return [
      {
        account_uid: t.account_uid,
        after_last_csv: lastCsv === null ? null : day > lastCsv,
        amount: t.amount,
        amount_eur: signedEur(t),
        booking_date: t.booking_date,
        credit_answer: t.credit_answer,
        csv_corrected: state === "csv" && t.credit_answer != null && says !== t.credit_answer,
        csv_says: says,
        currency: t.currency,
        entry_reference: t.entry_reference,
        income_kind:
          t.flow_type === "income" && (t.flow_source === "answer" || t.flow_source === "user")
            ? (INCOME_KIND[t.credit_answer ?? ""] ?? null)
            : null,
        last_csv_date: lastCsv,
        pending: t.pending,
        question_due: state === "waiting" && day <= daysBefore(today, 4),
        state,
        user_id: t.user_id,
      },
    ];
  });
}
