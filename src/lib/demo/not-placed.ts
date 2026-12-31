import { rateToEur, round2, type DemoDb, type Tx } from "./helpers";
import { cents, isRow, valueIn } from "./payback";
import {
  addUse,
  growShare,
  matchSettled,
  personKey,
  personShares,
  refuse,
  saveEqualParts,
  sharesOf,
} from "./shares";

// "Money to place": the database's unplaced_paybacks, place_payback and dismiss_payback, on the
// demo's tables. All money here is in cents until it is saved.

const sum = <T>(rows: Array<T>, of: (row: T) => number) => rows.reduce((n, r) => n + of(r), 0);
const contactOf = (credit: Tx) => (credit.payback_contact ?? "").trim();
const keyOf = (credit: Tx) => personKey(credit.payback_contact ?? "");

/** Mirror of payback_left: the money of a payback that is on nothing yet. */
function leftOf(db: DemoDb, credit: Tx): number {
  const uses = db.payback_uses.filter(
    (u) =>
      u.payback_ref !== null &&
      isRow(credit, { account_uid: u.payback_account, entry_reference: u.payback_ref }),
  );
  const closed = db.transactions.filter(
    (t) =>
      t.settled_by_ref != null &&
      isRow(credit, { account_uid: t.settled_by_account, entry_reference: t.settled_by_ref }),
  );
  if (uses.length === 0 && closed.length > 0) return 0;
  const settledEur = sum(
    closed,
    (t) =>
      (t.credit_debit_indicator === "DBIT" ? 1 : -1) *
      (t.amount - (t.personal_amount ?? t.amount)) *
      (rateToEur(db, t.currency, t.booking_date) ?? 0),
  );
  const rate = rateToEur(db, credit.currency, credit.booking_date);
  const settled = rate === null ? 0 : cents(settledEur / rate);
  return Math.max(
    cents(credit.amount) - sum(uses, (u) => cents(u.payback_amount ?? 0)) - settled,
    0,
  );
}

/**
 * Mirror of payback_splitwise_open. Balances never change in the demo, so everything sent there
 * still counts.
 */
function splitwiseOpen(db: DemoDb, credit: Tx) {
  const key = keyOf(credit);
  const groups = new Map<string, { group_name: string; currency: string; open: number }>();
  for (const b of db.splitwise_balances) {
    if (b.is_me || b.basis === "group" || personKey(b.person) !== key) continue;
    const id = JSON.stringify([b.group_name, b.currency]);
    const group = groups.get(id) ?? { group_name: b.group_name, currency: b.currency, open: 0 };
    group.open -= cents(b.balance);
    groups.set(id, group);
  }
  return [...groups.values()]
    .map((g) => {
      const sent = db.payback_uses.filter(
        (u) =>
          u.kind === "splitwise" &&
          u.person_key === key &&
          u.splitwise_group === g.group_name &&
          u.splitwise_currency === g.currency,
      );
      const open = g.open - sum(sent, (u) => cents(u.amount ?? 0));
      return { ...g, open, value: cents(valueIn(db, open / 100, g.currency, credit) ?? 0) };
    })
    .filter((g) => g.open > 0 && g.value > 0)
    .sort(
      (a, b) => a.group_name.localeCompare(b.group_name) || a.currency.localeCompare(b.currency),
    );
}

/** What this person still owes on bills, in the payback's currency. */
function onBills(db: DemoDb, credit: Tx): number {
  const moneyOut = (key: { account_uid: string; entry_reference: string }) =>
    db.transactions.some((t) => isRow(t, key) && t.credit_debit_indicator === "DBIT");
  return sum(
    personShares(db).filter((s) => s.person_key === keyOf(credit) && s.open > 0 && moneyOut(s)),
    (s) => cents(valueIn(db, s.open, s.currency, credit) ?? 0),
  );
}

const isPayback = (t: Tx) =>
  t.credit_debit_indicator === "CRDT" && !t.deleted_at && !!t.payback_contact;

