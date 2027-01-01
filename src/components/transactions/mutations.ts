import { useMutation, type QueryClient, type QueryKey } from "@tanstack/react-query";
import type { PaybackResult, PaybackSent } from "@/lib/payback";
import type { SentToSplitwise, Unplaced } from "@/lib/not-placed";
import { needsPaybackUpdate, PAYBACK_BILLS_KEY, PAYBACKS_KEY } from "@/lib/payback-query";
import {
  joinNames,
  NO_NAME,
  reopenedShare,
  settledShare,
  type SplitParts,
  type SplitRow,
} from "@/lib/splits";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { TablesUpdate } from "@/integrations/supabase/types";
import { isMissingFunction, type PgError } from "@/lib/pg-errors";
import { insertRule } from "@/lib/rules-query";
import { forgetReminders } from "@/lib/splitwise-reminders";
import type { ReviewGroup, ReviewRow } from "@/lib/transfer-review";
import { MAX_MATCH_TEXT } from "@/lib/rules";
import {
  restoredFlow,
  TRANSACTION_QUERIES,
  txId,
  type SplitwiseShare,
  type TransactionRow,
  type TransferRow,
  type TxKey,
} from "@/lib/transactions";

// Picking the Transfer category also moves the row out of spending and income (flow_type),
// the same way the bank sync marks a transfer: it then shows in the Transfers list. A flow the
// user picked is marked as theirs (flow_source "user"), so the next sync leaves it alone.

/** An optimistic edit: stops refetches of `key`, applies `update`, and returns what to roll back to. */
export async function patchCache<T>(
  queryClient: QueryClient,
  key: QueryKey,
  update: (old: Array<T> | undefined) => Array<T> | undefined,
): Promise<{ previous: Array<T> | undefined }> {
  await queryClient.cancelQueries({ queryKey: key });
  const previous = queryClient.getQueryData<Array<T>>(key);
  queryClient.setQueryData<Array<T>>(key, update);
  return { previous };
}

/** Puts back what patchCache saved, when it saved anything. */
export function rollback(
  queryClient: QueryClient,
  key: QueryKey,
  context: { previous: unknown } | undefined,
) {
  if (context?.previous) queryClient.setQueryData(key, context.previous);
}

/**
 * A save error in plain words for the toast. The database's own text ("new row for relation ...
 * violates check constraint ...") means nothing to a user, so it goes to the console instead.
 */
export function saveErrorText(error: unknown): string {
  const code =
    error && typeof error === "object" && "code" in error ? String(error.code ?? "") : "";
  const message =
    error instanceof Error || (error && typeof error === "object" && "message" in error)
      ? String((error as { message: unknown }).message)
      : "";
  // Our own SQL raises (P0001, and the MFA check's 42501 with hint mfa_required) and our own Errors
  // are written for people: show them as they are.
  const hint = error && typeof error === "object" && "hint" in error ? error.hint : null;
  if ((code === "P0001" || hint === "mfa_required") && message) return message;
  if (code) return "The database didn't accept this change.";
  // A request that never got an answer: Chrome says "Failed to fetch", Safari "Load failed",
  // Firefox "NetworkError ...".
  if (/failed to fetch|load failed|networkerror/i.test(message))
    return "Check your connection and try again.";
  return message || "Please try again.";
}

/** The error toast for a failed save: plain words on screen, the full error in the console. */
const saveFailed = (title: string, error: unknown) => {
  console.error(title, error);
  toast.error(title, { description: saveErrorText(error) });
};

const TRANSFER_CATEGORY = "Transfer";
export function categoryPatch(category: string | null): TablesUpdate<"transactions"> {
  // A pick is yours, the same category too: the server marks it only when the category changes,
  // and that is how you claim a category the AI set (rules and Apply to past then leave it).
  const picked = category === null ? { category } : { category, category_source: "manual" };
  return category === TRANSFER_CATEGORY
    ? { ...picked, flow_type: "transfer", flow_source: "user" }
    : picked;
}

// Lists and totals a move into or out of the transfers changes.
function refetchFlows(queryClient: QueryClient) {
  for (const k of TRANSACTION_QUERIES) void queryClient.invalidateQueries({ queryKey: [k] });
}
// A new category can put a row on the "To review" list or take it off.
const refetchReview = (queryClient: QueryClient) =>
  void queryClient.invalidateQueries({ queryKey: ["transfer-review"] });

