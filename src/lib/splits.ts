import { numberFormat } from "@/lib/locale";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { isMissingTable, type PgError } from "@/lib/pg-errors";
import { readPages } from "@/lib/read-pages";
import { formatMoney, txId, type TxKey } from "@/lib/transactions";

export const money = (value: number, currency: string) => {
  try {
    return numberFormat({ style: "currency", currency }).format(value);
  } catch {
    return formatMoney(value, currency);
  }
};

// owed_by is free text; several people are stored comma-separated ("Anna, Luca M").
export const parseNames = (owedBy: string | null | undefined): Array<string> =>
  (owedBy ?? "")
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean);

export const joinNames = (names: Array<string>): string | null =>
  names.length ? names.join(", ") : null;

/** Your share when the bill is split evenly between `ways` people, to the cent. */
export const evenShare = (full: number, ways: number): number =>
  Math.round((full / ways) * 100) / 100;

const cents = (value: number): number => Math.round(value * 100);

export interface Share {
  person: string;
  amount: number;
}

/** How a payment is divided: your part, and what each named person owes. */
export interface SplitParts {
  /** Something on it was already paid, so it has saved amounts that must stay. */
  partPaid?: boolean;
  mine: number;
  shares: Array<Share>;
}

/** `total` in equal parts to the cent. The first names take the cents left over, as the database does. */
export function shareOut(total: number, names: Array<string>): Array<Share> {
  const all = cents(total);
  const each = Math.floor(all / names.length);
  const over = all - each * names.length;
  return names.map((person, i) => ({ person, amount: (each + (i < over ? 1 : 0)) / 100 }));
}

/** You and everyone named pay the same. */
export function equalSplit(full: number, names: Array<string>): SplitParts {
  const mine = evenShare(full, names.length + 1);
  return { mine, shares: shareOut(full - mine, names) };
}

/** One person however their name is typed: the database matches people the same way. */
export const personKey = (name: string): string => name.trim().toLowerCase();

/** A split being typed: null where the amount can't be read yet. */
export interface SplitEntry {
  mine: number | null;
  shares: Array<{ person: string; amount: number | null }>;
}

/** What to correct before this split can be saved, in words, or null when it is right. */
export function splitProblem(
  full: number,
  { mine, shares }: SplitEntry,
  /** What each person already paid, by personKey. */
  paid: ReadonlyMap<string, number>,
  currency: string,
): string | null {
  const named = new Set(shares.map((s) => personKey(s.person)));
  if ([...paid].some(([key, amount]) => amount > 0 && !named.has(key)))
    return "Someone who already paid is missing from this split.";
  if (shares.length === 0) return "Add who owes the rest.";
  if (mine === null) return "Enter an amount for you, 0 if none of it is yours.";
  let total = cents(mine);
  for (const { person, amount } of shares) {
    if (amount === null) return `Enter an amount for ${person}.`;
    if (amount <= 0) return `${person} needs an amount above zero.`;
    const already = paid.get(personKey(person)) ?? 0;
    if (cents(amount) < cents(already))
      return `${person} already paid ${money(already, currency)}. Their share can't be less than that.`;
    total += cents(amount);
  }
  const off = total - cents(full);
  if (off === 0) return null;
  const gap = money(Math.abs(off) / 100, currency);
  return `${gap} ${off > 0 ? "too much" : "left to share"}: the amounts must add up to ${money(full, currency)}.`;
}

const sameParts = (a: SplitEntry, b: SplitEntry): boolean =>
  a.mine === b.mine && a.shares.every((s, i) => s.amount === b.shares[i]?.amount);

/**
 * Adds a person, or takes them off. Equal parts stay equal parts; when only your part differs, it
 * stays and the rest is shared equally; amounts typed by hand stay, and a new person gets what is left.
 */
