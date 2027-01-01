import { supabase } from "@/integrations/supabase/client";
import type { PaybackBill, PaybackPreview, PaybackUse, PaymentIn } from "@/lib/payback";
import { payerKey, payerNameOf } from "@/lib/payer";
import { isMissingFunction, type PgError } from "@/lib/pg-errors";
import { readPages } from "@/lib/read-pages";
import { NO_NAME, personKey } from "@/lib/splits";
import { txId, type TxKey } from "@/lib/transactions";

/** The reads behind "This is a payback" and its Undo. */

/** Query keys (first part) that saving, undoing or changing a split makes out of date. */
export const PAYBACK_BILLS_KEY = "payback-bills";
export const PAYBACKS_KEY = "paybacks";

/** The backend is older than this screen: say what to do instead of the database's own words. */
export const needsPaybackUpdate = (error: PgError) =>
  isMissingFunction(error)
    ? new Error("Paybacks need a database update first: run supabase db push in the backend.")
    : error;

/** One incoming payment, with everything that decides whether it can be a payback. */
export async function fetchPaymentIn(key: TxKey): Promise<PaymentIn> {
  const account = key.account_uid!;
  const [payment, pair] = await Promise.all([
    supabase
      .from("transactions")
      .select(
        "account_uid, entry_reference, credit_debit_indicator, amount, currency, booking_date, creditor_name, debtor_name, remittance_info, bank_transaction_code, flow_type, flow_source, refund_of, personal_amount, import_batch_id, own_counterparty, credit_answer, pending, payback_contact, payback_prior_flow, dismissed_link_contact",
      )
      .eq("account_uid", account)
      .eq("entry_reference", key.entry_reference)
      .single(),
    supabase
      .from("transfer_pairs")
      .select("id")
      .eq("in_account_uid", account)
      .eq("in_ref", key.entry_reference)
      .eq("status", "confirmed"),
  ]);
  const error = payment.error ?? pair.error;
  if (error) throw error;
  return { ...payment.data!, confirmed_transfer: (pair.data ?? []).length > 0 };
}

/** Who paid you back with which payment, by txId: for the Transfers list. */
export async function fetchPaybacks(): Promise<Map<string, string>> {
  const rows = await readPages<TxKey & { payback_contact: string }>((from, to) =>
    supabase
      .from("transactions")
      .select("account_uid, entry_reference, payback_contact")
      // Also drops NULLs, and the payments you said are not a payback ("").
      .neq("payback_contact", "")
      .order("account_uid", { ascending: true })
      .order("entry_reference", { ascending: true })
      .range(from, to),
  );
  return new Map(rows.map((r) => [txId(r), r.payback_contact]));
}

/** What a payback is called on screen, whatever name the bank sent. */
export const paybackTitle = (contact: string): string => `Payback from ${contact}`;

/** The paybacks whose shown name has `query` in it: the database has no such name to search. */
export const paybacksNamed = (paybacks: Map<string, string>, query: string): Set<string> => {
  const q = query.trim().toLowerCase();
  return new Set(
    [...paybacks].flatMap(([id, who]) => (paybackTitle(who).toLowerCase().includes(q) ? [id] : [])),
  );
};

/** A split payment as the picker shows it. */
export interface PickerBill extends TxKey {
  booking_date: string | null;
  creditor_name: string | null;
  currency: string | null;
  amount: number | null;
  personal_amount: number | null;
  credit_debit_indicator: string | null;
  owed_by: string | null;
}

export interface PaybackBills {
  preview: PaybackPreview;
  /** Every split payment, by txId: the names and amounts of the bills in the preview. */
  bills: Map<string, PickerBill>;
  /** Bills whose amounts per person were saved. The others are read as equal parts. */
  saved: Set<string>;
  /** Open bills nobody was named on, newest first. */
  noName: Array<PickerBill>;
}

