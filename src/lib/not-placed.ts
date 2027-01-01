import { supabase } from "@/integrations/supabase/client";
import { cleanMerchantName } from "@/lib/merchant-name";
import { isMissingFunction } from "@/lib/pg-errors";
import { readPages } from "@/lib/read-pages";
import { personKey } from "@/lib/splits";
import { searchPattern, txId, type TxKey } from "@/lib/transactions";

// "Money to place": money of a payback that is on nothing yet. It came in, it is not income, and
// it lowered no debt. Nothing here places it by itself: the user says where it goes, or stops the
// question.

/**
 * Under "splits" on purpose: whatever makes Who owes you out of date (a changed split, a payback,
 * an import) makes this list out of date too, and refreshing "splits" refreshes both.
 */
export const UNPLACED_KEY = ["splits", "not-placed"];

const cents = (value: number): number => Math.round(value * 100);

/** One payback with money on nothing yet (see unplaced_paybacks). Amounts are in `currency`. */
export interface Unplaced extends TxKey {
  account_uid: string;
  booking_date: string;
  contact: string;
  currency: string;
  amount: number;
  not_placed: number;
  /** The most that can go to Splitwise now: bills in Alopex come first. */
  to_splitwise: number;
}

/** What the person of a payback still owes on one bill. */
export interface OpenBill extends TxKey {
  name: string;
  booking_date: string | null;
  /** In the bill's own currency. */
  open: number;
  currency: string;
  /** `open` in the payback's currency, on the day the payback came; null without an exchange rate. */
  value: number | null;
  /** The bank has not booked this bill yet, so it cannot take money. */
  pending: boolean;
}

export interface MoneyToPlace {
  payback: Unplaced;
  /** Oldest first. */
  bills: Array<OpenBill>;
}

type RateOf = (currency: string, day: string) => number | null;

/** Euro rates as the database uses them: the newest one on or before the day. */
async function fetchRates(wanted: Array<{ currency: string; day: string }>): Promise<RateOf> {
  const id = (currency: string, day: string) => `${currency}|${day}`;
  const pairs = new Map(
    wanted.filter((w) => w.currency !== "EUR").map((w) => [id(w.currency, w.day), w]),
  );
  const rates = new Map<string, number>();
  await Promise.all(
    [...pairs].map(async ([key, { currency, day }]) => {
      const { data, error } = await supabase
        .from("fx_rates")
        .select("rate_to_eur")
        .eq("currency", currency)
        .lte("date", day)
        .order("date", { ascending: false })
        .limit(1);
      if (error) throw error;
      if (data?.[0]) rates.set(key, data[0].rate_to_eur);
    }),
  );
  return (currency, day) => (currency === "EUR" ? 1 : (rates.get(id(currency, day)) ?? null));
}

/** What one unit of the payback's currency is in `currency` on the day the payback came. */
function rateTo(currency: string, payback: Unplaced, rate: RateOf): number | null {
  if (currency === payback.currency) return 1;
  const from = rate(payback.currency, payback.booking_date);
  const to = rate(currency, payback.booking_date);
  return from === null || to === null ? null : from / to;
}
/** An amount in the payback's currency on the day it came, or null without a rate. */
function valueIn(amount: number, currency: string, payback: Unplaced, rate: RateOf): number | null {
  const per = rateTo(currency, payback, rate);
  return per === null ? null : cents(amount / per) / 100;
}
const ratesNeeded = (payback: Unplaced, currencies: Array<string>) =>
  currencies
    .filter((c) => c !== payback.currency)
    .flatMap((c) => [c, payback.currency])
    .map((currency) => ({ currency, day: payback.booking_date }));

const nameOf = (name: string | null) => cleanMerchantName(name?.trim() || null) ?? "Payment";

