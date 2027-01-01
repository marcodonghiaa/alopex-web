import { DEMO_USER_ID, rateToEur, round2, stamp, type DemoDb } from "./helpers";

// Who owes what on a split payment, as the database keeps it: payment_shares holds each person's
// amount, payback_uses what paid it, person_shares reads both.

export type PersonShare = {
  [K in keyof DemoDb["person_shares"][number]]: NonNullable<DemoDb["person_shares"][number][K]>;
};
type BillKey = { account_uid?: unknown; entry_reference?: unknown };

const NOT_ASSIGNED = "Not assigned";
const cents = (n: number) => Math.round(n * 100);
export const personKey = (name: string) => name.trim().toLowerCase();

const sameBill = (a: BillKey, b: BillKey) =>
  a.account_uid === b.account_uid && a.entry_reference === b.entry_reference;
export const sharesOf = (db: DemoDb, bill: BillKey) =>
  db.payment_shares.filter((s) => sameBill(s, bill));
export const usesOf = (db: DemoDb, bill: BillKey) =>
  db.payback_uses.filter((u) =>
    sameBill({ account_uid: u.bill_account, entry_reference: u.bill_ref }, bill),
  );
const paidCents = (uses: DemoDb["payback_uses"], key: string) =>
  uses.filter((u) => u.person_key === key).reduce((sum, u) => sum + cents(u.amount ?? 0), 0);

/** Equal parts for the names on a payment saved without amounts, the first names taking the cents left. */
function equalParts(owedBy: string | null, owed: number) {
  const names = (owedBy ?? "")
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean);
  const list = names.length > 0 ? names : [NOT_ASSIGNED];
  const each = Math.floor(cents(owed) / list.length);
  const over = cents(owed) - each * list.length;
  const parts = new Map<string, { person: string; position: number; owed: number }>();
  list.forEach((person, i) => {
    const key = personKey(person);
    const part = parts.get(key) ?? { person, position: names.length > 0 ? i + 1 : 0, owed: 0 };
    part.owed += each + (i < over ? 1 : 0);
    parts.set(key, part);
  });
  return [...parts].map(([key, part]) => ({ key, ...part }));
}

/** Mirror of the person_shares view. */
export function personShares(db: DemoDb): Array<PersonShare> {
  return db.transactions
    .filter(
      (t) =>
        !t.deleted_at &&
        t.personal_amount != null &&
        t.personal_amount >= 0 &&
        t.personal_amount < t.amount &&
        t.import_batch_id == null &&
        !["refunded", "transfer"].includes(t.flow_type ?? ""),
    )
    .flatMap((t) => {
      const saved = sharesOf(db, t);
      const uses = usesOf(db, t);
      const people =
        saved.length > 0
          ? saved.map((s) => ({
              key: s.person_key,
              person: s.person,
              position: s.position,
              owed: cents(s.amount),
              paid: paidCents(uses, s.person_key),
            }))
          : equalParts(t.owed_by, t.amount - t.personal_amount!).map((p) => ({
              ...p,
              paid: t.owed_settled ? p.owed : 0,
            }));
      // Money in counts the other way.
      const rate =
        (t.credit_debit_indicator === "DBIT" ? 1 : -1) *
        (rateToEur(db, t.currency, t.booking_date) ?? 1);
      return people.map((p) => ({
        user_id: DEMO_USER_ID,
        account_uid: t.account_uid,
        entry_reference: t.entry_reference,
        person_key: p.key,
        person: p.person,
        position: p.position,
        booking_date: t.booking_date!,
        currency: t.currency!,
        owed: p.owed / 100,
        paid: p.paid / 100,
        open: (p.owed - p.paid) / 100,
        owed_eur: round2((rate * p.owed) / 100),
        paid_eur: round2((rate * p.paid) / 100),
        open_eur: round2((rate * (p.owed - p.paid)) / 100),
      }));
    });
}

export const refuse = (message: string) => ({ data: null, error: { message, code: "P0001" } });
const done = { data: null, error: null };
const FROM_SPLITWISE = "This split comes from Splitwise. Change it there and import again.";

