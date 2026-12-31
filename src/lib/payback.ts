import { supabase } from "@/integrations/supabase/client";
import type { GroupSummary } from "@/lib/import/splitwise-balances";
import { cleanMerchantName } from "@/lib/merchant-name";
import { money, nameProblem, NO_NAME, personKey, type SplitPerson } from "@/lib/splits";
import { formatBookingDateShort, txId, type TxKey } from "@/lib/transactions";
import { txKey } from "@/lib/import/splitwise-match";

/** A recent incoming payment nobody has checked yet (see payback_candidates in the backend). */
export interface PaybackCandidate extends TxKey {
  booking_date: string;
  amount: number;
  currency: string;
  amount_eur: number | null;
  payer: string | null;
  /** The contact this payer was linked to the last time you confirmed one of their payments. */
  linked_contact: string | null;
}

/** Someone who owes you money right now, from split bills and Splitwise, in euros. */
export interface Debtor {
  name: string;
  open: number;
  /** The part of `open` that is a Splitwise balance (settled in Splitwise, not here). */
  onSplitwise: number;
  /** Only a Splitwise balance: Alopex has no bills of theirs to settle. */
  splitwiseOnly: boolean;
}

type SuggestReason = "linked" | "name" | "amount";

export interface PaybackSuggestion {
  payment: PaybackCandidate;
  debtor: Debtor;
  reason: SuggestReason;
}

const CANDIDATE_DAYS = 60;

export async function fetchPaybackCandidates(): Promise<Array<PaybackCandidate>> {
  const { data, error } = await supabase.rpc("payback_candidates", { p_days: CANDIDATE_DAYS });
  if (error) throw error;
  return (data ?? []) as Array<PaybackCandidate>;
}

/**
 * Everyone who owes you, once per name (case-insensitive): open split bills plus what Splitwise
 * says they owe you. Splitwise amounts without a euro rate are left out.
 */
export function debtorsFrom(
  people: Array<SplitPerson>,
  groups: Array<GroupSummary>,
  rate: (currency: string) => number | null,
): Array<Debtor> {
  const byName = new Map<string, Debtor & { fromSplits: boolean }>();
  const add = (name: string, value: number, fromSplits: boolean) => {
    const sw = fromSplits ? 0 : value;
    const key = name.trim().toLowerCase();
    // The server records names up to 100 characters (record_payback): longer ones can't be asked.
    if (!key || [...name.trim()].length > 100) return;
    const hit = byName.get(key);
    if (hit) {
      hit.open += value;
      hit.onSplitwise += sw;
      hit.fromSplits ||= fromSplits;
    } else
      byName.set(key, {
        name: name.trim(),
        open: value,
        onSplitwise: sw,
        splitwiseOnly: false,
        fromSplits,
      });
  };
  // Bills with no name ("Not assigned") have nobody to pay them back.
  for (const p of people) if (p.open > 0 && p.name !== NO_NAME) add(p.name, p.open, true);
  for (const g of groups) {
    const r2e = rate(g.currency);
    if (r2e === null) continue;
    for (const p of g.people) if (p.owesYou) add(p.person, Math.abs(p.balance) * r2e, false);
  }
  return [...byName.values()]
    .map(({ fromSplits, ...d }) => ({
      ...d,
      open: Math.round(d.open * 100) / 100,
      onSplitwise: Math.round(d.onSplitwise * 100) / 100,
      splitwiseOnly: !fromSplits,
    }))
    .filter((d) => d.open >= 0.01)
    .sort((a, b) => b.open - a.open || a.name.localeCompare(b.name));
}

/**
 * Who owes you on Splitwise in a currency with no euro rate. debtorsFrom leaves those amounts out,
 * so a guess that ignored these people could pin their money on somebody else.
 */
