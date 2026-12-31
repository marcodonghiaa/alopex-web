import { rateToEur, round2, type DemoDb, type Tx } from "./helpers";
import {
  addUse,
  matchSettled,
  personKey,
  personShares,
  refuse,
  saveEqualParts,
  sharesOf,
} from "./shares";

// "This is a payback": the database's preview_payback and apply_payback, on the demo's tables.

type Key = { account_uid: string; entry_reference: string };
export const cents = (n: number) => Math.round(n * 100);
export const isRow = (t: Tx, key: { account_uid: unknown; entry_reference: unknown }) =>
  t.account_uid === key.account_uid && t.entry_reference === key.entry_reference;

/** Mirror of can_be_payback. */
function canBePayback(db: DemoDb, t: Tx): boolean {
  return (
    t.amount > 0 &&
    ["income", "uncounted", "transfer"].includes(t.flow_type ?? "income") &&
    !t.pending &&
    t.refund_of == null &&
    t.personal_amount == null &&
    t.import_batch_id == null &&
    !t.own_counterparty &&
    !["own_account", "pair", "broker"].includes(t.flow_source ?? "") &&
    !["own_money", "sold_investment"].includes(t.credit_answer ?? "") &&
    !(
      t.flow_type === "transfer" &&
      db.transfer_pairs.some(
        (p) =>
          p.status === "confirmed" &&
          isRow(t, { account_uid: p.in_account_uid, entry_reference: p.in_ref }),
      )
    )
  );
}

/** The payment, or the words the database refuses it with. */
function findCredit(db: DemoDb, args: Record<string, unknown>): Tx | string {
  const credit = db.transactions.find(
    (t) =>
      isRow(t, { account_uid: args["p_account"], entry_reference: args["p_ref"] }) &&
      t.credit_debit_indicator === "CRDT" &&
      !t.deleted_at,
  );
  if (!credit) return "Payment not found";
  if (credit.payback_contact != null) return "Payment already checked";
  return canBePayback(db, credit) ? credit : "Payment not found";
}

const contactOf = (args: Record<string, unknown>) => String(args["p_contact"] ?? "").trim();
const noContact = (contact: string) => ["", "not assigned"].includes(contact.toLowerCase());

/** Mirror of value_in_payback, on the day the payback arrived: null without a rate. */
export function valueIn(db: DemoDb, open: number, currency: string, credit: Tx): number | null {
  if (currency === credit.currency) return open;
  const from = rateToEur(db, currency, credit.booking_date);
  const to = rateToEur(db, credit.currency, credit.booking_date);
  return from === null || to === null ? null : round2((open * from) / to);
}

const isBill = (db: DemoDb, key: Key) =>
  db.transactions.find(
    (t) => isRow(t, key) && t.credit_debit_indicator === "DBIT" && !t.deleted_at,
  );

/** Mirror of preview_payback: the suggested bills and amounts. Nothing is saved. */
export function previewPayback(db: DemoDb, args: Record<string, unknown>) {
  const contact = contactOf(args);
  if (noContact(contact)) return refuse("Contact required");
  const credit = findCredit(db, args);
  if (typeof credit === "string") return refuse(credit);
  const open = personShares(db)
    .filter((s) => s.person_key === personKey(contact) && s.open > 0 && isBill(db, s))
    .flatMap((s) => {
      const value = valueIn(db, s.open, s.currency, credit);
      return value === null ? [] : [{ ...s, value }];
    })
    .sort(
      (a, b) =>
        a.booking_date.localeCompare(b.booking_date) ||
        a.entry_reference.localeCompare(b.entry_reference) ||
        a.account_uid.localeCompare(b.account_uid),
    );
  const exact = open.find((s) => cents(s.value) === cents(credit.amount));
  let left = cents(credit.amount);
  const paid = open.map((s) => {
    const amount = exact && s !== exact ? 0 : Math.min(cents(s.value), left);
    left -= amount;
    return { ...s, amount };
  });
  const used = paid.filter((s) => s.amount > 0);
  const total = used.reduce((sum, s) => sum + cents(s.value), 0);
  return {
    data: {
      shares: paid.map((s) => {
        const gap = cents(s.value) - s.amount - (s === used.at(-1) ? left : 0);
        return {
          account_uid: s.account_uid,
          entry_reference: s.entry_reference,
          person: s.person,
          booking_date: s.booking_date,
          currency: s.currency,
          open: s.open,
          open_value: s.value,
          amount: s.amount / 100,
          ask_paid_in_full:
            s.currency !== credit.currency &&
            s.amount > 0 &&
            gap !== 0 &&
            Math.abs(gap) * 100 <= 3 * total,
        };
      }),
      not_placed: left / 100,
      currency: credit.currency,
    },
    error: null,
  };
}