/** Mirror of all_shares_paid, for a payment with saved amounts. */
export const allPaid = (db: DemoDb, bill: BillKey): boolean => {
  const uses = usesOf(db, bill);
  return sharesOf(db, bill).every((s) => cents(s.amount) <= paidCents(uses, s.person_key));
};

let nextUse = 1;
export function addUse(
  db: DemoDb,
  use: Pick<
    DemoDb["payback_uses"][number],
    "kind" | "bill_account" | "bill_ref" | "person_key" | "amount"
  > &
    Partial<DemoDb["payback_uses"][number]>,
) {
  db.payback_uses.push({
    payback_account: null,
    payback_ref: null,
    payback_amount: null,
    payback_currency: null,
    amount_eur: null,
    splitwise_group: null,
    splitwise_currency: null,
    ...use,
    id: `demo-use-${nextUse++}`,
    user_id: DEMO_USER_ID,
    created_at: new Date().toISOString(),
  });
}

/** Closes the payment once everyone paid, and opens it again when somebody owes. */
export function matchSettled(db: DemoDb, bill: DemoDb["transactions"][number]) {
  const settled = sharesOf(db, bill).length > 0 && allPaid(db, bill);
  bill.settled_at = settled ? (bill.settled_at ?? new Date().toISOString()) : null;
  bill.owed_settled = settled;
}

const findBill = (db: DemoDb, args: Record<string, unknown>) =>
  db.transactions.find(
    (t) =>
      sameBill(t, { account_uid: args["p_account"], entry_reference: args["p_ref"] }) &&
      !t.deleted_at,
  );

function putShares(
  db: DemoDb,
  bill: BillKey & { account_uid: string; entry_reference: string },
  people: Array<{ person: string; amount: number; position: number }>,
) {
  db.payment_shares = [
    ...db.payment_shares.filter((s) => !sameBill(s, bill)),
    ...people.map((p) => ({
      ...p,
      user_id: DEMO_USER_ID,
      account_uid: bill.account_uid,
      entry_reference: bill.entry_reference,
      person_key: personKey(p.person),
    })),
  ];
}

/** Raises one person's share of a payment, adding them when they are not on it yet. */
export function growShare(
  db: DemoDb,
  bill: { account_uid: string; entry_reference: string },
  person: string,
  amount: number,
) {
  const shares = sharesOf(db, bill);
  const share = shares.find((s) => s.person_key === personKey(person));
  if (share) share.amount = round2(share.amount + amount);
  else
    putShares(db, bill, [
      ...shares,
      { person, amount, position: Math.max(0, ...shares.map((s) => s.position)) + 1 },
    ]);
}

/** A payment saved without amounts: keeps the equal parts it is read with, so one can be paid. */
export function saveEqualParts(
  db: DemoDb,
  bill: BillKey & { account_uid: string; entry_reference: string },
) {
  putShares(
    db,
    bill,
    personShares(db)
      .filter((s) => sameBill(s, bill) && s.owed > 0)
      .map((s) => ({ person: s.person, amount: s.owed, position: s.position })),
  );
}

/** Mirror of save_split. */
export function saveSplit(db: DemoDb, args: Record<string, unknown>) {
  const people = ((args["p_shares"] ?? []) as Array<{ person?: string; amount?: number }>).map(
    (s, i) => ({
      person: (s.person ?? "").trim(),
      amount: Number(s.amount ?? 0),
      position: i + 1,
    }),
  );
  if (people.length === 0 || people.some((p) => !p.person))
    return refuse("Every share needs a name");
  if (people.length > 100) return refuse("Too many people on one payment");
  if (people.some((p) => [...p.person].length > 100))
    return refuse("A name can have up to 100 characters");
  if (people.some((p) => p.person.includes(","))) return refuse("A name cannot contain a comma");
  const amounts = new Map(people.map((p) => [personKey(p.person), p.amount]));
  if (amounts.size < people.length) return refuse("Each person can be on a payment only once");
  if (people.some((p) => !(p.amount > 0))) return refuse("Every share must be more than zero");
  const bill = findBill(db, args);
  if (!bill) return refuse("Payment not found");
  if (bill.import_batch_id != null) return refuse(FROM_SPLITWISE);
  const mine = args["p_mine"] as number | null;
  const total = people.reduce((sum, p) => sum + cents(p.amount), cents(mine ?? 0));
  if (mine == null || mine < 0 || total !== cents(bill.amount))
    return refuse("Your part and the shares do not add up to the payment");
  if (bill.owed_settled && sharesOf(db, bill).length === 0)
    return refuse("Reopen this split first");
  const uses = usesOf(db, bill);
  if (uses.some((u) => paidCents(uses, u.person_key!) > cents(amounts.get(u.person_key!) ?? 0)))
    return refuse("A share cannot be less than what was already paid");
  putShares(db, bill, people);
  bill.personal_amount = mine;
  bill.owed_by = people.map((p) => p.person).join(", ");
  matchSettled(db, bill);
  return done;
}