export function namesWithoutRate(
  groups: Array<GroupSummary>,
  rate: (currency: string) => number | null,
): Array<string> {
  const names = new Set<string>();
  for (const g of groups) {
    if (rate(g.currency) !== null) continue;
    for (const p of g.people) if (p.owesYou && p.person.trim()) names.add(p.person.trim());
  }
  return [...names];
}

// Lower case, no accents, words only: "Mario  VÈRDI." → ["mario", "verdi"].
const words = (name: string): Array<string> =>
  name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

// Legal forms: a payer with one of these is a company, never a friend paying you back. Dotted
// forms ("S.r.l.") come apart into letters, so runs of single letters are joined before the check.
const COMPANY = new Set([
  "srl",
  "srls",
  "spa",
  "snc",
  "sas",
  "sapa",
  "scarl",
  "gmbh",
  "kg",
  "ag",
  "ug",
  "ltd",
  "llc",
  "plc",
  "inc",
  "corp",
  "co",
  "sarl",
  "bv",
  "nv",
  "slu",
  "lda",
  "kft",
  "sro",
]);
const isCompany = (p: Array<string>): boolean => {
  const joined: Array<string> = [];
  let run = "";
  for (const w of [...p, ""]) {
    if (w.length === 1) run += w;
    else {
      if (run) joined.push(run);
      run = "";
      if (w) joined.push(w);
    }
  }
  return joined.some((w) => COMPANY.has(w));
};

/**
 * Whether the bank's payer name could be the contact you wrote down. Generous on purpose: it only
 * puts a question to you. Matches "Anna" to "Anna Rossi" (one word: a whole word of the payer's),
 * "Mar Verdi" to "Mario Verdi" (several words: each starts a different word of the payer's, 3+
 * letters, the whole word, or an initial next to a whole word), and run-together nicknames like "Marverdi" (the start of the first
 * name plus the surname). A company payer never matches.
 */
export function namesLookAlike(payer: string | null, contact: string): boolean {
  if (!payer) return false;
  const p = words(payer);
  const c = words(contact);
  if (p.length === 0 || c.length === 0 || isCompany(p)) return false;
  const used = new Set<number>();
  const several = c.length > 1;
  // An initial ("M. Verdi", "Luca M") stands for any word starting with it, but only next to a
  // word of 2+ letters that matched (whole, or as a 3+ letter start): "A R" alone is too little.
  const initial = (a: string, b: string) => a.length === 1 && b.startsWith(a);
  let whole = false;
  const allWords = c.every((w) => {
    const i = p.findIndex(
      (pw, idx) =>
        !used.has(idx) &&
        (pw === w ||
          (several && ((w.length >= 3 && pw.startsWith(w)) || initial(w, pw) || initial(pw, w)))),
    );
    if (i < 0) return false;
    used.add(i);
    whole ||= (p[i] ?? "").length > 1 && w.length > 1;
    return true;
  });
  if (allWords && whole) return true;
  const nick = c[0];
  if (several || p.length < 2 || nick === undefined) return false;
  if (nick === p.join("")) return true;
  // First-name start + surname, either order of the payer's words ("Verdi Mario" too).
  const ends = [p[0] ?? "", p[p.length - 1] ?? ""];
  for (const [first, last] of [ends, [...ends].reverse()] as Array<[string, string]>) {
    if (last.length < 3 || !nick.endsWith(last)) continue;
    const head = nick.slice(0, nick.length - last.length);
    if (head.length >= 2 && first.startsWith(head)) return true;
  }
  return false;
}

const sameCents = (a: number, b: number) => Math.abs(a - b) < 0.005;

/**
 * Leaves out the payments To link already suggests for a Splitwise expense (a settle-up someone paid
 * you): that list asks about them, so "Is this Anna?" would ask about the same money twice. Said
 * no to there, a payment is no longer suggested and comes back here.
 */
export function withoutToLink(
  payments: Array<PaybackCandidate>,
  suggested: Array<{ accountUid: string; entryReference: string }>,
): Array<PaybackCandidate> {
  const taken = new Set(suggested.map(txKey));
  return payments.filter((p) => !taken.has(txId(p)));
}