// account_uid is part of the primary key; filtering on the reference alone would also
// touch the same reference in another account.
function forTx<Q extends { eq: (c: string, v: string) => Q; is: (c: string, v: null) => Q }>(
  query: Q,
  tx: TxKey,
): Q {
  const q = query.eq("entry_reference", tx.entry_reference);
  return tx.account_uid ? q.eq("account_uid", tx.account_uid) : q.is("account_uid", null);
}

// Shared shape behind updateCategory/updateType/answerWorthIt: update one column
// on one transaction, with optimistic cache update + rollback. (Renames go through
// useRenameMerchantMutation, which renames the merchant's other rows too.)
// The row being edited; its name feeds a success action such as "Make a rule".
type MutatedTx = TxKey & Partial<Pick<TransactionRow, "creditor_name" | "bank_creditor_name">>;

export function useTransactionFieldMutation<
  K extends "category" | "transaction_type" | "worth_it" | "note" | "tags",
>(
  queryClient: QueryClient,
  monthKey: string,
  column: K,
  opts: {
    errorMessage: string;
    successMessage?: (value: TransactionRow[K]) => string;
    // A button on the success toast, e.g. "Make a rule" after a category change.
    successAction?: (vars: {
      tx: MutatedTx;
      value: TransactionRow[K];
    }) => { label: string; onClick: () => void } | undefined;
    // Runs after a save lands, e.g. to re-check what depends on the field.
    onSaved?: () => void;
  },
) {
  // noAction: leave successAction off this toast (e.g. the change came from a sheet that covers it).
  type Vars = { tx: MutatedTx; value: TransactionRow[K]; noAction?: boolean };
  type Context = { previous: Array<TransactionRow> | undefined };

  return useMutation<void, Error, Vars, Context>({
    // Saves of one field go out one after another, so a quick second tag can't land before the first.
    ...(column === "note" || column === "tags"
      ? { scope: { id: `transaction-${column}` }, mutationKey: ["transaction-field", column] }
      : {}),
    mutationFn: async ({ tx, value }) => {
      const patch =
        column === "category"
          ? categoryPatch(value as string | null)
          : column === "transaction_type"
            ? { transaction_type: value, transaction_type_source: "manual" } // yours: kept by sync and rules
            : { [column]: value };
      const { error } = await forTx(supabase.from("transactions").update(patch as never), tx);
      if (error) throw error;
    },
    onMutate: async ({ tx, value }) => {
      await queryClient.cancelQueries({ queryKey: ["transactions", monthKey] });
      const previous = queryClient.getQueryData<Array<TransactionRow>>(["transactions", monthKey]);
      const toTransfer = column === "category" && value === TRANSFER_CATEGORY;
      queryClient.setQueryData<Array<TransactionRow>>(["transactions", monthKey], (old) =>
        old
          ? toTransfer
            ? old.filter((row) => txId(row) !== txId(tx))
            : old.map((row) => (txId(row) === txId(tx) ? { ...row, [column]: value } : row))
          : old,
      );
      return { previous };
    },
    onError: (error, { tx }, context) => {
      if (column === "note" || column === "tags") {
        // Put back only this row's field: another note or tags save may have landed meanwhile.
        const before = context?.previous?.find((row) => txId(row) === txId(tx));
        if (before)
          queryClient.setQueryData<Array<TransactionRow>>(["transactions", monthKey], (old) =>
            old?.map((row) =>
              txId(row) === txId(tx) ? { ...row, [column]: before[column] } : row,
            ),
          );
      } else if (context?.previous)
        queryClient.setQueryData(["transactions", monthKey], context.previous);
      saveFailed(opts.errorMessage, error);
    },
    onSuccess: (_data, vars) => {
      opts.onSaved?.();
      if (opts.successMessage) {
        const action = vars.noAction ? undefined : opts.successAction?.(vars);
        // A toast with a button stays twice as long, so there's time to reach it.
        toast.success(opts.successMessage(vars.value), action ? { action, duration: 8000 } : {});
      }
    },
    onSettled: (_data, _error, vars) => {
      // Reload the month for what the database really holds, but only after the last queued save
      // of this field: an earlier reload could land before a queued write and drop its change.
      // New tags join the suggestions.
      if (column === "note" || column === "tags") {
        if (queryClient.isMutating({ mutationKey: ["transaction-field", column] }) <= 1)
          void queryClient.invalidateQueries({ queryKey: ["transactions", monthKey] });
        if (column === "tags")
          void queryClient.invalidateQueries({ queryKey: ["transaction-tags"] });
        return;
      }
      if (column !== "category") return;
      if (vars.value === TRANSFER_CATEGORY) refetchFlows(queryClient);
      else refetchReview(queryClient);
    },
  });
}

