import { supabase } from "@/integrations/supabase/client";
import { UNCATEGORIZED_LABEL } from "@/lib/categories";
import { monthBounds } from "@/lib/date";
import { cleanMerchantName } from "@/lib/merchant-name";
import { readPages } from "@/lib/read-pages";
import { SHARE_PREFIX, personalAmountEur } from "@/lib/transactions";

/** One purchase in a Spending drill-in: my share, in euros. */
export interface Purchase {
  /** Its Activity row (entry_reference), to open it there. */
  ref: string | null;
  name: string | null;
  date: string | null;
  amount: number;
}

interface BankRow {
  entry_reference: string;
  creditor_name: string | null;
  booking_date: string | null;
  personal_signed_amount_eur: number | null;
  signed_amount_eur: number | null;
}

interface ShareRow {
  id: number | string;
  description: string | null;
  booking_date: string | null;
  amount_eur: number | null;
}

/**
 * The purchases behind one category's month on Spending, newest first: the same rows
 * v_spend_by_category_monthly adds up (bank spend that cost me something, plus my Splitwise
 * shares), so the list sums to the row's total. A month imported from a spreadsheet has none.
 */
export async function fetchCategoryPurchases(
  month: Date,
  category: string,
): Promise<Array<Purchase>> {
  const { start, end } = monthBounds(month);
  // The view buckets coalesce(category, 'Uncategorized'): rows without one and rows filed under
  // a category of that name.
  const byCategory = <Q extends { eq: (c: "category", v: string) => Q; or: (f: string) => Q }>(
    q: Q,
  ): Q =>
    category === UNCATEGORIZED_LABEL
      ? q.or(`category.is.null,category.eq.${UNCATEGORIZED_LABEL}`)
      : q.eq("category", category);
  const bank = readPages<BankRow>((from, to) => {
    const q = supabase
      .from("v_transactions_eur")
      .select(
        "entry_reference,creditor_name,booking_date,personal_signed_amount_eur,signed_amount_eur",
      )
      .eq("flow_type", "spend")
      .lt("personal_signed_amount_eur", 0);
    return byCategory(q)
      .gte("booking_date", start)
      .lt("booking_date", end)
      .order("booking_date", { ascending: false })
      .order("entry_reference", { ascending: false })
      .order("account_uid", { ascending: false })
      .range(from, to);
  });
  const sharesQuery = supabase
    .from("v_splitwise_eur")
    .select("id,description,booking_date,amount_eur");
  const shares = byCategory(sharesQuery)
    .gte("booking_date", start)
    .lt("booking_date", end)
    .order("booking_date", { ascending: false });
  const [bankRows, sharesResult] = await Promise.all([bank, shares]);
  if (sharesResult.error) throw sharesResult.error;
  return [
    ...bankRows.map((r) => ({
      ref: r.entry_reference,
      name: cleanMerchantName(r.creditor_name),
      date: r.booking_date,
      amount: personalAmountEur(r),
    })),
    ...((sharesResult.data ?? []) as Array<ShareRow>).map((s) => ({
      ref: `${SHARE_PREFIX}${s.id}`,
      name: cleanMerchantName(s.description),
      date: s.booking_date,
      amount: Math.abs(s.amount_eur ?? 0),
    })),
  ].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
}