/** Mirror of unplaced_paybacks. */
export function unplacedPaybacks(db: DemoDb) {
  const data = db.transactions
    .filter(isPayback)
    .map((credit) => ({ credit, left: leftOf(db, credit) }))
    .filter(({ left }) => left > 0)
    .map(({ credit, left }) => {
      const bills = onBills(db, credit);
      const owed = sum(splitwiseOpen(db, credit), (g) => g.value);
      return {
        account_uid: credit.account_uid,
        entry_reference: credit.entry_reference,
        booking_date: credit.booking_date!,
        contact: contactOf(credit),
        currency: credit.currency!,
        amount: credit.amount,
        not_placed: left / 100,
        on_bills: bills / 100,
        to_splitwise: Math.max(Math.min(left - bills, owed), 0) / 100,
      };
    })
    .sort(
      (a, b) =>
        a.booking_date.localeCompare(b.booking_date) ||
        a.entry_reference.localeCompare(b.entry_reference) ||
        a.account_uid.localeCompare(b.account_uid),
    );
  return { data, error: null };
}

/** Mirror of paid_with: what `sent` pays of a debt in another currency. All of it pays all of it. */
function paidWith(
  db: DemoDb,
  { sent, value, open, currency }: { sent: number; value: number; open: number; currency: string },
  credit: Tx,
): number {
  if (sent >= value) return open;
  if (currency === credit.currency) return Math.min(sent, open);
  const from = rateToEur(db, credit.currency, credit.booking_date)!;
  const to = rateToEur(db, currency, credit.booking_date)!;
  return Math.min(Math.round((sent * from) / to), open);
}

const findPayback = (db: DemoDb, args: Record<string, unknown>) =>
  db.transactions.find(
    (t) =>
      isRow(t, { account_uid: args["p_account"], entry_reference: args["p_ref"] }) && isPayback(t),
  );

const moneyOf = (db: DemoDb, credit: Tx, money: number) => {
  const rate = rateToEur(db, credit.currency, credit.booking_date);
  return {
    payback_account: credit.account_uid,
    payback_ref: credit.entry_reference,
    payback_amount: money / 100,
    payback_currency: credit.currency,
    amount_eur: rate === null ? null : round2((money / 100) * rate),
  };
};

/** Mirror of place_payback. */
export function placePayback(db: DemoDb, args: Record<string, unknown>) {
  const credit = findPayback(db, args);
  if (!credit) return refuse("Payment not found");
  if (keyOf(credit) === "not assigned") return refuse("Contact required");
  if (contactOf(credit).includes(",")) return refuse("A name cannot contain a comma");
  const left = leftOf(db, credit);
  if (left <= 0) return refuse("Nothing is left of this payback");
  const typed = args["p_amount"] as number | null | undefined;
  if (typed != null && (typed <= 0 || typed !== round2(typed))) return refuse("Choose an amount");
  const asked = typed == null ? null : cents(typed);
  if (asked !== null && asked > left) return refuse("That is more than is left of this payback");
  if (args["p_splitwise"] !== true) return placeOnBill(db, credit, left, asked, args);
  if (args["p_bill_account"] != null || args["p_bill_ref"] != null)
    return refuse("Choose a payment or Splitwise, not both");
  return sendToSplitwise(db, credit, left, asked);
}

function sendToSplitwise(db: DemoDb, credit: Tx, left: number, asked: number | null) {
  const groups = splitwiseOpen(db, credit);
  const owed = sum(groups, (g) => g.value);
  const free = left - onBills(db, credit);
  if (owed <= 0) return refuse("This person owes nothing more in Splitwise");
  if (free <= 0)
    return refuse("This person still owes on a bill in Alopex. Put the money there first.");
  const most = Math.min(free, owed);
  if (asked !== null && asked > most) return refuse("That is more than can go to Splitwise");
  const amount = asked ?? most;
  let todo = amount;
  const sent = groups.flatMap((g) => {
    const money = Math.min(todo, g.value);
    if (money <= 0) return [];
    todo -= money;
    return [{ ...g, money, paid: paidWith(db, { ...g, sent: money }, credit) }];
  });
  if (sent.some((g) => g.paid <= 0)) return refuse("Choose an amount");
  for (const g of sent)
    addUse(db, {
      ...moneyOf(db, credit, g.money),
      kind: "splitwise",
      bill_account: null,
      bill_ref: null,
      person_key: keyOf(credit),
      amount: g.paid / 100,
      splitwise_group: g.group_name,
      splitwise_currency: g.currency,
    });
  return {
    data: {
      placed: amount / 100,
      not_placed: (left - amount) / 100,
      splitwise: sent.map((g) => ({
        group_name: g.group_name,
        currency: g.currency,
        amount: g.paid / 100,
      })),
    },
    error: null,
  };
}