// New amount for a transaction added by hand. The database refuses it on bank rows.
// A split share above the new amount would break the database's share <= amount rule, so the
// split goes too and can be set again.
export function useManualAmountMutation(queryClient: QueryClient) {
  type Vars = { tx: TxKey & { personal_amount?: number | null }; amount: number };
  return useMutation<void, Error, Vars>({
    mutationFn: async ({ tx, amount }) => {
      const splitTooBig = tx.personal_amount != null && tx.personal_amount > amount;
      const patch = splitTooBig ? { amount, personal_amount: null, owed_by: null } : { amount };
      const { error } = await forTx(supabase.from("transactions").update(patch), tx);
      if (error) throw error;
    },
    onError: (error) => saveFailed("Couldn't change amount", error),
    onSuccess: () => toast.success("Amount changed"),
    onSettled: () => refetchFlows(queryClient),
  });
}

// Category of an income row (Income page). Picking Transfer moves it out of income.
export function useIncomeCategoryMutation(queryClient: QueryClient) {
  return useMutation<void, Error, { tx: TxKey; category: string }>({
    mutationFn: async ({ tx, category }) => {
      const { error } = await forTx(
        supabase.from("transactions").update(categoryPatch(category)),
        tx,
      );
      if (error) throw error;
    },
    onError: (error) => saveFailed("Couldn't save category", error),
    onSuccess: (_data, { category }) => {
      if (category === TRANSFER_CATEGORY) toast.success("Moved to transfers");
    },
    onSettled: () => refetchFlows(queryClient),
  });
}

/** The backend has no amounts per person yet: say what to do instead of the database's own words. */
const needsShares = (error: PgError) =>
  isMissingFunction(error)
    ? new Error("Splits need a database update first: run supabase db push in the backend.")
    : error;

// A split saves your part and each person's amount in one go (save_split keeps them adding up).
// Clearing it (null) makes the payment all yours again.
export function useSplitMutation(queryClient: QueryClient, monthKey: string) {
  type Vars = {
    tx: TxKey & { credit_debit_indicator?: string | null };
    split: SplitParts | null;
  };
  type Context = { previous: Array<TransactionRow> | undefined };

  return useMutation<void, Error, Vars, Context>({
    mutationFn: async ({ tx, split }) => {
      // Money in shared with one person (a refund): the names on the payment say it all, and a
      // payback only takes it off what they owe while no amounts are saved on it.
      const onPayment =
        !split ||
        (tx.credit_debit_indicator === "CRDT" && split.shares.length === 1 && !split.partPaid);
      const { error } = await (!onPayment
        ? supabase.rpc("save_split", {
            p_account: tx.account_uid!,
            p_ref: tx.entry_reference,
            p_mine: split.mine,
            p_shares: split.shares.map(({ person, amount }) => ({ person, amount })),
          })
        : forTx(
            supabase.from("transactions").update({
              personal_amount: split?.mine ?? null,
              owed_by: split?.shares[0]?.person ?? null,
            }),
            tx,
          ));
      if (error) throw needsShares(error);
    },
    onMutate: ({ tx, split }) =>
      patchCache<TransactionRow>(queryClient, ["transactions", monthKey], (old) =>
        old?.map((row) =>
          txId(row) === txId(tx)
            ? {
                ...row,
                personal_amount: split?.mine ?? null,
                owed_by: joinNames(split?.shares.map((s) => s.person) ?? []),
              }
            : row,
        ),
      ),
    onError: (error, _vars, context) => {
      rollback(queryClient, ["transactions", monthKey], context);
      saveFailed("Couldn't save split", error);
    },
    onSuccess: () => toast.success("Split saved"),
    // A new name becomes a saved contact; the Splitwise page's owed totals change too, and
    // every total that counts my share (month In/Out, spending, cash flow).
    onSettled: () => {
      for (const k of ["split-contacts", "splits", PAYBACK_BILLS_KEY])
        void queryClient.invalidateQueries({ queryKey: [k] });
      refetchFlows(queryClient);
    },
  });
}

// References per statement: keeps the `in (...)` request URL well under proxy limits (the
// backend's batch updates use the same size).
const CHUNK_SIZE = 50;