export function togglePerson(full: number, entry: SplitEntry, name: string): SplitEntry {
  const key = personKey(name);
  const rest = entry.shares.filter((s) => personKey(s.person) !== key);
  const adding = rest.length === entry.shares.length;
  const now = entry.shares.map((s) => s.person);
  const next = adding ? [...now, name.trim()] : rest.map((s) => s.person);
  if (sameParts(entry, equalSplit(full, now))) return equalSplit(full, next);
  const { mine } = entry;
  if (
    mine !== null &&
    mine <= full &&
    sameParts(entry, { mine, shares: shareOut(full - mine, now) })
  )
    return { mine, shares: shareOut(full - mine, next) };
  if (!adding) return { mine, shares: rest };
  const given = entry.shares.reduce((sum, s) => sum + cents(s.amount ?? 0), cents(mine ?? 0));
  const left = Math.max(0, cents(full) - given) / 100;
  return { mine, shares: [...entry.shares, { person: name.trim(), amount: left }] };
}

/** Everyone named on a past split, most used first: the saved contacts the split editor offers. */
export function contactsFrom(rows: Array<{ owed_by: string | null }>): Array<string> {
  const counts = new Map<string, { name: string; n: number }>();
  for (const r of rows)
    for (const name of parseNames(r.owed_by)) {
      const key = personKey(name);
      const hit = counts.get(key);
      if (hit) hit.n++;
      else counts.set(key, { name, n: 1 });
    }
  return [...counts.values()]
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
    .map((c) => c.name);
}

export async function fetchSplitContacts(): Promise<Array<string>> {
  // neq "" also drops NULLs (NULL <> '' is not true), so only named splits come back.
  const { data, error } = await supabase.from("transactions").select("owed_by").neq("owed_by", "");
  if (error) throw error;
  return contactsFrom(data ?? []);
}

/** What one person owes you on one split payment, and what of it is paid. */
export interface SplitRow extends TxKey {
  booking_date: string | null;
  creditor_name: string | null;
  person: string;
  person_key: string;
  /** The payment's currency: owed, paid, open and by_hand are in it. */
  currency: string;
  owed: number;
  paid: number;
  open: number;
  /** Signed: a split refund (money in) gives back their share, so it counts against what they owe. */
  owed_eur: number;
  open_eur: number;
  /** How many people owe a part of this payment. */
  people: number;
  /** What of `paid` was settled by hand, and in how many payments. Reopening the bill removes it. */
  by_hand: number;
  hand_payments: number;
  /** False when nothing is paid, or when only a payback paid: undoing that payback opens it. */
  reopen: boolean;
}

type ShareRow = Pick<
  SplitRow,
  "account_uid" | "entry_reference" | "booking_date" | "person" | "person_key" | "currency"
> &
  Record<"owed" | "paid" | "open", number> &
  Record<"owed_eur" | "open_eur", number | null>;
type UseRow = Pick<
  Tables<"payback_uses">,
  "bill_account" | "bill_ref" | "person_key" | "kind" | "amount"
>;

// Every read is paged in a total order, so past the server's row cap nothing is dropped.
async function readSplits() {
  return Promise.all([
    readPages<ShareRow>((from, to) =>
      supabase
        .from("person_shares")
        .select(
          "account_uid, entry_reference, booking_date, person, person_key, currency, owed, paid, open, owed_eur, open_eur",
        )
        .order("booking_date", { ascending: false })
        .order("account_uid", { ascending: true })
        .order("entry_reference", { ascending: true })
        .order("person_key", { ascending: true })
        .range(from, to),
    ),
    readPages<TxKey & { creditor_name: string | null }>((from, to) =>
      supabase
        .from("v_transactions_eur")
        .select("account_uid, entry_reference, creditor_name")
        .gte("personal_amount", 0)
        .order("account_uid", { ascending: true })
        .order("entry_reference", { ascending: true })
        .range(from, to),
    ),
    readPages<UseRow>((from, to) =>
      supabase
        .from("payback_uses")
        .select("bill_account, bill_ref, person_key, kind, amount")
        .not("bill_ref", "is", null)
        .order("id", { ascending: true })
        .range(from, to),
    ),
    // Bills without saved amounts that a payback settled: written on the bill itself.
    readPages<TxKey>((from, to) =>
      supabase
        .from("transactions")
        .select("account_uid, entry_reference")
        .not("settled_by_ref", "is", null)
        .order("account_uid", { ascending: true })
        .order("entry_reference", { ascending: true })
        .range(from, to),
    ),
  ]);
}