function placeOnBill(
  db: DemoDb,
  credit: Tx,
  left: number,
  asked: number | null,
  args: Record<string, unknown>,
) {
  const key = { account_uid: args["p_bill_account"], entry_reference: args["p_bill_ref"] };
  const bill = db.transactions.find((t) => isRow(t, key) && !t.deleted_at);
  if (!bill) return refuse("Payment not found");
  if (
    bill.credit_debit_indicator !== "DBIT" ||
    bill.pending ||
    bill.import_batch_id != null ||
    (bill.flow_type ?? "spend") !== "spend"
  )
    return refuse("This payment cannot take money from a payback");
  const isSplit = bill.personal_amount != null && bill.personal_amount < bill.amount;
  if (isSplit && sharesOf(db, bill).length === 0) {
    if (bill.owed_settled) return refuse("Reopen this split first");
    if (!(bill.owed_by ?? "").replace(/[ ,]/g, "")) return refuse("Name who owes this split first");
  }
  // What the person still owes here is paid first. The rest lowers your own part, never below zero.
  const person = keyOf(credit);
  const share = personShares(db).find((s) => s.person_key === person && isRow(bill, s));
  const open = cents(share?.open ?? 0);
  const mine = cents(bill.personal_amount ?? bill.amount);
  if (open + mine <= 0) return refuse("Nothing of your own part is left on this payment");
  const currency = bill.currency!;
  const openValue = valueIn(db, open / 100, currency, credit);
  const mineValue = valueIn(db, mine / 100, currency, credit);
  if (openValue === null || mineValue === null)
    return refuse("There is no exchange rate for the day this payback arrived");
  const fits = cents(openValue) + cents(mineValue);
  if (asked !== null && asked > fits) return refuse("That is more than fits on this payment");
  const amount = Math.min(asked ?? left, fits);
  const onShare = Math.min(amount, cents(openValue));
  const extra = amount - onShare;
  const paid = (sent: number, value: number, all: number) =>
    paidWith(db, { sent, value: cents(value), open: all, currency }, credit);
  const sharePaid = paid(onShare, openValue, open);
  const extraPaid = paid(extra, mineValue, mine);
  if (amount <= 0 || (onShare > 0 && sharePaid <= 0) || (extra > 0 && extraPaid <= 0))
    return refuse("Choose an amount");

  if (isSplit && sharesOf(db, bill).length === 0) saveEqualParts(db, bill);
  const on = {
    bill_account: bill.account_uid,
    bill_ref: bill.entry_reference,
    person_key: person,
  };
  if (onShare > 0)
    addUse(db, { ...on, ...moneyOf(db, credit, onShare), kind: "share", amount: sharePaid / 100 });
  if (extra > 0) {
    growShare(db, bill, contactOf(credit), extraPaid / 100);
    addUse(db, { ...on, ...moneyOf(db, credit, extra), kind: "extra", amount: extraPaid / 100 });
    bill.personal_amount = (mine - extraPaid) / 100;
    bill.owed_by = sharesOf(db, bill)
      .sort((a, b) => a.position - b.position)
      .map((s) => s.person)
      .join(", ");
  }
  matchSettled(db, bill);
  return { data: { placed: amount / 100, not_placed: (left - amount) / 100 }, error: null };
}

/** Mirror of dismiss_payback. */
export function dismissPayback(db: DemoDb, args: Record<string, unknown>) {
  const credit = findPayback(db, args);
  if (!credit) return refuse("Payment not found");
  const left = leftOf(db, credit);
  if (left <= 0) return refuse("Nothing is left of this payback");
  addUse(db, {
    ...moneyOf(db, credit, left),
    kind: "dismissed",
    bill_account: null,
    bill_ref: null,
    person_key: null,
    amount: null,
  });
  return { data: { dismissed: left / 100 }, error: null };
}