// One statement per account so the reference list can't match another account's rows.
async function updateTxs(txs: Array<TxKey>, patch: TablesUpdate<"transactions">) {
  const refsByAccount = new Map<string | null, Array<string>>();
  for (const tx of txs) {
    refsByAccount.set(tx.account_uid, [
      ...(refsByAccount.get(tx.account_uid) ?? []),
      tx.entry_reference,
    ]);
  }
  for (const [accountUid, refs] of refsByAccount)
    for (let i = 0; i < refs.length; i += CHUNK_SIZE) {
      const chunk = refs.slice(i, i + CHUNK_SIZE);
      const query = supabase.from("transactions").update(patch).in("entry_reference", chunk);
      const { error } = await (accountUid
        ? query.eq("account_uid", accountUid)
        : query.is("account_uid", null));
      if (error) throw error;
    }
}

export function useBulkCategoryMutation(
  queryClient: QueryClient,
  monthKey: string,
  onDone: () => void,
) {
  return useMutation({
    mutationFn: ({ txs, category: next }: { txs: Array<TxKey>; category: string }) =>
      updateTxs(txs, categoryPatch(next)),
    onSuccess: (_data, vars) => {
      const ids = new Set(vars.txs.map(txId));
      const toTransfer = vars.category === TRANSFER_CATEGORY;
      queryClient.setQueryData<Array<TransactionRow>>(["transactions", monthKey], (old) =>
        old
          ? toTransfer
            ? old.filter((row) => !ids.has(txId(row)))
            : old.map((row) => (ids.has(txId(row)) ? { ...row, category: vars.category } : row))
          : old,
      );
      if (toTransfer) refetchFlows(queryClient);
      else refetchReview(queryClient);
      toast.success(
        `Set ${vars.txs.length} transaction${vars.txs.length === 1 ? "" : "s"} to ${vars.category}`,
      );
      onDone();
    },
    // Batches before the failure were saved: reload whatever they may have changed.
    onError: (error) => {
      refetchFlows(queryClient);
      saveFailed("Couldn't update categories", error);
    },
  });
}

// Soft delete: the bank sync re-pulls recent history, so a hard delete would come back.
// deleted: false is the undo.
export function useDeleteMutation(queryClient: QueryClient, onDone: () => void) {
  const mutation = useMutation({
    mutationFn: ({ txs, deleted }: { txs: Array<TxKey>; deleted: boolean }) =>
      updateTxs(txs, { deleted_at: deleted ? new Date().toISOString() : null }),
    onSuccess: (_data, vars) => {
      refetchFlows(queryClient);
      if (!vars.deleted) return;
      onDone();
      toast.success(`Deleted ${vars.txs.length} transaction${vars.txs.length === 1 ? "" : "s"}`, {
        action: {
          label: "Undo",
          onClick: () => mutation.mutate({ txs: vars.txs, deleted: false }),
        },
      });
    },
    onError: (error) => {
      void queryClient.invalidateQueries({ queryKey: ["transactions"] });
      saveFailed("Couldn't update transactions", error);
    },
  });
  return mutation;
}

// Renaming one transaction renames every one from the same bank merchant, past and future
// (see the rename_merchant function; Apple, PayPal and Google: at the same price), unless
// onlyThis. Other rows may change, so every cached month is refetched, not just this one.
export function useRenameMerchantMutation(queryClient: QueryClient) {
  return useMutation<number, Error, { tx: TxKey; name: string | null; onlyThis?: boolean }>({
    mutationFn: async ({ tx, name, onlyThis = false }) => {
      const { data, error } = await (
        supabase.rpc as unknown as (
          fn: string,
          args: Record<string, unknown>,
        ) => PromiseLike<{ data: number | null; error: Error | null }>
      )("rename_merchant", {
        p_entry_reference: tx.entry_reference,
        p_account_uid: tx.account_uid,
        p_name: name,
        p_only_this: onlyThis,
      });
      if (error) throw error;
      return data ?? 0;
    },
    onError: (error) => saveFailed("Couldn't rename", error),
    onSuccess: (count) => toast.success(count > 1 ? `Renamed on ${count} transactions` : "Renamed"),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["transactions"] }),
  });
}

// A Splitwise share lives in splitwise_expenses; only its name and category can be edited.
// A new category moves spend between categories, so the totals built from it are refetched.
export function useShareMutation(queryClient: QueryClient, monthKey: string) {
  type Vars = { id: string; patch: { description?: string; category?: string } };
  type Context = { previous: Array<SplitwiseShare> | undefined };
  const key = ["splitwise-shares", monthKey];

  return useMutation<void, Error, Vars, Context>({
    mutationFn: async ({ id, patch }) => {
      const { error } = await supabase.from("splitwise_expenses").update(patch).eq("id", id);
      if (error) throw error;
    },
    onMutate: ({ id, patch }) =>
      patchCache<SplitwiseShare>(queryClient, key, (old) =>
        old?.map((share) => (share.id === id ? { ...share, ...patch } : share)),
      ),
    onError: (error, _vars, context) => {
      rollback(queryClient, key, context);
      saveFailed("Couldn't save change", error);
    },
    onSettled: () => {
      for (const k of ["splitwise-shares", "spend-by-category", "category-transactions"]) {
        void queryClient.invalidateQueries({ queryKey: [k] });
      }
    },
  });
}