/** Every split payment, one row per person who owes (or owed) a part of it, newest first. */
export async function fetchSplits(): Promise<Array<SplitRow>> {
  const [shares, bills, uses, byPayback] = await readSplits().catch((error: PgError) => {
    if (isMissingTable(error))
      throw new Error(
        "Split bills need a database update first: run supabase db push in the backend.",
      );
    throw error;
  });
  const names = new Map(bills.map((b) => [txId(b), b.creditor_name]));
  const paidBack = new Set(byPayback.map(txId));
  const people = new Map<string, number>();
  for (const s of shares) people.set(txId(s), (people.get(txId(s)) ?? 0) + 1);
  const usesByBill = new Map<string, Array<UseRow>>();
  for (const u of uses) {
    const bill = txId({ account_uid: u.bill_account, entry_reference: u.bill_ref! });
    usesByBill.set(bill, [...(usesByBill.get(bill) ?? []), u]);
  }
  return shares.flatMap((s) => {
    // Without a euro rate the amount can't be counted.
    if (!s.owed_eur) return [];
    const onBill = usesByBill.get(txId(s)) ?? [];
    const hand = onBill.filter((u) => u.kind === "by_hand" && u.person_key === s.person_key);
    return [
      {
        ...s,
        owed_eur: s.owed_eur,
        open_eur: s.open_eur ?? 0,
        creditor_name: names.get(txId(s)) ?? null,
        people: people.get(txId(s)) ?? 1,
        by_hand: hand.reduce((sum, u) => sum + cents(u.amount ?? 0), 0) / 100,
        hand_payments: hand.length,
        // Paid with nothing written down: a bill settled as a whole, before amounts per person.
        reopen: s.paid > 0 && (hand.length > 0 || (onBill.length === 0 && !paidBack.has(txId(s)))),
      },
    ];
  });
}

/**
 * What others already paid of each split payment, by txId, in the payment's currency: 0 when nobody
 * paid yet. A payment that is missing has no amounts per person, like one linked to Splitwise.
 */
export async function fetchPaidShares(): Promise<Map<string, number>> {
  const rows = await readPages<TxKey & { paid: number }>((from, to) =>
    supabase
      .from("person_shares")
      .select("account_uid, entry_reference, paid")
      .order("account_uid", { ascending: true })
      .order("entry_reference", { ascending: true })
      .order("person_key", { ascending: true })
      .range(from, to),
  ).catch((error: PgError) => {
    // A database without amounts per person can't hold a part-paid split.
    if (isMissingTable(error)) return [];
    throw error;
  });
  const paid = new Map<string, number>();
  for (const r of rows) paid.set(txId(r), (cents(paid.get(txId(r)) ?? 0) + cents(r.paid)) / 100);
  return paid;
}

/** One payment's split as saved, with what limits changing it. */
export interface BillSplit extends SplitParts {
  /** What each person already paid, by personKey. */
  paid: Map<string, number>;
  /** Some of that came from a payback, not from settling by hand. */
  byPayback: boolean;
  /** Settled as a whole, before amounts per person: it has to be reopened first. */
  settled: boolean;
  /** Imported from Splitwise: changed there, not here. */
  fromSplitwise: boolean;
}

/** An old split has names only: everyone owes the same part, and a name written twice owes both. */
function oldShares(total: number, owedBy: string | null): Array<Share> {
  const shares = new Map<string, Share>();
  for (const { person, amount } of shareOut(total, parseNames(owedBy))) {
    const same = shares.get(personKey(person));
    shares.set(personKey(person), {
      person: same?.person ?? person,
      amount: (cents(same?.amount ?? 0) + cents(amount)) / 100,
    });
  }
  return [...shares.values()];
}