/**
 * The question to ask for each payment, best guess first: a payer you linked before (only while
 * that person still owes you), else a payer whose name looks like someone who owes you, else
 * someone who owes you exactly this amount (only when one person does). Payments with no guess
 * are left out: most incoming money is not a payback.
 *
 * `leftOut` names people whose debt has no euro value (namesWithoutRate). While there are any, no
 * amount is matched, and a payer's name that also fits one of them is not asked about.
 */
export function suggestPaybacks(
  payments: Array<PaybackCandidate>,
  debtors: Array<Debtor>,
  leftOut: Array<string> = [],
): Array<PaybackSuggestion> {
  const find = (name: string) =>
    debtors.find((d) => d.name.toLowerCase() === name.trim().toLowerCase());
  const out: Array<PaybackSuggestion> = [];
  // One question per person at a time, about their newest payment: two at once could ask about
  // more than they owe. The next shows once that one is answered.
  const asked = new Set<string>();
  const add = (s: PaybackSuggestion) => {
    if (asked.has(s.debtor.name)) return;
    asked.add(s.debtor.name);
    out.push(s);
  };
  const newestFirst = [...payments].sort((a, b) => b.booking_date.localeCompare(a.booking_date));
  for (const payment of newestFirst) {
    if (payment.linked_contact) {
      const debtor = find(payment.linked_contact);
      if (debtor) add({ payment, debtor, reason: "linked" });
      continue;
    }
    const byName = debtors.filter((d) => namesLookAlike(payment.payer, d.name));
    const unvalued = leftOut.filter((name) => namesLookAlike(payment.payer, name));
    if (unvalued.length > 0) {
      // The payer may be somebody whose debt we can't value: ask only if it's one and the same person.
      const people = new Set(
        [...byName.map((d) => d.name), ...unvalued].map((n) => n.toLowerCase()),
      );
      if (people.size > 1) continue;
    }
    if (byName.length > 0) {
      // Several look alike: the one whose debt is closest to the amount.
      const amount = payment.amount_eur ?? 0;
      const [best] = [...byName].sort(
        (a, b) => Math.abs(a.open - amount) - Math.abs(b.open - amount),
      );
      if (best) add({ payment, debtor: best, reason: "name" });
      continue;
    }
    // With a debt missing, "only one person owes this amount" can't be known.
    if (payment.amount_eur === null || leftOut.length > 0) continue;
    const byAmount = debtors.filter((d) => sameCents(d.open, payment.amount_eur as number));
    const [only] = byAmount;
    if (only && byAmount.length === 1) add({ payment, debtor: only, reason: "amount" });
  }
  return out;
}

export interface PaybackResult {
  settled: Array<string>;
  settled_eur: number;
  left_eur: number | null;
  linked: boolean;
}

/** What happened, in one sentence for the toast. */
export function paybackMessage(
  name: string,
  result: PaybackResult,
  splitwiseOnly: boolean,
  money: (eur: number) => string,
): string {
  const n = result.settled.length;
  // Nothing was lowered, so all of it waits on the page. Splitwise is asked about there, once some
  // of the money really goes to it.
  const where = "Say where it goes in Money to place, on Who owes you.";
  if (n === 0)
    return splitwiseOnly
      ? `Marked as ${name} paying you back. ${where}`
      : `Marked as ${name} paying you back. No bill was fully covered, so none was settled. ${where}`;
  const bills = n === 1 ? "1 bill" : `${n} bills`;
  const left =
    result.left_eur && result.left_eur >= 0.01 ? `, ${money(result.left_eur)} left over` : "";
  return `${name} paid you back: ${bills} settled${left}.`;
}

/** The toast after "Not a payback" (or "Not Anna" on a payer you had linked). */
export const dismissMessage = (name: string, linked: boolean): string =>
  linked
    ? `Got it: not ${name}. This payer is no longer linked to them.`
    : "Got it: not a payback.";