// Counting a transfer again also clears its "Transfer" label, which would otherwise stay on a
// row that now counts as spend, and block picking Transfer again (the picker ignores the
// current category). The next sync categorizes it.
export function restorePatch(tx: Pick<TransactionRow, "credit_debit_indicator" | "category">) {
  return tx.category === TRANSFER_CATEGORY
    ? { flow_type: restoredFlow(tx), flow_source: "user", category: null, category_source: null }
    : { flow_type: restoredFlow(tx), flow_source: "user" };
}

// Puts a transaction marked as a transfer back into spending or income. The row leaves the
// transfers list at once; the month's totals are refetched.
export function useFlowMutation(queryClient: QueryClient, monthKey: string) {
  type Vars = { tx: TransferRow };
  type Context = { previous: Array<TransferRow> | undefined };
  const key = ["transfers", monthKey];

  return useMutation<void, Error, Vars, Context>({
    mutationFn: async ({ tx }) => {
      const { error } = await forTx(supabase.from("transactions").update(restorePatch(tx)), tx);
      if (error) throw error;
    },
    onMutate: ({ tx }) =>
      patchCache<TransferRow>(queryClient, key, (old) =>
        old?.filter((row) => txId(row) !== txId(tx)),
      ),
    onError: (error, _vars, context) => {
      rollback(queryClient, key, context);
      saveFailed("Couldn't move transaction", error);
    },
    onSuccess: (_data, { tx }) => {
      toast.success(`Counted as ${restoredFlow(tx)}`);
    },
    onSettled: () => refetchFlows(queryClient),
  });
}

// Settling by hand, answering a payment and undoing that answer all change the same bills. Mutations
// of one scope run one after another, so an answer never counts a bill you just settled.
const PAYBACK_SCOPE = { id: "payback" };
const SETTLE_KEY = ["settle-split"];

// All bills go in one request, never split up: between two requests, a payback recorded on another
// device could use a refund that the second one settles too. The database refuses the whole list when
// one of its bills is no longer open.
async function settleSplits(txs: Array<TxKey>, settled: boolean) {
  const { error } = await supabase.rpc("settle_splits", {
    p_rows: txs.map(({ account_uid, entry_reference }) => ({ account_uid, entry_reference })),
    p_settled: settled,
  });
  if (!error) return;
  if (!isMissingFunction(error)) throw error;
  // The backend is older than migration 20270210000000: save one account at a time, as before.
  await updateTxs(txs, {
    owed_settled: settled,
    settled_at: settled ? new Date().toISOString() : null,
    // Settled or reopened by hand: no longer the work of a payment, so undoing that payment
    // leaves this bill as you set it.
    settled_by_account: null,
    settled_by_ref: null,
  });
}

// Settling and reopening show at once, so the button flips and a quick second tap reads the new
// state. `announce` (the toast) waits until it is saved.
function useSettling<V extends { announce?: () => void }>(
  queryClient: QueryClient,
  save: (vars: V) => Promise<void>,
  show: (vars: V) => (row: SplitRow) => SplitRow,
) {
  return useMutation<void, Error, V, { previous: Array<SplitRow> | undefined }>({
    mutationKey: SETTLE_KEY,
    scope: PAYBACK_SCOPE,
    mutationFn: save,
    onMutate: (vars) =>
      patchCache<SplitRow>(queryClient, ["splits"], (old) => old?.map(show(vars))),
    onSuccess: (_data, vars) => vars.announce?.(),
    onError: (error, _vars, context) => {
      rollback(queryClient, ["splits"], context);
      saveFailed("Couldn't save", error);
    },
    onSettled: async () => {
      // Only after the last queued one: an earlier reload could land before a queued write and
      // flip its bill back on screen.
      if (queryClient.isMutating({ mutationKey: SETTLE_KEY }) <= 1)
        await queryClient.invalidateQueries({ queryKey: ["splits"] });
    },
  });
}