export async function fetchBillSplit(tx: TxKey, full: number): Promise<BillSplit> {
  const account = tx.account_uid!;
  const ref = tx.entry_reference;
  const [bill, saved, uses] = await Promise.all([
    supabase
      .from("transactions")
      .select("personal_amount, owed_by, owed_settled, import_batch_id, settled_by_ref")
      .eq("account_uid", account)
      .eq("entry_reference", ref)
      .single(),
    supabase
      .from("payment_shares")
      .select("person, amount")
      .eq("account_uid", account)
      .eq("entry_reference", ref)
      .order("position", { ascending: true }),
    supabase
      .from("payback_uses")
      .select("person_key, amount, kind")
      .eq("bill_account", account)
      .eq("bill_ref", ref),
  ]);
  const error = bill.error ?? saved.error ?? uses.error;
  if (error) throw error;
  const { personal_amount, owed_by, owed_settled, import_batch_id, settled_by_ref } = bill.data!;
  const mine = Math.min(full, Math.abs(personal_amount ?? full));
  const paid = new Map<string, number>();
  for (const u of uses.data ?? [])
    if (u.person_key)
      paid.set(u.person_key, (cents(paid.get(u.person_key) ?? 0) + cents(u.amount ?? 0)) / 100);
  return {
    mine,
    shares: saved.data?.length ? saved.data : oldShares(full - mine, owed_by),
    paid,
    byPayback: settled_by_ref != null || (uses.data ?? []).some((u) => u.kind !== "by_hand"),
    settled: Boolean(owed_settled) && !saved.data?.length,
    fromSplitwise: import_batch_id != null,
  };
}

/** What the database calls a share nobody was named for. */
export const NO_NAME = "Not assigned";

/** Why the database can't keep this name, or null. */
export const nameProblem = (name: string): string | null => {
  if (name.includes(",")) return "One name at a time, without a comma.";
  if ([...name].length > 100) return "A name can have up to 100 characters.";
  if (personKey(name) === personKey(NO_NAME)) return "Type the person's name.";
  return null;
};

export interface SplitPerson {
  name: string;
  rows: Array<SplitRow>;
  open: number;
}

/** Each person's bills, with what they still owe in euros. */
export function peopleFrom(rows: Array<SplitRow>): Array<SplitPerson> {
  const people = new Map<string, SplitPerson>();
  for (const r of rows) {
    const p = people.get(r.person_key) ?? { name: r.person, rows: [], open: 0 };
    p.rows.push(r);
    p.open += r.open_eur;
    people.set(r.person_key, p);
  }
  // Under a cent left after converting is rounding, not money owed.
  for (const p of people.values()) if (Math.abs(p.open) < 0.005) p.open = 0;
  return [...people.values()].sort((a, b) => b.open - a.open);
}

/** This share after `amount` more of it was settled by hand. */
export function settledShare(row: SplitRow, amount = row.open): SplitRow {
  if (row.open <= 0) return row;
  const open = Math.max(0, cents(row.open) - cents(amount)) / 100;
  return {
    ...row,
    paid: row.owed - open,
    open,
    open_eur: (row.open_eur * open) / row.open,
    by_hand: row.by_hand + amount,
    hand_payments: row.hand_payments + 1,
    reopen: true,
  };
}

/** This share after its bill was reopened: what a payback paid stays paid. */
export function reopenedShare(row: SplitRow): SplitRow {
  if (!row.reopen) return row;
  // Paid with nothing written down (a bill settled as a whole): all of it opens again.
  const paid = row.by_hand > 0 ? Math.max(0, cents(row.paid) - cents(row.by_hand)) / 100 : 0;
  const open = row.owed - paid;
  return {
    ...row,
    paid,
    open,
    open_eur: (row.owed_eur * open) / row.owed,
    by_hand: 0,
    hand_payments: 0,
    reopen: false,
  };
}

/**
 * What was settled by hand on these bills, by anyone: reopening a bill removes all of it. In words
 * ("Anna €15.00, Ben €20.00") and as a number of payments.
 */
export function handPayments(
  rows: Array<SplitRow>,
  bills: Array<TxKey>,
): { count: number; list: string } {
  const ids = new Set(bills.map(txId));
  const paid = rows.filter((r) => ids.has(txId(r)) && r.reopen);
  return {
    // An old bill settled as a whole has no payments written down: one for each person on it.
    count: paid.reduce((n, r) => n + (r.hand_payments || 1), 0),
    list: paid.map((r) => `${r.person} ${money(r.by_hand || r.paid, r.currency)}`).join(", "),
  };
}

/** The page's one answer: what is owed to you minus what you owe, named by its direction. */
export function netOwed(
  owedToYou: number,
  youOwe: number,
): { label: "Net owed to you" | "Net you owe"; amount: number } {
  const net = owedToYou - youOwe;
  // Under a cent either way is settled, not a debt.
  return net <= -0.005
    ? { label: "Net you owe", amount: -net }
    : { label: "Net owed to you", amount: Math.max(net, 0) };
}