/** What they owe you, in the parts the page shows: "€256.00 in bills + €30.50 on Splitwise". */
export function owesLine(d: Debtor, money: (eur: number) => string): string {
  const bills = Math.round((d.open - d.onSplitwise) * 100) / 100;
  if (d.onSplitwise < 0.01) return `owes you ${money(d.open)}`;
  if (bills < 0.01) return `owes you ${money(d.onSplitwise)} on Splitwise`;
  return `owes you ${money(bills)} in bills + ${money(d.onSplitwise)} on Splitwise`;
}

// ---------- "This is a payback": the payment, the person, the bills ----------

/** An incoming payment with everything that decides whether it can be a payback. */
export interface PaymentIn extends TxKey {
  credit_debit_indicator: string | null;
  amount: number;
  currency: string;
  booking_date: string | null;
  creditor_name: string | null;
  debtor_name: string | null;
  remittance_info: string | null;
  bank_transaction_code: string | null;
  flow_type: string | null;
  flow_source: string | null;
  refund_of: string | null;
  personal_amount: number | null;
  import_batch_id: string | null;
  own_counterparty: boolean | null;
  credit_answer: string | null;
  pending: boolean | null;
  /** Who paid you back with it; "" when you said it is not a payback; null when nobody said. */
  payback_contact: string | null;
  /** The type it had before the payback, when that was set by hand or was a transfer. */
  payback_prior_flow: string | null;
  /** Who Alopex remembered as this payer, until you said it is not a payback. */
  dismissed_link_contact?: string | null;
  /** The money-in half of a transfer between own accounts that is sure. */
  confirmed_transfer: boolean;
}

const OWN_MONEY = "This is your own money, moved between your accounts, so it can't be a payback.";

/** Why this payment can't be a payback, in words, or null when it can. Mirrors can_be_payback. */
export function notPaybackReason(p: PaymentIn): string | null {
  if (p.credit_debit_indicator !== "CRDT") return "Only money in can be a payback.";
  if (p.pending)
    return "The bank hasn't confirmed this payment yet. You can mark it as a payback once it does.";
  if (p.refund_of != null || !["income", "uncounted", "transfer"].includes(p.flow_type ?? "income"))
    return "This is a refund, so it can't be a payback.";
  if (p.personal_amount != null) return "This payment is split, so it can't be a payback.";
  if (p.import_batch_id != null)
    return "This payment is linked to a Splitwise expense, so it can't be a payback here.";
  if (p.flow_source === "broker")
    return "Your broker's CSV says what this money was, so it can't be a payback.";
  if (p.credit_answer === "sold_investment")
    return "You said this came from an investment you sold, so it can't be a payback.";
  if (
    p.own_counterparty ||
    p.credit_answer === "own_money" ||
    ["own_account", "pair"].includes(p.flow_source ?? "") ||
    (p.flow_type === "transfer" && p.confirmed_transfer)
  )
    return OWN_MONEY;
  if (!(p.amount > 0)) return "This payment has no amount, so it can't be a payback.";
  return null;
}

/**
 * Who can have paid: the people who owe you first (the one the bank's name looks like on top), then
 * the other names you know. `unvalued` owe you on Splitwise in a currency with no euro rate.
 */
export function payersFrom(
  debtors: Array<Debtor>,
  contacts: Array<string>,
  unvalued: Array<string>,
  payer: string | null,
): { owing: Array<Debtor>; others: Array<string> } {
  const alike = (d: Debtor) => Number(namesLookAlike(payer, d.name));
  const seen = new Set([personKey(NO_NAME), ...debtors.map((d) => personKey(d.name))]);
  const others: Array<string> = [];
  for (const name of [...unvalued, ...contacts]) {
    const key = personKey(name);
    if (!key || seen.has(key) || nameProblem(name.trim())) continue;
    seen.add(key);
    others.push(name.trim());
  }
  return { owing: [...debtors].sort((a, b) => alike(b) - alike(a)), others };
}