/** Mirror of settle_share. */
export function settleShare(db: DemoDb, args: Record<string, unknown>) {
  const amount = args["p_amount"] as number | null | undefined;
  if (amount != null && amount <= 0) return refuse("The amount must be more than zero");
  const bill = findBill(db, args);
  if (!bill) return refuse("Payment not found");
  if (bill.import_batch_id != null) return refuse(FROM_SPLITWISE);
  if (!(bill.owed_by ?? "").replace(/[ ,]/g, "")) return refuse("Name who owes this split first");
  const isSaved = sharesOf(db, bill).length > 0;
  if (bill.owed_settled && !isSaved) return refuse("Reopen this split first");
  const people = personShares(db).filter((s) => sameBill(s, bill));
  const share = people.find((s) => s.person_key === personKey(String(args["p_person"])));
  if (!share) return refuse("This person does not owe anything on this payment");
  if (share.open <= 0) return refuse("This share is already paid");
  if (amount != null && cents(amount) > cents(share.open))
    return refuse("That is more than is still open");
  if (!isSaved) saveEqualParts(db, bill);
  addUse(db, {
    kind: "by_hand",
    bill_account: bill.account_uid,
    bill_ref: bill.entry_reference,
    person_key: share.person_key,
    amount: amount ?? share.open,
  });
  matchSettled(db, bill);
  return done;
}

/** The shares' side of settle_splits: closes what is open by hand, or takes back what was. */
export function settleBillShares(
  db: DemoDb,
  bill: DemoDb["transactions"][number],
  settled: boolean,
) {
  if (bill.import_batch_id != null) return;
  if (!settled) {
    const mine = new Set(usesOf(db, bill).filter((u) => u.kind === "by_hand"));
    db.payback_uses = db.payback_uses.filter((u) => !mine.has(u));
    return;
  }
  const uses = usesOf(db, bill);
  for (const s of sharesOf(db, bill)) {
    const open = cents(s.amount) - paidCents(uses, s.person_key);
    if (open > 0)
      addUse(db, {
        kind: "by_hand",
        bill_account: bill.account_uid,
        bill_ref: bill.entry_reference,
        person_key: s.person_key,
        amount: open / 100,
      });
  }
}

/** Extra money goes back to your own part. A payment that was never split is not split any more. */
function takeOffExtra(
  db: DemoDb,
  bill: DemoDb["transactions"][number],
  extra: DemoDb["payback_uses"],
) {
  if (extra.length === 0) return;
  // While a payment is linked to Splitwise, its own part can be Splitwise's: that one stays.
  const total = () => sharesOf(db, bill).reduce((sum, s) => sum + cents(s.amount), 0);
  const ownPart =
    bill.import_batch_id == null ||
    cents(bill.personal_amount ?? bill.amount) === cents(bill.amount) - total();
  for (const u of extra) {
    const share = sharesOf(db, bill).find((s) => s.person_key === u.person_key);
    if (share) share.amount = round2(share.amount - (u.amount ?? 0));
  }
  db.payment_shares = db.payment_shares.filter((s) => !sameBill(s, bill) || s.amount > 0);
  const owed = total();
  // The bank can have lowered the payment below what the others owe: then your part stays zero.
  if (owed > cents(bill.amount)) return;
  if (ownPart) bill.personal_amount = owed === 0 ? null : (cents(bill.amount) - owed) / 100;
  bill.owed_by =
    sharesOf(db, bill)
      .sort((a, b) => a.position - b.position)
      .map((s) => s.person)
      .join(", ") || null;
}