/** Every payback with money to place, oldest first, with the bills its person still owes on. */
export async function fetchMoneyToPlace(): Promise<Array<MoneyToPlace>> {
  const { data, error } = await supabase.rpc("unplaced_paybacks");
  // The backend is older than this screen: the page works as before, without the cards.
  if (error && isMissingFunction(error)) return [];
  if (error) throw error;
  const paybacks: Array<Unplaced> = data ?? [];
  if (paybacks.length === 0) return [];
  const [shares, payments] = await Promise.all([
    readPages<
      TxKey & { person_key: string; booking_date: string | null; currency: string; open: number }
    >((from, to) =>
      supabase
        .from("person_shares")
        .select("account_uid, entry_reference, person_key, booking_date, currency, open")
        .gt("open", 0)
        .order("booking_date", { ascending: true })
        .order("entry_reference", { ascending: true })
        .order("account_uid", { ascending: true })
        .order("person_key", { ascending: true })
        .range(from, to),
    ),
    readPages<TxKey & { creditor_name: string | null; pending: boolean | null }>((from, to) =>
      supabase
        .from("v_transactions_eur")
        .select("account_uid, entry_reference, creditor_name, pending")
        .gte("personal_amount", 0)
        .eq("credit_debit_indicator", "DBIT")
        .order("account_uid", { ascending: true })
        .order("entry_reference", { ascending: true })
        .range(from, to),
    ),
  ]);
  const paymentOf = new Map(payments.map((p) => [txId(p), p]));
  const owedBy = (payback: Unplaced) =>
    shares.filter((s) => s.person_key === personKey(payback.contact) && paymentOf.has(txId(s)));
  const rate = await fetchRates(
    paybacks.flatMap((p) =>
      ratesNeeded(
        p,
        owedBy(p).map((s) => s.currency),
      ),
    ),
  );
  return paybacks.map((payback) => ({
    payback,
    bills: owedBy(payback).map((s) => {
      const payment = paymentOf.get(txId(s))!;
      return {
        account_uid: s.account_uid,
        entry_reference: s.entry_reference,
        name: nameOf(payment.creditor_name),
        booking_date: s.booking_date,
        open: s.open,
        currency: s.currency,
        value: valueIn(s.open, s.currency, payback, rate),
        pending: payment.pending === true,
      };
    }),
  }));
}

/** Where Alopex would put the money. Only a suggestion: the user taps it, or chooses. */
export type Suggestion =
  | { to: "bill"; bill: OpenBill; amount: number }
  | { to: "splitwise"; amount: number }
  /** Everything this person owes waits for the bank. */
  | { to: "waiting"; bill: OpenBill }
  /** Without an exchange rate the bill can't be compared, and the database refuses it. */
  | { to: "no-rate"; bill: OpenBill }
  | { to: "nothing" };

/**
 * A bill first: one of exactly this amount, else the oldest. Never more than the person owes there,
 * because the rest would lower the user's own part. Then Splitwise, as in the database.
 */
export function suggestPlace({ payback, bills }: MoneyToPlace): Suggestion {
  const ready = bills.flatMap((b) => (b.pending || b.value === null ? [] : [{ b, v: b.value }]));
  const best = ready.find(({ v }) => cents(v) === cents(payback.not_placed)) ?? ready[0];
  if (best) return { to: "bill", bill: best.b, amount: Math.min(best.v, payback.not_placed) };
  if (payback.to_splitwise > 0) return { to: "splitwise", amount: payback.to_splitwise };
  const booked = bills.find((b) => !b.pending);
  if (booked) return { to: "no-rate", bill: booked };
  return bills[0] ? { to: "waiting", bill: bills[0] } : { to: "nothing" };
}

/** A payment that can take the money, with what fits on it. */
export interface PlaceOption extends TxKey {
  name: string;
  booking_date: string | null;
  amount: number;
  currency: string;
  /** What the person still owes here, and the user's own part, in the payment's currency. */
  open: number;
  mine: number;
  /** The same two in the payback's currency; null without an exchange rate. */
  openValue: number | null;
  mineValue: number | null;
  /** What one unit of the payback's currency is in the payment's; null without an exchange rate. */
  rate: number | null;
}

/** How many payments the picker lists: the newest, or the newest that match the search. */
export const PLACE_LIMIT = 50;

/**
 * The user's payments that can take money of this payback: the ones its person still owes on first,
 * then the newest.
 */