/** What one person still owes on one bill, and how much of this payback the database puts on it. */
export interface PaybackShare extends TxKey {
  person: string;
  booking_date: string | null;
  /** The bill's currency: `open` is in it. */
  currency: string;
  open: number;
  /** In the payment's currency, on the day it arrived. */
  open_value: number;
  amount: number;
  ask_paid_in_full: boolean;
}

export interface PaybackPreview {
  shares: Array<PaybackShare>;
  not_placed: number;
  currency: string;
}

const cents = (value: number): number => Math.round(value * 100);

/** One bill as the user left it: null is an amount that can't be read, 0 a bill left out. */
export interface PickedShare {
  share: PaybackShare;
  amount: number | null;
}

/** One bill as apply_payback takes it. */
export interface PaybackSent extends TxKey {
  amount: number;
  paid_in_full: boolean;
}

/**
 * What saving these amounts does: what is wrong with them, what fits no bill, and whether to ask
 * "Did Anna pay in full?" (another currency and at most 3% apart, as apply_payback allows).
 * `picked` keeps the order of the preview.
 */
export function paybackPlan(total: number, currency: string, picked: Array<PickedShare>) {
  const used = picked.filter((p) => p.amount !== 0);
  const placed = used.reduce((sum, p) => sum + cents(p.amount ?? 0), 0);
  const extra = cents(total) - placed;
  let problem: string | null = null;
  if (used.some((p) => p.amount === null || p.amount < 0))
    problem = "Enter an amount for each bill.";
  else if (used.some((p) => cents(p.amount!) > cents(p.share.open_value)))
    problem = "That is more than is still open on the bill.";
  else if (extra < 0) problem = `That is ${money(-extra / 100, currency)} more than this payment.`;

  // Bills in another currency paid in part; else, with money left over, the last bill paid.
  const foreign = (p: PickedShare) => p.share.currency !== currency;
  const last = used.at(-1);
  const short = used.filter((p) => foreign(p) && cents(p.amount ?? 0) < cents(p.share.open_value));
  const off = short.length > 0 ? short : extra > 0 && last && foreign(last) ? [last] : [];
  // The first of them takes the money left aside, as in the database.
  const gaps = off.map(
    (p, i) => cents(p.amount ?? 0) + (i === 0 ? extra : 0) - cents(p.share.open_value),
  );
  const gap = gaps.reduce((sum, g) => sum + Math.abs(g), 0);
  const worth = used.reduce((sum, p) => sum + cents(p.share.open_value), 0);
  const ask =
    problem === null && gap > 0 && gap * 100 <= 3 * worth
      ? { gap: gap / 100, over: gaps.reduce((sum, g) => sum + g, 0) > 0 }
      : null;
  return {
    problem,
    notPlaced: Math.max(extra, 0) / 100,
    ask,
    /** The list apply_payback takes: never a bill with nothing on it. */
    send: (paidInFull: boolean): Array<PaybackSent> =>
      used.map((p) => ({
        account_uid: p.share.account_uid,
        entry_reference: p.share.entry_reference,
        amount: p.amount ?? 0,
        paid_in_full: paidInFull && ask !== null && off.includes(p),
      })),
  };
}

/** The toast after "This is a payback". */
export function appliedMessage(
  name: string,
  bills: number,
  notPlaced: number,
  format: (value: number) => string,
): string {
  const start =
    bills === 0
      ? `Marked as ${name} paying you back`
      : `${name} paid you back: ${bills === 1 ? "1 bill" : `${bills} bills`} updated`;
  const rest = notPlaced >= 0.005 ? `, ${format(notPlaced)} not placed` : "";
  return `${start}${rest}. It is now under Transfers.`;
}

/** A bill this payback paid, as undoing it needs it. */
export interface PaybackBill extends TxKey {
  creditor_name: string | null;
  booking_date: string | null;
  currency: string;
  amount: number;
  personal_amount: number | null;
  credit_debit_indicator: string | null;
  settled_by_ref: string | null;
  /** Deleted since: nothing more is known about it. */
  deleted?: boolean;
}

