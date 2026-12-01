import type { Tables } from "@/integrations/supabase/types";
import { cleanMerchantName } from "@/lib/merchant-name";
import { personalAmountEur } from "@/lib/transactions";

/** One purchase in a Spending sheet: my share, in euros. */
export interface Purchase {
  /** Its Activity row (entry_reference), to open it there. */
  ref: string | null;
  name: string | null;
  date: string | null;
  amount: number;
}

type BankRow = Pick<
  Tables<"v_transactions_eur">,
  | "entry_reference"
  | "creditor_name"
  | "booking_date"
  | "personal_signed_amount_eur"
  | "signed_amount_eur"
>;

/** A bank row as a purchase: my share (the split one, if split), cleaned-up merchant name. */
export const bankPurchase = (r: BankRow): Purchase => ({
  ref: r.entry_reference,
  name: cleanMerchantName(r.creditor_name),
  date: r.booking_date,
  amount: personalAmountEur(r),
});
