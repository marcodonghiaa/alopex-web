import { useMutation, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { Tables } from "@/integrations/supabase/types";
import { supabase } from "@/integrations/supabase/client";
import { readPages } from "@/lib/read-pages";
import { groupStreams } from "@/lib/recurring";
import { RECURRING_KEY } from "@/lib/use-recurring-streams";

type Stream = Tables<"recurring_streams">;
type Answer = "confirm" | "dismiss" | "undismiss";

/** What the transactions table adds to a listed row: its merchant key and who set its type. */
export interface TxKey {
  merchant_key: string | null;
  transaction_type_source: string | null;
}

/** The fields of a listed transaction the question needs. */
export interface AskableTx {
  account_uid?: string | null;
  entry_reference: string;
  booking_date?: string | null;
  amount?: number | null;
  credit_debit_indicator?: string | null;
  transaction_type?: string | null;
  pending?: boolean | null;
}

// An untagged charge belongs to a stream only near its price: a one-off at the same merchant
// (an Amazon purchase next to Prime) must not answer for the whole stream.
const PRICE_TOLERANCE = 0.25;

export const txKeyId = (accountUid: string | null | undefined, ref: string) =>
  `${accountUid ?? ""}|${ref}`;

/** Streams the detector isn't sure about and you haven't answered: the ones worth asking. */
export const streamsToAsk = (streams: Array<Stream>, today: Date): Array<Stream> =>
  groupStreams(streams, today).toReview;

/**
 * The unsure stream this charge belongs to, or null when there's nothing to ask: money in,
 * pending, a type you set yourself, another merchant or account, a charge from before the
 * stream, or (untagged) a price far from the stream's. Aggregators (PayPal, Apple) can hold
 * several streams per merchant: the closest price wins.
 */
export function streamForTx(
  tx: AskableTx,
  key: TxKey | undefined,
  candidates: Array<Stream>,
): Stream | null {
  if (!key?.merchant_key || key.transaction_type_source === "manual") return null;
  if (tx.pending || tx.credit_debit_indicator !== "DBIT") return null;
  const amount = Math.abs(tx.amount ?? 0);
  if (amount === 0) return null;
  const tagged = tx.transaction_type === "Subscription";
  let best: Stream | null = null;
  let bestGap = Infinity;
  for (const s of candidates) {
    if (s.merchant_key !== key.merchant_key || s.account_uid !== tx.account_uid) continue;
    if (s.first_charged && tx.booking_date && tx.booking_date < s.first_charged) continue;
    const typical = Math.abs(s.typical_amount ?? 0);
    const gap = typical === 0 ? Infinity : Math.abs(amount - typical) / typical;
    if (!tagged && gap > PRICE_TOLERANCE) continue;
    if (best === null || gap < bestGap) {
      best = s;
      bestGap = gap;
    }
  }
  return best;
}

/**
 * Merchant keys (and type source) of every debit at the given merchants, by account|reference.
 * Read from the transactions table: the list's view doesn't carry them.
 */
export async function fetchTxKeys(merchantKeys: Array<string>): Promise<Map<string, TxKey>> {
  const out = new Map<string, TxKey>();
  if (merchantKeys.length === 0) return out;
  const rows = await readPages<{
    account_uid: string | null;
    entry_reference: string;
    merchant_key: string | null;
    transaction_type_source: string | null;
  }>((from, to) =>
    supabase
      .from("transactions")
      .select("account_uid,entry_reference,merchant_key,transaction_type_source")
      .in("merchant_key", merchantKeys)
      .eq("credit_debit_indicator", "DBIT")
      .order("account_uid")
      .order("entry_reference")
      .range(from, to),
  );
  for (const r of rows)
    out.set(txKeyId(r.account_uid, r.entry_reference), {
      merchant_key: r.merchant_key,
      transaction_type_source: r.transaction_type_source,
    });
  return out;
}

// What stream_action does server-side, applied to the cached row so the card goes at once.
export function applyAnswer(s: Stream, action: Answer): Stream {
  if (action === "confirm") return { ...s, user_status: "confirmed" };
  if (action === "dismiss")
    return { ...s, user_status: "dismissed", prev_user_status: s.user_status };
  return { ...s, user_status: s.prev_user_status ?? null, prev_user_status: null };
}

/** Yes confirms the stream, No dismisses it (as "Not a subscription" on Subscriptions); undismiss
 *  undoes a No. No success toast: the open sheet covers it, so the sheet says what happened. */
export function useSubscriptionAnswer(queryClient: QueryClient) {
  const mutation = useMutation({
    mutationKey: ["stream_action"],
    mutationFn: async ({ stream, action }: { stream: Stream; action: Answer }) => {
      const { error } = await supabase.rpc("stream_action", {
        p_stream: stream.id,
        p_action: action,
        p_args: {},
      });
      if (error) throw error;
    },
    onMutate: async ({ stream, action }) => {
      await queryClient.cancelQueries({ queryKey: RECURRING_KEY });
      const previous = queryClient.getQueryData<Array<Stream>>(RECURRING_KEY);
      queryClient.setQueryData<Array<Stream>>(RECURRING_KEY, (old) =>
        old?.map((s) => (s.id === stream.id ? applyAnswer(s, action) : s)),
      );
      return { previous };
    },
    onError: (error, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(RECURRING_KEY, context.previous);
      toast.error("Couldn't save answer", { description: error.message });
    },
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey: ["stream_action"] }) !== 1) return;
      void queryClient.invalidateQueries({ queryKey: RECURRING_KEY });
    },
  });
  return mutation;
}