/** One thing a payback did, from payback_uses. */
export interface PaybackUse {
  kind: string;
  bill_account: string | null;
  bill_ref: string | null;
  amount: number | null;
  payback_amount: number | null;
  payback_currency: string | null;
}

/** Everything undoing this payback changes, one line each. */
export function undoChanges(
  payment: PaymentIn,
  uses: Array<PaybackUse>,
  bills: Array<PaybackBill>,
  /** Whether this sender is still remembered as that person: undoing leaves that as it is. */
  stillLinked = false,
  now: Date = new Date(),
): Array<string> {
  if (payment.payback_contact === "") {
    const remembered = payment.dismissed_link_contact;
    return [
      "Alopex can ask again if this payment is a payback.",
      ...(remembered ? [`Alopex remembers again that this sender is ${remembered}.`] : []),
    ];
  }
  const name = payment.payback_contact ?? "";
  const billOf = new Map(bills.map((b) => [txId(b), b]));
  const describe = (id: string) => {
    const b = billOf.get(id);
    return {
      what: b
        ? `${cleanMerchantName(b.creditor_name) ?? "Bill"}, ${formatBookingDateShort(b.booking_date, now)}`
        : "A bill",
      currency: b?.currency ?? payment.currency,
      refund: b?.credit_debit_indicator === "CRDT",
    };
  };
  const reopens = new Map<string, number>();
  const placed: Array<string> = [];
  const splitwise: Array<string> = [];
  for (const u of uses) {
    const sum = money(u.payback_amount ?? 0, u.payback_currency ?? payment.currency);
    if (u.kind === "splitwise") splitwise.push(`${sum} no longer counts toward Splitwise.`);
    if (u.kind === "dismissed") placed.push(`${sum} you dismissed is no longer dismissed.`);
    if (u.bill_ref === null) continue;
    const id = txId({ account_uid: u.bill_account, entry_reference: u.bill_ref });
    if (u.kind === "extra") {
      const { what, currency } = describe(id);
      placed.push(`${what}: your part goes back up by ${money(u.amount ?? 0, currency)}.`);
    } else reopens.set(id, (reopens.get(id) ?? 0) + cents(u.amount ?? 0));
  }
  // Alopex can't change Splitwise, and doesn't know whether you wrote it there.
  if (splitwise.length > 0)
    splitwise.push("If you recorded this in Splitwise, remove it there too.");
  // Bills settled whole, from before amounts per person: all that was not yours opens again.
  for (const b of bills)
    if (b.settled_by_ref !== null && !reopens.has(txId(b)))
      reopens.set(txId(b), cents(b.amount) - cents(b.personal_amount ?? 0));
  const lines = [...reopens].map(([id, amount]) => {
    if (billOf.get(id)?.deleted) return "A deleted bill no longer counts as paid.";
    const { what, currency, refund } = describe(id);
    const sum = money(amount / 100, currency);
    return refund
      ? `${what}: you owe ${name} ${sum} again.`
      : `${what}: ${name} owes you ${sum} again.`;
  });
  const linked = stillLinked ? [`Alopex still remembers that this sender is ${name}.`] : [];
  return [...lines, ...splitwise, ...placed, becomes(payment), ...linked];
}

const blank = (text: string | null) => !text?.trim();

function becomes(p: PaymentIn): string {
  if (p.payback_prior_flow === "transfer") return "The payment goes back to being a transfer.";
  const unexplained =
    p.payback_prior_flow === null &&
    p.credit_answer === null &&
    [p.creditor_name, p.debtor_name, p.remittance_info, p.bank_transaction_code].every(blank);
  return unexplained
    ? "The payment goes back to income, or to money not counted yet if Alopex can't tell what it was."
    : "The payment counts as income again.";
}