/** Settles what one person owes on one bill: everything still open, or `amount` of it. */
export function useSettleShareMutation(queryClient: QueryClient) {
  type Vars = { row: SplitRow; amount?: number; announce?: () => void };
  return useSettling<Vars>(
    queryClient,
    async ({ row, amount }) => {
      // Nobody is named on it, so it can only be settled whole.
      if (row.person === NO_NAME) return settleSplits([row], true);
      const { error } = await supabase.rpc("settle_share", {
        p_account: row.account_uid!,
        p_ref: row.entry_reference,
        p_person: row.person,
        ...(amount === undefined ? {} : { p_amount: amount }),
      });
      if (error) throw needsShares(error);
    },
    ({ row, amount }) =>
      (r) =>
        txId(r) === txId(row) && r.person_key === row.person_key ? settledShare(r, amount) : r,
  );
}

/** Settles whole bills, for everyone on them, or opens them again. */
export function useSettleSplitMutation(queryClient: QueryClient) {
  // Several bills ("Settle all") are one mutation: one patch on screen, one rollback, one toast.
  type Vars = { txs: Array<TxKey>; settled: boolean; announce?: () => void };
  return useSettling<Vars>(
    queryClient,
    ({ txs, settled }) => settleSplits(txs, settled),
    ({ txs, settled }) => {
      const ids = new Set(txs.map(txId));
      return (r) => (!ids.has(txId(r)) ? r : settled ? settledShare(r) : reopenedShare(r));
    },
  );
}

// Answers an auto-paired transfer: keep it, or put both sides back in spending and income.
export function useResolvePairMutation(queryClient: QueryClient) {
  return useMutation<void, Error, { pairId: string; keep: boolean }>({
    mutationFn: async ({ pairId, keep }) => {
      const { error } = await supabase.rpc("resolve_transfer_pair", {
        p_pair: pairId,
        p_keep: keep,
      });
      if (error) throw error;
    },
    // The sync may have changed a side since the list loaded (then Keep is refused): the
    // refetch below shows what is true now.
    onError: (error) => saveFailed("Couldn't save. List refreshed.", error),
    onSuccess: (_data, { keep }) => toast.success(keep ? "Kept as transfer" : "Counted again"),
    onSettled: () => {
      refetchFlows(queryClient);
      void queryClient.invalidateQueries({ queryKey: ["transfer-pairs"] });
    },
  });
}

async function saveCreditAnswer(payments: Array<TxKey>, answer: string | null) {
  const { error } = await supabase.rpc("answer_credits", {
    p_rows: payments.map(({ account_uid, entry_reference }) => ({ account_uid, entry_reference })),
    p_answer: answer,
  });
  if (error) throw error;
}

// Says what unexplained credits were, or takes the answer back (null). One answer covers every
// payment sent: the database saves all of them or none.
export function useAnswerCreditsMutation(queryClient: QueryClient) {
  return useMutation<void, Error, { payments: Array<TxKey>; answer: string | null }>({
    mutationFn: ({ payments, answer }) => saveCreditAnswer(payments, answer),
    // The sync or an import may have explained one since the list loaded, and then none is saved.
    onError: (error) => saveFailed("Couldn't save. List refreshed.", error),
    onSuccess: (_data, { answer }) => toast.success(answer ? "Answer saved" : "Answer cleared"),
    onSettled: () => refetchFlows(queryClient),
  });
}

export type ReviewChoice = "transfer" | "count";