/** What `contact` still owes you and how much of this payment the database puts on each bill. */
export async function fetchPaybackBills(payment: TxKey, contact: string): Promise<PaybackBills> {
  const [preview, bills, saved, noName] = await Promise.all([
    supabase
      .rpc("preview_payback", {
        p_account: payment.account_uid!,
        p_ref: payment.entry_reference,
        p_contact: contact,
      })
      .then(({ data, error }) => {
        if (error) throw needsPaybackUpdate(error);
        return data as unknown as PaybackPreview;
      }),
    readPages<PickerBill>((from, to) =>
      supabase
        .from("v_transactions_eur")
        .select(
          "account_uid, entry_reference, booking_date, creditor_name, currency, amount, personal_amount, credit_debit_indicator, owed_by",
        )
        .gte("personal_amount", 0)
        .order("booking_date", { ascending: false })
        .order("account_uid", { ascending: true })
        .order("entry_reference", { ascending: true })
        .range(from, to),
    ),
    readPages<TxKey>((from, to) =>
      supabase
        .from("payment_shares")
        .select("account_uid, entry_reference")
        .eq("person_key", personKey(contact))
        .order("account_uid", { ascending: true })
        .order("entry_reference", { ascending: true })
        .range(from, to),
    ),
    readPages<TxKey>((from, to) =>
      supabase
        .from("person_shares")
        .select("account_uid, entry_reference")
        .eq("person_key", personKey(NO_NAME))
        .gt("open", 0)
        .order("account_uid", { ascending: true })
        .order("entry_reference", { ascending: true })
        .range(from, to),
    ),
  ]);
  const unnamed = new Set(noName.map(txId));
  return {
    preview,
    bills: new Map(bills.map((b) => [txId(b), b])),
    saved: new Set(saved.map(txId)),
    noName: bills.filter((b) => b.credit_debit_indicator === "DBIT" && unnamed.has(txId(b))),
  };
}

/** What a saved payback did: its uses, and the bills they or the payback itself settled. */
export async function fetchPaybackEffects(key: TxKey): Promise<{
  payment: PaymentIn;
  uses: Array<PaybackUse>;
  bills: Array<PaybackBill>;
  /** This sender is remembered as the person of this payback. */
  stillLinked: boolean;
}> {
  const account = key.account_uid!;
  const ref = key.entry_reference;
  const [payment, uses, settled] = await Promise.all([
    fetchPaymentIn(key),
    supabase
      .from("payback_uses")
      .select("kind, bill_account, bill_ref, amount, payback_amount, payback_currency")
      .eq("payback_account", account)
      .eq("payback_ref", ref)
      .order("id", { ascending: true }),
    supabase
      .from("transactions")
      .select("account_uid, entry_reference, settled_by_ref")
      .eq("settled_by_account", account)
      .eq("settled_by_ref", ref),
  ]);
  const error = uses.error ?? settled.error;
  if (error) throw error;
  const payer = payerKey(payerNameOf(payment));
  let stillLinked = false;
  if (payer && payment.payback_contact) {
    const link = await supabase
      .from("payer_links")
      .select("contact")
      .eq("payer_key", payer)
      .maybeSingle();
    if (link.error) throw link.error;
    stillLinked = link.data?.contact === payment.payback_contact;
  }
  const settledBy = new Map((settled.data ?? []).map((b) => [txId(b), b.settled_by_ref]));
  const wanted = new Map<string, TxKey>();
  for (const b of settled.data ?? []) wanted.set(txId(b), b);
  for (const u of uses.data ?? [])
    if (u.bill_ref !== null) {
      const bill = { account_uid: u.bill_account, entry_reference: u.bill_ref };
      wanted.set(txId(bill), bill);
    }
  const bills = await Promise.all(
    [...wanted].map(async ([id, bill]) => {
      const { data, error: failed } = await supabase
        .from("v_transactions_eur")
        .select(
          "account_uid, entry_reference, creditor_name, booking_date, currency, amount, personal_amount, credit_debit_indicator",
        )
        .eq("account_uid", bill.account_uid!)
        .eq("entry_reference", bill.entry_reference)
        .maybeSingle();
      if (failed) throw failed;
      // The view hides deleted payments. One of those must not stand in the way of undoing.
      if (!data)
        return {
          ...bill,
          creditor_name: null,
          booking_date: null,
          currency: payment.currency,
          amount: 0,
          personal_amount: null,
          credit_debit_indicator: null,
          settled_by_ref: settledBy.get(id) ?? null,
          deleted: true,
        };
      return {
        ...(data as Omit<PaybackBill, "settled_by_ref">),
        settled_by_ref: settledBy.get(id) ?? null,
      };
    }),
  );
  return { payment, uses: uses.data ?? [], bills, stillLinked };
}