/** Mirror of release_payback: takes back everything one payback paid. Returns how many bills. */
export function releasePayback(db: DemoDb, credit: BillKey): number {
  const byThis = (account: string | null, ref: string | null) =>
    ref != null && sameBill({ account_uid: account, entry_reference: ref }, credit);
  const uses = db.payback_uses.filter((u) => byThis(u.payback_account, u.payback_ref));
  const bills = db.transactions.filter(
    (t) =>
      byThis(t.settled_by_account, t.settled_by_ref) ||
      uses.some((u) => sameBill({ account_uid: u.bill_account, entry_reference: u.bill_ref }, t)),
  );
  db.payback_uses = db.payback_uses.filter((u) => !uses.includes(u));
  for (const bill of bills) {
    takeOffExtra(
      db,
      bill,
      usesOf({ ...db, payback_uses: uses }, bill).filter((u) => u.kind === "extra"),
    );
    matchSettled(db, bill);
    bill.settled_by_account = null;
    bill.settled_by_ref = null;
  }
  return bills.length;
}

/**
 * Mirror of the triggers on a payment you edit yourself: what the database refuses, or null. A split
 * that no longer fits its saved amounts loses them, unless some of it was paid.
 */
export function guardEdit(
  db: DemoDb,
  bill: DemoDb["transactions"][number],
  patch: Partial<DemoDb["transactions"][number]>,
): string | null {
  const next = { ...bill, ...patch };
  const uses = usesOf(db, bill);
  if (!bill.deleted_at && next.deleted_at) {
    const paybacks = [
      ...uses
        .filter((u) => u.kind !== "by_hand")
        .map((u) => ({ account_uid: u.payback_account, entry_reference: u.payback_ref })),
      { account_uid: bill.settled_by_account, entry_reference: bill.settled_by_ref },
    ];
    const live = db.transactions.some((t) => !t.deleted_at && paybacks.some((p) => sameBill(t, p)));
    if (live) return "This payment has a payback on it. Undo the payback first.";
  }
  const shares = sharesOf(db, bill);
  if (shares.length === 0 || next.import_batch_id != null) return null;
  const total = shares.reduce((sum, s) => sum + cents(s.amount), 0);
  const names = new Set((next.owed_by ?? "").split(",").map(personKey).filter(Boolean));
  const fits =
    next.personal_amount != null &&
    cents(next.personal_amount) + total === cents(next.amount) &&
    names.size === shares.length &&
    shares.every((s) => names.has(s.person_key));
  const changed = (["amount", "personal_amount", "owed_by"] as const).some(
    (k) => next[k] !== bill[k],
  );
  if (changed && !fits) {
    if (uses.length > 0)
      return "Part of this split was already paid. Undo that first, then change it.";
    db.payment_shares = db.payment_shares.filter((s) => !shares.includes(s));
    return null;
  }
  return next.owed_settled !== bill.owed_settled && next.owed_settled !== allPaid(db, bill)
    ? "Settle this split share by share"
    : null;
}

/** The demo's shared lunch: three friends owe €20 each, and Anna gave €15 back in cash. */
export function demoLunch(
  transactions: DemoDb["transactions"],
): Pick<DemoDb, "payment_shares" | "payback_uses"> {
  const { account_uid, entry_reference, booking_date } = transactions.find((t) =>
    t.entry_reference.endsWith("-lunch"),
  )!;
  return {
    payment_shares: ["Anna", "Ben", "Carla"].map((person, i) => ({
      user_id: DEMO_USER_ID,
      account_uid,
      entry_reference,
      person,
      person_key: personKey(person),
      amount: 20,
      position: i + 1,
    })),
    payback_uses: [
      {
        id: "demo-use-anna-cash",
        user_id: DEMO_USER_ID,
        kind: "by_hand",
        bill_account: account_uid,
        bill_ref: entry_reference,
        person_key: "anna",
        amount: 15,
        payback_account: null,
        payback_ref: null,
        payback_amount: null,
        payback_currency: null,
        amount_eur: null,
        splitwise_group: null,
        splitwise_currency: null,
        created_at: stamp(booking_date!),
      },
    ],
  };
}