// Settles a "To review" group: its rows take the chosen flow (a non-transfer row counts by its
// own direction), and a rule makes future rows from the same name follow.
export function useReviewGroupMutation(queryClient: QueryClient) {
  type Context = { previous: Array<ReviewRow> | undefined };
  return useMutation<void, Error, { group: ReviewGroup; choice: ReviewChoice }, Context>({
    mutationFn: async ({ group, choice }) => {
      if (choice === "transfer") {
        await updateTxs(group.rows, { flow_type: "transfer", flow_source: "user" });
      } else {
        const debits = group.rows.filter((r) => restoredFlow(r) === "spend");
        const credits = group.rows.filter((r) => restoredFlow(r) === "income");
        await updateTxs(debits, { flow_type: "spend", flow_source: "user" });
        await updateTxs(credits, { flow_type: "income", flow_source: "user" });
      }
      // Nothing a rule could match on, or a name longer than a rule can hold.
      if (!group.name || group.name.length > MAX_MATCH_TEXT) return;
      // The sync reads "spend" and "income" alike as "not a transfer: count by direction".
      const setFlowType = choice === "transfer" ? "transfer" : restoredFlow(group.rows[0]!);
      // A second answer for the same name changes its rule instead of adding another.
      const { data: existing, error: findError } = await supabase
        .from("category_rules")
        .select("id")
        .eq("match_field", "creditor_name")
        .eq("match_text", group.name)
        .not("set_flow_type", "is", null)
        .limit(1);
      if (findError) throw findError;
      const id = existing?.[0]?.id;
      if (!id) {
        return insertRule({
          match_field: "creditor_name",
          match_mode: "contains",
          match_text: group.name,
          set_category: null,
          set_flow_type: setFlowType,
        });
      }
      const { error } = await supabase
        .from("category_rules")
        .update({ set_flow_type: setFlowType })
        .eq("id", id);
      if (error) throw error;
    },
    // The group leaves the list at once; the saves and refetches run behind it.
    onMutate: ({ group }) => {
      const ids = new Set(group.rows.map(txId));
      return patchCache<ReviewRow>(queryClient, ["transfer-review"], (old) =>
        old?.filter((r) => !ids.has(txId(r))),
      );
    },
    onError: (error, _vars, context) => {
      rollback(queryClient, ["transfer-review"], context);
      saveFailed("Couldn't save", error);
    },
    onSuccess: (_data, { group }) =>
      toast.success(
        `Updated ${group.rows.length} transaction${group.rows.length === 1 ? "" : "s"}`,
      ),
    onSettled: () => {
      refetchFlows(queryClient);
      void queryClient.invalidateQueries({ queryKey: ["category-rules"] });
    },
  });
}

type PaybackVars = {
  payment: TxKey;
  contact: string;
  /** A stored answer that says "not income". Only income can be a payback, so it is cleared first. */
  transferAnswer?: string | undefined;
  /** Says what happened (the toast with Undo). Runs from here, so it still runs if the page closed. */
  announce?: (result: PaybackResult) => void;
};
const PAYBACK_KEYS = ["payback-candidates", "splits", PAYBACKS_KEY];
/** `saved`: a payment that just became a payback. The database refuses to list bills for it. */
function refetchPayback(queryClient: QueryClient, saved?: TxKey) {
  refetchFlows(queryClient);
  for (const k of PAYBACK_KEYS) void queryClient.invalidateQueries({ queryKey: [k] });
  void queryClient.invalidateQueries({
    queryKey: [PAYBACK_BILLS_KEY],
    predicate: (q) => !saved || q.queryKey[1] !== txId(saved),
  });
}

/**
 * Answers "Is this Anna?" on an incoming payment: a name records it as Anna paying you back
 * (settling her bills and remembering the payer), "" as not a payback. See record_payback.
 */
export function useRecordPaybackMutation(queryClient: QueryClient) {
  return useMutation<PaybackResult, Error, PaybackVars>({
    scope: PAYBACK_SCOPE,
    mutationFn: async ({ payment, contact, transferAnswer }) => {
      if (transferAnswer) await saveCreditAnswer([payment], null);
      const { data, error } = await supabase.rpc("record_payback", {
        // Bank payments always have an account; a null one is refused by the server ("Payment not found").
        p_account: payment.account_uid as string,
        p_ref: payment.entry_reference,
        p_contact: contact,
        p_remember: true,
      });
      if (error && transferAnswer) {
        // Nothing was recorded, so the answer you had comes back. The first error is the one to show.
        await saveCreditAnswer([payment], transferAnswer).catch((e) =>
          console.error("Couldn't put the answer back", e),
        );
      }
      if (error) throw error;
      return data as unknown as PaybackResult;
    },
    // The answered payment leaves the list now, not when the refetch lands: no second answer.
    onSuccess: (result, { payment, announce }) => {
      queryClient.setQueryData<Array<TxKey>>(["payback-candidates"], (list) =>
        list?.filter((c) => txId(c) !== txId(payment)),
      );
      announce?.(result);
    },
    onError: (error) => saveFailed("Couldn't save", error),
    onSettled: () => refetchPayback(queryClient),
  });
}

/**
 * "This is a payback": records the payment as money from `contact`, on the bills and with the
 * amounts you chose, and remembers the payer. See apply_payback.
 */