export async function fetchPlaceOptions(
  { payback, bills }: MoneyToPlace,
  search: string,
): Promise<{ options: Array<PlaceOption>; more: boolean }> {
  // As place_payback allows: money out that the bank booked, never refunded, a transfer or linked
  // to Splitwise.
  const allowed = () =>
    supabase
      .from("transactions")
      .select(
        "account_uid, entry_reference, booking_date, creditor_name, custom_name, currency, amount, personal_amount",
      )
      .eq("credit_debit_indicator", "DBIT")
      .gt("amount", 0)
      .not("pending", "is", true)
      .is("deleted_at", null)
      .is("import_batch_id", null)
      .or("flow_type.is.null,flow_type.eq.spend");
  const newest = search.trim()
    ? allowed().or(
        ["custom_name", "creditor_name", "note"]
          .map((c) => `${c}.ilike.${searchPattern(search)}`)
          .join(","),
      )
    : allowed();
  const owed = bills.filter((b) => !b.pending).slice(0, PLACE_LIMIT);
  const results = await Promise.all([
    newest
      .order("booking_date", { ascending: false })
      .order("entry_reference", { ascending: false })
      .order("account_uid", { ascending: false })
      .limit(PLACE_LIMIT),
    // An old bill is not among the newest payments, and it is the likeliest choice.
    ...(search.trim() || owed.length === 0
      ? []
      : [
          allowed().in(
            "entry_reference",
            owed.map((b) => b.entry_reference),
          ),
        ]),
  ]);
  const found = new Map<string, NonNullable<(typeof results)[number]["data"]>[number]>();
  for (const { data, error } of results) {
    if (error) throw error;
    for (const r of data ?? []) found.set(txId(r), r);
  }
  const rows = [...found.values()];
  const rate = await fetchRates(
    ratesNeeded(
      payback,
      rows.map((r) => r.currency),
    ),
  );
  const openOn = new Map(bills.map((b) => [txId(b), b]));
  const options = rows.flatMap((r) => {
    const open = openOn.get(txId(r));
    const mine = r.personal_amount ?? r.amount;
    if ((open?.open ?? 0) + mine <= 0) return [];
    return [
      {
        account_uid: r.account_uid,
        entry_reference: r.entry_reference,
        name: nameOf(r.custom_name ?? r.creditor_name),
        booking_date: r.booking_date,
        amount: r.amount,
        currency: r.currency,
        open: open?.open ?? 0,
        mine,
        openValue: open ? open.value : 0,
        mineValue: valueIn(mine, r.currency, payback, rate),
        rate: rateTo(r.currency, payback, rate),
      },
    ];
  });
  options.sort(
    (x, y) =>
      Number(y.open > 0) - Number(x.open > 0) ||
      (y.booking_date ?? "").localeCompare(x.booking_date ?? ""),
  );
  // Counted before leaving out the full ones: there can be older payments behind them.
  return { options, more: (results[0].data ?? []).length === PLACE_LIMIT };
}

/** What putting `amount` (null: can't be read) on this payment does, as place_payback works it out. */
export function placePlan(left: number, option: PlaceOption, amount: number | null) {
  const { openValue, mineValue, open, mine, rate } = option;
  if (openValue === null || mineValue === null || rate === null)
    return { problem: "no-rate" as const };
  const most = Math.min(cents(left), cents(openValue) + cents(mineValue)) / 100;
  if (amount === null || amount <= 0) return { problem: "amount" as const, most };
  if (cents(amount) > cents(most)) return { problem: "too-much" as const, most };
  const onShare = Math.min(cents(amount), cents(openValue));
  const extra = cents(amount) - onShare;
  // The full value pays exactly all of it; a part is converted.
  const part = (sent: number, value: number, all: number) =>
    sent >= cents(value) ? all : Math.min(Math.round(sent * rate) / 100, all);
  const paid = onShare > 0 ? part(onShare, openValue, open) : 0;
  const lowered = extra > 0 ? part(extra, mineValue, mine) : 0;
  // Worth less than a cent there: the database refuses it.
  if ((onShare > 0 && paid <= 0) || (extra > 0 && lowered <= 0))
    return { problem: "too-little" as const, most };
  return {
    problem: null,
    most,
    /** What of the person's debt this pays, in the payment's currency. */
    paid,
    /** What the user's own part becomes, in the payment's currency; null when it stays. */
    mine: extra > 0 ? (cents(mine) - cents(lowered)) / 100 : null,
    left: (cents(left) - cents(amount)) / 100,
  };
}

/** What was sent to one Splitwise group, in the currency of that debt. */
export interface SentToSplitwise {
  group_name: string;
  currency: string;
  amount: number;
}