type SentShare = Key & { amount?: number | null; paid_in_full?: boolean | null };

/** Mirror of apply_payback, without the payer link: that one the store keeps. */
export function applyPayback(db: DemoDb, args: Record<string, unknown>) {
  const contact = contactOf(args);
  if (noContact(contact)) return refuse("Contact required");
  if ([...contact].length > 100) return refuse("Contact name too long");
  const sent = args["p_shares"];
  if (!Array.isArray(sent)) return refuse("Shares required");
  const credit = findCredit(db, args);
  if (typeof credit === "string") return refuse(credit);

  const shares = sent as Array<SentShare>;
  const key = personKey(contact);
  let left = cents(credit.amount);
  let extra = Math.max(left - shares.reduce((sum, s) => sum + cents(s.amount ?? 0), 0), 0);
  let gap = 0;
  let total = 0;
  const writes: Array<{ bill: Tx; open: number; paid: number; money: number; full: boolean }> = [];
  // Everything is checked before the first write, as one refused share takes all of it back.
  for (const s of shares) {
    const amount = cents(s.amount ?? 0);
    if (amount <= 0) return refuse("Choose an amount");
    const bill = isBill(db, s);
    if (!bill) return refuse("Payment not found");
    const share = personShares(db).find((p) => p.person_key === key && isRow(bill, p));
    if (!share) return refuse("This person does not owe anything on this payment");
    if (share.open <= 0) return refuse("This share is already paid");
    const value = valueIn(db, share.open, share.currency, credit);
    if (value === null) return refuse("There is no exchange rate for the day this payback arrived");
    if (amount > cents(value)) return refuse("That is more than is still open");
    if (amount > left) return refuse("The shares add up to more than this payment");
    let money = amount;
    total += cents(value);
    if (s.paid_in_full) {
      money += extra;
      extra = 0;
      if (share.currency === credit.currency)
        return refuse("Only a payment in another currency can be counted as paid in full");
      gap += Math.abs(money - cents(value));
    }
    const paid =
      money >= cents(value)
        ? share.open
        : Math.min(share.open, round2((money / 100) * (share.open / value)));
    writes.push({ bill, open: share.open, paid, money: money / 100, full: !!s.paid_in_full });
    left -= money;
  }
  if (gap * 100 > 3 * total) return refuse("The difference is too big to count as paid in full");

  const rate = rateToEur(db, credit.currency, credit.booking_date);
  for (const { bill, open, paid, money, full } of writes) {
    if (sharesOf(db, bill).length === 0) saveEqualParts(db, bill);
    const use = {
      bill_account: bill.account_uid,
      bill_ref: bill.entry_reference,
      person_key: key,
      payback_account: credit.account_uid,
      payback_ref: credit.entry_reference,
    };
    if (full && paid < open)
      addUse(db, { ...use, kind: "gap_ignored", amount: round2(open - paid) });
    addUse(db, {
      ...use,
      kind: "share",
      amount: paid,
      payback_amount: money,
      payback_currency: credit.currency,
      amount_eur: rate === null ? null : round2(money * rate),
    });
    matchSettled(db, bill);
  }
  markPayback(credit, contact);
  return { data: { not_placed: left / 100, linked: false }, error: null };
}

/** A payback counts as a transfer. A type set by hand and a transfer are kept for undo. */
export function markPayback(credit: Tx, contact: string) {
  const keep = credit.flow_source === "user" || credit.flow_type === "transfer";
  Object.assign(credit, {
    payback_contact: contact,
    payback_prior_flow: keep ? credit.flow_type : null,
    payback_prior_source: keep ? credit.flow_source : null,
    flow_type: "transfer",
    flow_source: "user",
  });
}