export function useApplyPaybackMutation(queryClient: QueryClient) {
  type Result = { not_placed: number; linked: boolean };
  type Vars = {
    payment: TxKey;
    contact: string;
    shares: Array<PaybackSent>;
    /** Says what happened. Runs from here, so it still runs if the screen closed. */
    announce: (result: Result) => void;
  };
  return useMutation<Result, Error, Vars>({
    scope: PAYBACK_SCOPE,
    mutationFn: async ({ payment, contact, shares }) => {
      const { data, error } = await supabase.rpc("apply_payback", {
        p_account: payment.account_uid as string,
        p_ref: payment.entry_reference,
        p_contact: contact,
        p_shares: shares.map((s) => ({ ...s })),
        p_remember: true,
      });
      if (error) throw needsPaybackUpdate(error);
      return data as unknown as Result;
    },
    onSuccess: (result, { announce }) => announce(result),
    onError: (error) => saveFailed("Couldn't save", error),
    onSettled: (_result, error, { payment }) =>
      refetchPayback(queryClient, error ? undefined : payment),
  });
}

/** Saves an answer about money to place. The cards stay off until the list is read again. */
function useAnswerMoney<R, V extends { payback: Unplaced; announce: (result: R) => void }>(
  queryClient: QueryClient,
  title: string,
  save: (vars: V) => PromiseLike<{ data: unknown; error: PgError | null }>,
) {
  return useMutation<R, Error, V>({
    scope: PAYBACK_SCOPE,
    mutationFn: async (vars) => {
      const { data, error } = await save(vars);
      if (error) throw needsPaybackUpdate(error);
      return data as R;
    },
    onSuccess: (result, { payback, announce }) => {
      // Its one-tap Undo would now take back more than it says.
      toast.dismiss(paybackToastId(payback));
      announce(result);
    },
    onError: (error) => saveFailed(title, error),
    onSettled: () => refetchPayback(queryClient),
  });
}

/** Puts money of a payback on one payment, or counts it toward what that person owes in Splitwise. */
export function usePlacePaybackMutation(queryClient: QueryClient) {
  type Result = { placed: number; not_placed: number; splitwise?: Array<SentToSplitwise> };
  type Vars = {
    payback: Unplaced;
    to: TxKey | "splitwise";
    /** In the payback's currency. */
    amount: number;
    announce: (result: Result) => void;
  };
  return useAnswerMoney<Result, Vars>(
    queryClient,
    "Couldn't place this money",
    ({ payback, to, amount }) =>
      supabase.rpc("place_payback", {
        p_account: payback.account_uid,
        p_ref: payback.entry_reference,
        p_amount: amount,
        ...(to === "splitwise"
          ? { p_splitwise: true }
          : { p_bill_account: to.account_uid!, p_bill_ref: to.entry_reference }),
      }),
  );
}

/** Stops asking about the money of a payback that is on nothing. */
export function useDismissPaybackMutation(queryClient: QueryClient) {
  type Result = { dismissed: number };
  type Vars = { payback: Unplaced; announce: (result: Result) => void };
  return useAnswerMoney<Result, Vars>(queryClient, "Couldn't dismiss this", ({ payback }) =>
    supabase.rpc("dismiss_payback", {
      p_account: payback.account_uid,
      p_ref: payback.entry_reference,
    }),
  );
}

/** Names the "marked as paid back" message, so undoing from the list can take it away. */
export const paybackToastId = (payment: TxKey): string => `payback:${txId(payment)}`;

/**
 * The Undo button of a payback message. The message is still there for a moment after a click, so a
 * double click would undo twice, and the second one fail: "Payment not found".
 */
export function undoAction(undo: () => void): { label: string; onClick: () => void } {
  let used = false;
  return {
    label: "Undo",
    onClick: () => {
      if (used) return;
      used = true;
      undo();
    },
  };
}

/** Takes an answer back: the bills it settled reopen; `forget` also unlinks a payer it linked. */
export function useUndoPaybackMutation(queryClient: QueryClient) {
  type Vars = { payment: TxKey; forget: boolean; transferAnswer?: string | undefined };
  return useMutation<void, Error, Vars>({
    scope: PAYBACK_SCOPE,
    mutationFn: async ({ payment, forget, transferAnswer }) => {
      const { error } = await supabase.rpc("undo_payback", {
        // Bank payments always have an account; a null one is refused by the server ("Payment not found").
        p_account: payment.account_uid as string,
        p_ref: payment.entry_reference,
        p_forget: forget,
      });
      if (error) throw error;
      // Here and not in onSuccess: it is undone even if putting the answer back fails.
      forgetReminders(queryClient, payment);
      // Recording it cleared this answer, so the database has none to go back to.
      if (transferAnswer) await saveCreditAnswer([payment], transferAnswer);
    },
    // The message still on screen would offer an Undo that can only fail.
    onSuccess: (_data, { payment }) => toast.dismiss(paybackToastId(payment)),
    onError: (error) => saveFailed("Couldn't undo", error),
    onSettled: () => refetchPayback(queryClient),
  });
}
