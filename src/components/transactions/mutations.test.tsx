import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { NO_NAME, type SplitRow } from "@/lib/splits";
import type { SplitwiseShare, TransactionRow } from "@/lib/transactions";

type Call = {
  table?: string;
  insert?: unknown;
  select?: boolean;
  update: unknown;
  eq: Record<string, unknown>;
  is: Record<string, unknown>;
  in: Record<string, unknown[]>;
};
const calls: Call[] = [];
const rpc = vi.fn();
const getUser = vi.fn(async () => ({ data: { user: { id: "u1" } as { id: string } | null } }));
let insertError: Error | null = null;
let updateError: Error | null = null;
// When set, updates wait for it: a slow network.
let updateGate: Promise<void> | null = null;
let existingRule: Array<{ id: string }> = [];
// settle_splits calls. The backend lacks the function when `settleMissing` is set.
const settles: Array<{ p_rows: Array<unknown>; p_settled: boolean }> = [];
let settleError: Error | null = null;
let settleMissing = false;
async function settleRpc(args: (typeof settles)[number]) {
  settles.push(args);
  const error = settleMissing ? { code: "PGRST202", message: "missing" } : settleError;
  if (updateGate && !settleMissing) await updateGate;
  return { data: null, error };
}

const toastSuccess = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { success: toastSuccess, error: vi.fn(), dismiss: vi.fn() } }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (...args: unknown[]) =>
      args[0] === "settle_splits" ? settleRpc(args[1] as (typeof settles)[number]) : rpc(...args),
    auth: { getUser: () => getUser() },
    from: (table: string) => {
      const call: Call = { table, update: null, eq: {}, is: {}, in: {} };
      const q = {
        select() {
          call.select = true;
          return q;
        },
        not() {
          return q;
        },
        limit() {
          return q;
        },
        insert(row: unknown) {
          call.insert = row;
          return q;
        },
        update(u: unknown) {
          call.update = u;
          return q;
        },
        eq(col: string, val: unknown) {
          call.eq[col] = val;
          return q;
        },
        is(col: string, val: unknown) {
          call.is[col] = val;
          return q;
        },
        in(col: string, vals: unknown[]) {
          call.in[col] = vals;
          return q;
        },
        then(resolve: (v: { data?: unknown; error: Error | null }) => void) {
          calls.push(call);
          if (call.update && updateGate) {
            void updateGate.then(() => resolve({ error: updateError }));
            return;
          }
          if (call.select) resolve({ data: existingRule, error: null });
          else resolve({ error: call.insert ? insertError : call.update ? updateError : null });
        },
      };
      return q;
    },
  },
}));

import {
  useBulkCategoryMutation,
  useDeleteMutation,
  useFlowMutation,
  useIncomeCategoryMutation,
  useManualAmountMutation,
  restorePatch,
  categoryPatch,
  useRenameMerchantMutation,
  useResolvePairMutation,
  useReviewGroupMutation,
  useShareMutation,
  useSettleShareMutation,
  useSettleSplitMutation,
  useApplyPaybackMutation,
  useRecordPaybackMutation,
  useUndoPaybackMutation,
  useSplitMutation,
  saveErrorText,
  useTransactionFieldMutation,
  patchCache,
  rollback,
} from "./mutations";

const splitRow = (over: Partial<SplitRow> = {}): SplitRow => ({
  account_uid: "a1",
  entry_reference: "r1",
  booking_date: "2026-11-01",
  creditor_name: "Pizzeria",
  currency: "EUR",
  person: "Anna",
  person_key: "anna",
  owed: 20,
  paid: 0,
  open: 20,
  owed_eur: 20,
  open_eur: 20,
  people: 1,
  by_hand: 0,
  hand_payments: 0,
  reopen: false,
  ...over,
});

describe("patchCache and rollback", () => {
  it("applies the edit, then puts the saved list back", async () => {
    const qc = new QueryClient();
    qc.setQueryData(["k"], [1, 2]);
    const context = await patchCache<number>(qc, ["k"], (old) => old?.filter((n) => n !== 1));
    expect(qc.getQueryData(["k"])).toEqual([2]);
    rollback(qc, ["k"], context);
    expect(qc.getQueryData(["k"])).toEqual([1, 2]);
  });

  it("leaves the cache alone when nothing was saved", async () => {
    const qc = new QueryClient();
    const context = await patchCache<number>(qc, ["k"], (old) => old);
    expect(context.previous).toBeUndefined();
    qc.setQueryData(["k"], [3]);
    rollback(qc, ["k"], context);
    rollback(qc, ["k"], undefined);
    expect(qc.getQueryData(["k"])).toEqual([3]);
  });
});

const MONTH = "2026-10-01";
const row = (account_uid: string, entry_reference: string): TransactionRow => ({
  entry_reference,
  account_uid,
  booking_date: "2026-10-02",
  category: "Others",
  transaction_type: null,
  creditor_name: "Shop",
  currency: "EUR",
  amount: 20,
  signed_amount_eur: -20,
  credit_debit_indicator: "DBIT",
  created_at: null,
  worth_it: null,
  personal_amount: null,
  owed_by: null,
  flow_type: "spend",
  refund_of: null,
  note: null,
  tags: [],
});

function setup() {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  // Same reference in two accounts: only one of them may ever change.
  queryClient.setQueryData(["transactions", MONTH], [row("a1", "r1"), row("a2", "r1")]);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const cached = () => queryClient.getQueryData<TransactionRow[]>(["transactions", MONTH])!;
  return { queryClient, wrapper, cached };
}

beforeEach(() => {
  calls.length = 0;
  insertError = null;
  updateError = null;
  updateGate = null;
  existingRule = [];
  settles.length = 0;
  settleError = null;
  settleMissing = false;
});

describe("success toast action", () => {
  // "Make a rule" after a category change: the action gets the row and the new value.
  it("adds the action the caller builds from the saved row", async () => {
    toastSuccess.mockReset();
    const { queryClient, wrapper } = setup();
    const onClick = vi.fn();
    const successAction = vi.fn(() => ({ label: "Make a rule", onClick }));
    const { result } = renderHook(
      () =>
        useTransactionFieldMutation(queryClient, MONTH, "category", {
          errorMessage: "fail",
          successMessage: (v) => `Saved — ${v}`,
          successAction,
        }),
      { wrapper },
    );
    const tx = { account_uid: "a1", entry_reference: "r1", creditor_name: "BAR ROMA" };
    await act(() => result.current.mutateAsync({ tx, value: "Dine Out" }));
    expect(successAction).toHaveBeenCalledWith({ tx, value: "Dine Out" });
    // Polish pass 4 #3: a toast with a button stays up long enough to reach it.
    expect(toastSuccess).toHaveBeenCalledWith("Saved — Dine Out", {
      action: { label: "Make a rule", onClick },
      duration: 8000,
    });
  });
});

// Type audit P1: picking a type marks it as yours, even the type the charge already has, so the
// sync, rules and AI keep it and subscription detection honours it.
describe("type saves", () => {
  it("sends the type with source manual and updates the cached row", async () => {
    const { queryClient, wrapper, cached } = setup();
    const { result } = renderHook(
      () =>
        useTransactionFieldMutation(queryClient, MONTH, "transaction_type", {
          errorMessage: "fail",
        }),
      { wrapper },
    );
    await act(() =>
      result.current.mutateAsync({
        tx: { account_uid: "a1", entry_reference: "r1" },
        value: "One-time",
      }),
    );
    expect(calls[0]?.update).toEqual({
      transaction_type: "One-time",
      transaction_type_source: "manual",
    });
    expect(cached().map((r) => r.transaction_type)).toEqual(["One-time", null]);
  });
});

// protects=a note or tags save sends only that column for that one row, rolls back on failure and
// then reloads the month so a save made just before isn't lost;
// fails_when=the patch carries other columns, or a failed save leaves the month unreloaded
describe("note and tags saves", () => {
  // polish-3 #7: the sheet can save before the month list has loaded
  it("saves a note with nothing cached yet", async () => {
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
      () => useTransactionFieldMutation(queryClient, MONTH, "note", { errorMessage: "fail" }),
      { wrapper },
    );
    await act(() =>
      result.current.mutateAsync({ tx: { account_uid: "a1", entry_reference: "r1" }, value: "hi" }),
    );
    expect(calls[0]?.update).toEqual({ note: "hi" });
    expect(queryClient.getQueryData(["transactions", MONTH])).toBeUndefined();
  });

  it("sends only the note, for that row", async () => {
    const { queryClient, wrapper, cached } = setup();
    const { result } = renderHook(
      () => useTransactionFieldMutation(queryClient, MONTH, "note", { errorMessage: "fail" }),
      { wrapper },
    );
    await act(() =>
      result.current.mutateAsync({ tx: { account_uid: "a1", entry_reference: "r1" }, value: "hi" }),
    );
    expect(calls[0]?.update).toEqual({ note: "hi" });
    expect(calls[0]?.eq).toEqual({ account_uid: "a1", entry_reference: "r1" });
    expect(cached().map((r) => r.note)).toEqual(["hi", null]);
    // polish-3 F5: a note save changes only the note in the cache, never the type or its source.
    expect(cached()[0]).toEqual({ ...row("a1", "r1"), note: "hi" });
  });

  // polish-3 #1: two quick tag adds must reach the database in order, or the older list can land last
  it("sends a second tags save only after the first one is done", async () => {
    const { queryClient, wrapper } = setup();
    let open = () => {};
    updateGate = new Promise<void>((r) => (open = r));
    const { result } = renderHook(
      () => useTransactionFieldMutation(queryClient, MONTH, "tags", { errorMessage: "fail" }),
      { wrapper },
    );
    const tx = { account_uid: "a1", entry_reference: "r1" };
    act(() => result.current.mutate({ tx, value: ["a"] }));
    act(() => result.current.mutate({ tx, value: ["a", "b"] }));
    await waitFor(() => expect(calls).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toHaveLength(1);
    open();
    await waitFor(() =>
      expect(calls.map((c) => c.update)).toEqual([{ tags: ["a"] }, { tags: ["a", "b"] }]),
    );
  });

  // polish-3 #5: fails_when=a failed note save restores the whole month and hides newer tags
  it("a failed note save puts back only the note", async () => {
    const { queryClient, wrapper, cached } = setup();
    let open = () => {};
    updateGate = new Promise<void>((r) => (open = r));
    updateError = new Error("denied");
    const { result } = renderHook(
      () => useTransactionFieldMutation(queryClient, MONTH, "note", { errorMessage: "fail" }),
      { wrapper },
    );
    act(() =>
      result.current.mutate({ tx: { account_uid: "a1", entry_reference: "r1" }, value: "hi" }),
    );
    await waitFor(() => expect(cached()[0]?.note).toBe("hi"));
    // A tags save lands on the same row meanwhile.
    queryClient.setQueryData<TransactionRow[]>(["transactions", MONTH], (old) =>
      old?.map((r, i) => (i === 0 ? { ...r, tags: ["trip"] } : r)),
    );
    open();
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(cached()[0]).toMatchObject({ note: null, tags: ["trip"] });
  });

  // polish-3 #1 re-audit: fails_when=the first save's reload lands before the queued one's write and
  // wipes its tag from the list the next tag is built on
  it("reloads the month only after the last queued tags save", async () => {
    const { queryClient, wrapper } = setup();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    let open = () => {};
    updateGate = new Promise<void>((r) => (open = r));
    const { result } = renderHook(
      () => useTransactionFieldMutation(queryClient, MONTH, "tags", { errorMessage: "fail" }),
      { wrapper },
    );
    const tx = { account_uid: "a1", entry_reference: "r1" };
    act(() => result.current.mutate({ tx, value: ["a"] }));
    act(() => result.current.mutate({ tx, value: ["a", "b"] }));
    open();
    await waitFor(() => expect(calls).toHaveLength(2));
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    const monthReloads = invalidate.mock.calls.filter(([f]) => f?.queryKey?.[0] === "transactions");
    expect(monthReloads).toHaveLength(1);
  });

  it("rolls back a failed tags save and reloads the month", async () => {
    const { queryClient, wrapper, cached } = setup();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    updateError = new Error("denied");
    const { result } = renderHook(
      () => useTransactionFieldMutation(queryClient, MONTH, "tags", { errorMessage: "fail" }),
      { wrapper },
    );
    await act(async () => {
      await result.current
        .mutateAsync({ tx: { account_uid: "a1", entry_reference: "r1" }, value: ["trip"] })
        .catch(() => {});
    });
    expect(calls[0]?.update).toEqual({ tags: ["trip"] });
    expect(cached().map((r) => r.tags)).toEqual([[], []]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["transactions", MONTH] });
    // polish-3 #4: the hook alone refreshes the suggestions, once per save
    expect(
      invalidate.mock.calls.filter(([f]) => f?.queryKey?.[0] === "transaction-tags"),
    ).toHaveLength(1);
  });
});

// polish-5 #4: fails_when=a refused save shows Postgres' own text ("new row for relation ... violates
// check constraint ...") in the toast
describe("save error toasts", () => {
  it("says what happened in plain words and logs the database's own message", async () => {
    const { toast } = await import("sonner");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { queryClient, wrapper } = setup();
    updateError = Object.assign(
      new Error('new row for relation "transactions" violates check constraint "x"'),
      {
        code: "23514",
      },
    );
    const { result } = renderHook(
      () =>
        useTransactionFieldMutation(queryClient, MONTH, "note", {
          errorMessage: "Couldn't save note",
        }),
      { wrapper },
    );
    await act(async () => {
      await result.current
        .mutateAsync({ tx: { account_uid: "a1", entry_reference: "r1" }, value: "x" })
        .catch(() => {});
    });
    expect(toast.error).toHaveBeenLastCalledWith("Couldn't save note", {
      description: "The database didn't accept this change.",
    });
    expect(log).toHaveBeenCalledWith("Couldn't save note", updateError);
    log.mockRestore();
  });

  it("asks to check the connection when the request never got an answer", () => {
    expect(saveErrorText(new TypeError("Failed to fetch"))).toBe(
      "Check your connection and try again.",
    );
    expect(saveErrorText({ message: "TypeError: Failed to fetch", code: "" })).toBe(
      "Check your connection and try again.",
    );
    // Safari and Firefox word it differently; a plain bug is not a connection problem.
    expect(saveErrorText({ message: "TypeError: Load failed", code: "" })).toBe(
      "Check your connection and try again.",
    );
    expect(saveErrorText(new TypeError("NetworkError when attempting to fetch resource."))).toBe(
      "Check your connection and try again.",
    );
    expect(saveErrorText(new TypeError("x is undefined"))).toBe("x is undefined");
  });

  // fails_when=messages written for people (our SQL raises, our own Errors) are hidden too
  it("keeps messages that were written for people", () => {
    expect(saveErrorText({ message: "Amounts of bank rows can't change", code: "P0001" })).toBe(
      "Amounts of bank rows can't change",
    );
    expect(
      saveErrorText({
        message: "Enter your authenticator code first",
        code: "42501",
        hint: "mfa_required",
      }),
    ).toBe("Enter your authenticator code first");
    expect(saveErrorText(new Error("You are signed out. Sign in again."))).toBe(
      "You are signed out. Sign in again.",
    );
  });
});

describe("transaction mutations are scoped to one account", () => {
  it("field update filters on account and reference, and changes only that cached row", async () => {
    const { queryClient, wrapper, cached } = setup();
    const { result } = renderHook(
      () => useTransactionFieldMutation(queryClient, MONTH, "category", { errorMessage: "fail" }),
      { wrapper },
    );
    await act(() =>
      result.current.mutateAsync({
        tx: { account_uid: "a1", entry_reference: "r1" },
        value: "Health",
      }),
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]?.eq).toEqual({ account_uid: "a1", entry_reference: "r1" });
    expect(cached().map((r) => r.category)).toEqual(["Health", "Others"]);
  });

  // protects=each person's own amount; fails_when=only the names are saved, or the wrong row changes
  it("saves a split with everyone's amount, and changes only that cached row", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null });
    const { queryClient, wrapper, cached } = setup();
    const { result } = renderHook(() => useSplitMutation(queryClient, MONTH), { wrapper });
    const shares = [
      { person: "Sam", amount: 5 },
      { person: "Kim", amount: 3 },
    ];
    await act(() =>
      result.current.mutateAsync({
        tx: { account_uid: "a2", entry_reference: "r1" },
        split: { mine: 2, shares },
      }),
    );
    expect(rpc).toHaveBeenLastCalledWith("save_split", {
      p_account: "a2",
      p_ref: "r1",
      p_mine: 2,
      p_shares: shares,
    });
    expect(calls).toHaveLength(0);
    expect(cached().map((r) => r.owed_by)).toEqual([null, "Sam, Kim"]);
  });

  // protects=a refund shared with one person lowers what their payback must cover: the database
  // only takes it off when no amounts are saved on it; fails_when=it goes through save_split
  it("saves money in shared with one person on the payment itself", async () => {
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useSplitMutation(queryClient, MONTH), { wrapper });
    const tx = { account_uid: "a2", entry_reference: "r1", credit_debit_indicator: "CRDT" };
    rpc.mockClear();
    const save = (names: Array<string>) =>
      act(() =>
        result.current.mutateAsync({
          tx,
          split: { mine: 0, shares: names.map((person) => ({ person, amount: 5 })) },
        }),
      );
    await save(["Sam"]);
    expect(rpc).not.toHaveBeenCalled();
    expect(calls[0]?.update).toEqual({ personal_amount: 0, owed_by: "Sam" });
    rpc.mockResolvedValueOnce({ data: null, error: null });
    await save(["Sam", "Kim"]);
    expect(rpc).toHaveBeenLastCalledWith("save_split", expect.anything());
  });

  it("settles a bill nobody is named on as a whole", async () => {
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useSettleShareMutation(queryClient), { wrapper });
    settles.length = 0;
    await act(() =>
      result.current.mutateAsync({
        row: splitRow({ person: NO_NAME, person_key: "not assigned" }),
      }),
    );
    expect(settles).toEqual([
      { p_rows: [{ account_uid: "a1", entry_reference: "r1" }], p_settled: true },
    ]);
  });

  it("clears a split on the payment itself", async () => {
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useSplitMutation(queryClient, MONTH), { wrapper });
    await act(() =>
      result.current.mutateAsync({
        tx: { account_uid: "a2", entry_reference: "r1" },
        split: null,
      }),
    );
    expect(calls[0]?.eq).toEqual({ account_uid: "a2", entry_reference: "r1" });
    expect(calls[0]?.update).toEqual({ personal_amount: null, owed_by: null });
  });

  it("says a split needs a database update when the backend is older", async () => {
    const { toast } = await import("sonner");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "missing" } });
    const { queryClient, wrapper, cached } = setup();
    const split = renderHook(() => useSplitMutation(queryClient, MONTH), { wrapper }).result;
    const tx = { account_uid: "a2", entry_reference: "r1" };
    await act(() =>
      split.current
        .mutateAsync({ tx, split: { mine: 5, shares: [{ person: "Sam", amount: 5 }] } })
        .catch(() => {}),
    );
    const description = expect.stringMatching(/database update first/);
    expect(toast.error).toHaveBeenLastCalledWith("Couldn't save split", { description });
    expect(cached().map((r) => r.owed_by)).toEqual([null, null]);
    const share = renderHook(() => useSettleShareMutation(queryClient), { wrapper }).result;
    await act(() => share.current.mutateAsync({ row: splitRow() }).catch(() => {}));
    expect(toast.error).toHaveBeenLastCalledWith("Couldn't save", { description });
    rpc.mockReset();
    log.mockRestore();
  });

  // protects=part payments; fails_when=the amount isn't sent, or someone else's share changes too
  it("settles one person's share, in part or in full, and shows it at once", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useSettleShareMutation(queryClient), { wrapper });
    const anna = splitRow({ people: 2 });
    const ben = splitRow({ person: "Ben", person_key: "ben", people: 2 });
    queryClient.setQueryData(["splits"], [anna, ben]);
    const cache = () => queryClient.getQueryData<Array<SplitRow>>(["splits"])!;
    await act(() => result.current.mutateAsync({ row: anna, amount: 15 }));
    const args = { p_account: "a1", p_ref: "r1", p_person: "Anna" };
    expect(rpc).toHaveBeenLastCalledWith("settle_share", { ...args, p_amount: 15 });
    expect(cache()[0]).toMatchObject({ paid: 15, open: 5, open_eur: 5, by_hand: 15 });
    expect(cache()[1]).toEqual(ben);
    await act(() => result.current.mutateAsync({ row: cache()[0]! }));
    expect(rpc).toHaveBeenLastCalledWith("settle_share", args);
    expect(cache()[0]).toMatchObject({ paid: 20, open: 0, open_eur: 0, hand_payments: 2 });
    rpc.mockReset();
  });

  it("reopening gives back only what was settled by hand", async () => {
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useSettleSplitMutation(queryClient), { wrapper });
    const hand = { by_hand: 15, hand_payments: 1, reopen: true };
    queryClient.setQueryData(
      ["splits"],
      [
        splitRow({ ...hand, paid: 20, open: 0, open_eur: 0 }),
        // Paid by a payback only: stays paid.
        splitRow({ person: "Ben", person_key: "ben", paid: 20, open: 0, open_eur: 0 }),
        // An old bill, settled as a whole.
        splitRow({ entry_reference: "old", paid: 20, open: 0, open_eur: 0, reopen: true }),
      ],
    );
    const txs = ["r1", "old"].map((entry_reference) => ({ account_uid: "a1", entry_reference }));
    await act(() => result.current.mutateAsync({ txs, settled: false }));
    expect(
      queryClient.getQueryData<Array<SplitRow>>(["splits"])!.map((r) => [r.paid, r.open]),
    ).toEqual([
      [5, 15],
      [20, 0],
      [0, 20],
    ]);
  });

  // Polish 5 #2: the month In/Out header (and Spending, Cash flow) kept the old share until reload.
  // fails_when=a split save leaves the month totals or the per-category figures cached
  it("split save reloads the month totals that count my share", async () => {
    const { queryClient, wrapper } = setup();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useSplitMutation(queryClient, MONTH), { wrapper });
    await act(() =>
      result.current.mutateAsync({
        tx: { account_uid: "a1", entry_reference: "r1" },
        split: null,
      }),
    );
    const keys = invalidate.mock.calls.map(([f]) => f?.queryKey?.[0]);
    for (const k of ["income-vs-expenses", "spend-by-category", "cash-flow", "splits"])
      expect(keys).toContain(k);
  });

  // protects=the Settle button; fails_when=it saves the wrong row or the wrong state
  it("settling a split saves that row as settled, and unsettling reopens it", async () => {
    const { queryClient, wrapper } = setup();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useSettleSplitMutation(queryClient), { wrapper });
    const tx = { account_uid: "a2", entry_reference: "r1" };
    queryClient.setQueryData(["splits"], [splitRow(tx)]);
    await act(() => result.current.mutateAsync({ txs: [tx], settled: true }));
    expect(queryClient.getQueryData<Array<SplitRow>>(["splits"])?.[0]).toMatchObject({ open: 0 });
    await act(() => result.current.mutateAsync({ txs: [tx], settled: false }));
    expect(settles).toEqual([
      { p_rows: [tx], p_settled: true },
      { p_rows: [tx], p_settled: false },
    ]);
    expect(calls).toHaveLength(0);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["splits"] });
  });

  // protects=one refund never counted twice; fails_when="Settle all" is split into several
  // requests, and a payback from another device lands between them
  it("settles bills of several accounts, and more than 50, in one request", async () => {
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useSettleSplitMutation(queryClient), { wrapper });
    const txs = Array.from({ length: 120 }, (_, i) => ({
      account_uid: `a${i % 3}`,
      entry_reference: `r${i}`,
      creditor_name: "not sent",
    }));
    await act(() => result.current.mutateAsync({ txs, settled: true }));
    expect(settles).toHaveLength(1);
    expect(settles[0]!.p_rows).toEqual(
      txs.map(({ account_uid, entry_reference }) => ({ account_uid, entry_reference })),
    );
    expect(calls).toHaveLength(0);
  });

  // protects=settling on a backend without the migration; fails_when=the button stops working there
  it("saves the old way when the backend has no settle_splits", async () => {
    settleMissing = true;
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useSettleSplitMutation(queryClient), { wrapper });
    const tx = { account_uid: "a2", entry_reference: "r1" };
    await act(() => result.current.mutateAsync({ txs: [tx], settled: true }));
    expect(calls[0]?.eq).toEqual({ account_uid: "a2" });
    expect(calls[0]?.in).toEqual({ entry_reference: ["r1"] });
    // By hand, so no longer tied to a payment: undoing that payment leaves the bill alone.
    expect(calls[0]?.update).toEqual({
      owed_settled: true,
      settled_at: expect.any(String),
      settled_by_account: null,
      settled_by_ref: null,
    });
    await act(() => result.current.mutateAsync({ txs: [tx], settled: false }));
    expect(calls[1]?.update).toEqual({
      owed_settled: false,
      settled_at: null,
      settled_by_account: null,
      settled_by_ref: null,
    });
  });

  // protects=the refusal; fails_when=a refused list is saved the old way anyway
  it("does not save the old way when the database refuses the list", async () => {
    const { toast } = await import("sonner");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { queryClient, wrapper } = setup();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useSettleSplitMutation(queryClient), { wrapper });
    const tx = { account_uid: "a1", entry_reference: "r1" };
    queryClient.setQueryData(["splits"], [splitRow(tx)]);
    const message =
      "These splits changed since the page loaded. Check the new total and try again.";
    settleError = Object.assign(new Error(message), { code: "P0001" });
    await act(() => result.current.mutateAsync({ txs: [tx], settled: true }).catch(() => {}));
    expect(calls).toHaveLength(0);
    expect(queryClient.getQueryData(["splits"])).toEqual([splitRow(tx)]);
    expect(toast.error).toHaveBeenLastCalledWith("Couldn't save", { description: message });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["splits"] });
    log.mockRestore();
  });

  // H129: "Settle all" fired one mutation per bill and toasted before any finished; one failure
  // rolled back the others' optimistic state, and the toast showed even when saving failed.
  it("settles several bills in one mutation and announces only once saved", async () => {
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useSettleSplitMutation(queryClient), { wrapper });
    const a = { account_uid: "a1", entry_reference: "r1" };
    const b = { account_uid: "a1", entry_reference: "r2" };
    queryClient.setQueryData(["splits"], [splitRow(a), splitRow(b)]);
    const settled = () =>
      queryClient.getQueryData<Array<SplitRow>>(["splits"])!.map((r) => r.open === 0);
    const announce = vi.fn();

    settleError = new Error("boom");
    await act(() =>
      result.current.mutateAsync({ txs: [a, b], settled: true, announce }).catch(() => {}),
    );
    expect(announce).not.toHaveBeenCalled();
    expect(settled()).toEqual([false, false]);

    settleError = null;
    settles.length = 0;
    let release: () => void = () => {};
    updateGate = new Promise((r) => (release = r));
    act(() => result.current.mutate({ txs: [a, b], settled: true, announce }));
    await waitFor(() => expect(settled()).toEqual([true, true]));
    expect(announce).not.toHaveBeenCalled();
    release();
    await waitFor(() => expect(announce).toHaveBeenCalledTimes(1));
    // One request for both bills.
    expect(settles).toHaveLength(1);
  });

  it("bulk update sends one statement per account and changes only the chosen rows", async () => {
    const { queryClient, wrapper, cached } = setup();
    const { result } = renderHook(() => useBulkCategoryMutation(queryClient, MONTH, vi.fn()), {
      wrapper,
    });
    act(() =>
      result.current.mutate({
        txs: [
          { account_uid: "a1", entry_reference: "r1" },
          { account_uid: "a2", entry_reference: "r2" },
          { account_uid: "a2", entry_reference: "r3" },
        ],
        category: "Health",
      }),
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(calls).toHaveLength(2);
    const byAccount = Object.fromEntries(calls.map((c) => [c.eq["account_uid"] as string, c.in]));
    expect(byAccount).toEqual({
      a1: { entry_reference: ["r1"] },
      a2: { entry_reference: ["r2", "r3"] },
    });
    expect(cached().map((r) => r.category)).toEqual(["Health", "Others"]);
  });

  // protects=Select all on a busy month; fails_when=every reference goes in one `in (...)` URL,
  // which a proxy can refuse as too long
  it("bulk update sends references in batches of 50", async () => {
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useBulkCategoryMutation(queryClient, MONTH, vi.fn()), {
      wrapper,
    });
    const txs = Array.from({ length: 120 }, (_, i) => ({
      account_uid: "a1",
      entry_reference: `r${i}`,
    }));
    act(() => result.current.mutate({ txs, category: "Health" }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(calls.map((c) => c.in["entry_reference"]?.length)).toEqual([50, 50, 20]);
    expect(calls.flatMap((c) => c.in["entry_reference"])).toEqual(
      txs.map((t) => t.entry_reference),
    );
    expect(calls.every((c) => c.eq["account_uid"] === "a1")).toBe(true);
  });

  // fails_when=a bulk change fails part way and the list keeps showing the rows already changed
  it.each([
    ["category", (qc: QueryClient) => useBulkCategoryMutation(qc, MONTH, vi.fn())],
    ["delete", (qc: QueryClient) => useDeleteMutation(qc, vi.fn())],
  ] as const)("bulk %s that fails reloads the transactions", async (_name, hook) => {
    const { queryClient, wrapper } = setup();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    updateError = new Error("boom");
    const { result } = renderHook(() => hook(queryClient), { wrapper });
    const txs = [{ account_uid: "a1", entry_reference: "r1" }];
    act(() => result.current.mutate({ txs, category: "Health", deleted: true }));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["transactions"] });
  });

  // Regression: picking Transfer only changed the label, so the row stayed in spending.
  it("picking Transfer also marks the row as a transfer and takes it off the list", async () => {
    const { queryClient, wrapper, cached } = setup();
    const { result } = renderHook(
      () => useTransactionFieldMutation(queryClient, MONTH, "category", { errorMessage: "fail" }),
      { wrapper },
    );
    await act(() =>
      result.current.mutateAsync({
        tx: { account_uid: "a1", entry_reference: "r1" },
        value: "Transfer",
      }),
    );
    expect(calls[0]?.update).toEqual({
      category: "Transfer",
      category_source: "manual",
      flow_type: "transfer",
      flow_source: "user",
    });
    expect(cached().map((r) => r.account_uid)).toEqual(["a2"]);
  });

  it("picking another category leaves flow_type alone but refetches To review", async () => {
    const { queryClient, wrapper } = setup();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(
      () => useTransactionFieldMutation(queryClient, MONTH, "category", { errorMessage: "fail" }),
      { wrapper },
    );
    await act(() =>
      result.current.mutateAsync({
        tx: { account_uid: "a1", entry_reference: "r1" },
        value: "Health",
      }),
    );
    expect(calls[0]?.update).toEqual({ category: "Health", category_source: "manual" });
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["transfer-review"] }));
  });

  it("bulk: another category refetches To review", async () => {
    const { queryClient, wrapper } = setup();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useBulkCategoryMutation(queryClient, MONTH, vi.fn()), {
      wrapper,
    });
    act(() =>
      result.current.mutate({
        txs: [{ account_uid: "a2", entry_reference: "r1" }],
        category: "Health",
      }),
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["transfer-review"] });
  });

  it("bulk Transfer marks every chosen row as a transfer and takes them off the list", async () => {
    const { queryClient, wrapper, cached } = setup();
    const { result } = renderHook(() => useBulkCategoryMutation(queryClient, MONTH, vi.fn()), {
      wrapper,
    });
    act(() =>
      result.current.mutate({
        txs: [{ account_uid: "a2", entry_reference: "r1" }],
        category: "Transfer",
      }),
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(calls[0]?.update).toEqual({
      category: "Transfer",
      category_source: "manual",
      flow_type: "transfer",
      flow_source: "user",
    });
    expect(cached().map((r) => r.account_uid)).toEqual(["a1"]);
  });

  it("income: picking Transfer moves the row out of income and refetches the income list", async () => {
    const { queryClient, wrapper } = setup();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useIncomeCategoryMutation(queryClient), { wrapper });
    await act(() =>
      result.current.mutateAsync({
        tx: { account_uid: "a1", entry_reference: "r1" },
        category: "Transfer",
      }),
    );
    expect(calls[0]?.update).toEqual({
      category: "Transfer",
      category_source: "manual",
      flow_type: "transfer",
      flow_source: "user",
    });
    expect(calls[0]?.eq).toEqual({ account_uid: "a1", entry_reference: "r1" });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["income"] });
    // Polish 3 #5: the cash flow page reads the same rows.
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["cash-flow"] });
  });

  it("income: another category changes only the label", async () => {
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useIncomeCategoryMutation(queryClient), { wrapper });
    await act(() =>
      result.current.mutateAsync({
        tx: { account_uid: "a1", entry_reference: "r1" },
        category: "Income",
      }),
    );
    expect(calls[0]?.update).toEqual({ category: "Income", category_source: "manual" });
  });

  it("a manual row's new amount is written to that row only and the totals refetch", async () => {
    const { queryClient, wrapper } = setup();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useManualAmountMutation(queryClient), { wrapper });
    await act(() =>
      result.current.mutateAsync({ tx: { account_uid: "a2", entry_reference: "r1" }, amount: 40 }),
    );
    expect(calls[0]?.update).toEqual({ amount: 40 });
    expect(calls[0]?.eq).toEqual({ account_uid: "a2", entry_reference: "r1" });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["transactions"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["spend-by-category"] });
  });

  // Regression: lowering the amount below a split share was refused by the database.
  it("a new amount below the split share clears the split", async () => {
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useManualAmountMutation(queryClient), { wrapper });
    await act(() =>
      result.current.mutateAsync({
        tx: { account_uid: "a1", entry_reference: "r1", personal_amount: 30 },
        amount: 20,
      }),
    );
    expect(calls[0]?.update).toEqual({ amount: 20, personal_amount: null, owed_by: null });
    await act(() =>
      result.current.mutateAsync({
        tx: { account_uid: "a1", entry_reference: "r1", personal_amount: 10 },
        amount: 20,
      }),
    );
    expect(calls[1]?.update).toEqual({ amount: 20 });
  });

  it("soft delete stamps deleted_at per account and undo clears it", async () => {
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useDeleteMutation(queryClient, vi.fn()), { wrapper });
    act(() =>
      result.current.mutate({
        txs: [
          { account_uid: "a1", entry_reference: "r1" },
          { account_uid: "a2", entry_reference: "r1" },
        ],
        deleted: true,
      }),
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(calls).toHaveLength(2);
    expect(calls.map((c) => c.eq["account_uid"]).sort()).toEqual(["a1", "a2"]);
    expect(typeof (calls[0]!.update as { deleted_at: unknown }).deleted_at).toBe("string");

    calls.length = 0;
    act(() =>
      result.current.mutate({
        txs: [{ account_uid: "a1", entry_reference: "r1" }],
        deleted: false,
      }),
    );
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.update).toEqual({ deleted_at: null });
  });

  // H147: deleting refreshed only the list, so the month's In/Out header still counted the row.
  it("delete and undo refresh the In/Out header and other totals", async () => {
    const { queryClient, wrapper } = setup();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useDeleteMutation(queryClient, vi.fn()), { wrapper });
    const tx = { account_uid: "a1", entry_reference: "r1" };
    act(() => result.current.mutate({ txs: [tx], deleted: true }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["income-vs-expenses"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["cash-flow"] });

    invalidate.mockClear();
    await act(() => result.current.mutateAsync({ txs: [tx], deleted: false }));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["income-vs-expenses"] });
  });

  it("rename calls rename_merchant and refetches every month", async () => {
    rpc.mockResolvedValue({ data: 3, error: null });
    const { queryClient, wrapper } = setup();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useRenameMerchantMutation(queryClient), { wrapper });
    act(() =>
      result.current.mutate({
        tx: { account_uid: "a1", entry_reference: "r1" },
        name: "Wash machine",
      }),
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(rpc).toHaveBeenCalledWith("rename_merchant", {
      p_entry_reference: "r1",
      p_account_uid: "a1",
      p_name: "Wash machine",
      p_only_this: false,
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["transactions"] });
  });

  it("rename passes only this one through", async () => {
    rpc.mockResolvedValue({ data: 1, error: null });
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useRenameMerchantMutation(queryClient), { wrapper });
    act(() =>
      result.current.mutate({
        tx: { account_uid: "a1", entry_reference: "r1" },
        name: "X",
        onlyThis: true,
      }),
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(rpc).toHaveBeenCalledWith(
      "rename_merchant",
      expect.objectContaining({ p_only_this: true }),
    );
  });

  it("rename surfaces an rpc error", async () => {
    rpc.mockResolvedValue({ data: null, error: new Error("nope") });
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useRenameMerchantMutation(queryClient), { wrapper });
    act(() =>
      result.current.mutate({ tx: { account_uid: null, entry_reference: "r1" }, name: null }),
    );
    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});

describe("Splitwise share edits", () => {
  const share = (id: string): SplitwiseShare => ({
    id,
    booking_date: "2026-10-02",
    category: "Others",
    description: "Dinner",
    group_name: "Trip",
    currency: "EUR",
    amount: 10,
    amount_eur: 10,
  });

  it("writes the one share by id and shows the change at once", async () => {
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    queryClient.setQueryData(["splitwise-shares", MONTH], [share("s1"), share("s2")]);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useShareMutation(queryClient, MONTH), { wrapper });
    await act(() => result.current.mutateAsync({ id: "s2", patch: { category: "Dine Out" } }));
    expect(calls[0]?.update).toEqual({ category: "Dine Out" });
    expect(calls[0]?.eq).toEqual({ id: "s2" });
    const cached = queryClient.getQueryData<SplitwiseShare[]>(["splitwise-shares", MONTH])!;
    expect(cached.map((r) => r.category)).toEqual(["Others", "Dine Out"]);
  });
});

describe("Moving a transfer back to spend or income", () => {
  const transfer = (account_uid: string, entry_reference: string, dir: string): TransactionRow => ({
    ...row(account_uid, entry_reference),
    flow_type: "transfer",
    credit_debit_indicator: dir,
  });

  function setupTransfers() {
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    queryClient.setQueryData(
      ["transfers", MONTH],
      [transfer("a1", "r1", "DBIT"), transfer("a2", "r2", "CRDT")],
    );
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useFlowMutation(queryClient, MONTH), { wrapper });
    const cached = () => queryClient.getQueryData<TransactionRow[]>(["transfers", MONTH])!;
    return { result, cached };
  }

  it("writes spend for a debit on that one account and drops it from the transfers list", async () => {
    const { result, cached } = setupTransfers();
    await act(() => result.current.mutateAsync({ tx: transfer("a1", "r1", "DBIT") }));
    expect(calls[0]?.update).toEqual({ flow_type: "spend", flow_source: "user" });
    expect(calls[0]?.eq).toEqual({ account_uid: "a1", entry_reference: "r1" });
    expect(cached().map((r) => r.entry_reference)).toEqual(["r2"]);
  });

  it("writes income for a credit", async () => {
    const { result } = setupTransfers();
    await act(() => result.current.mutateAsync({ tx: transfer("a2", "r2", "CRDT") }));
    expect(calls[0]?.update).toEqual({ flow_type: "income", flow_source: "user" });
  });
});

// Regression: counting a transfer again left its "Transfer" label on a row that now counted as
// spend, and picking Transfer again did nothing (same category).
// H371: picking the category the AI set must claim it, or a rule or Apply to past still changes it.
describe("categoryPatch", () => {
  it("marks a picked category as yours", () => {
    expect(categoryPatch("Groceries")).toEqual({
      category: "Groceries",
      category_source: "manual",
    });
    expect(categoryPatch("Transfer")).toEqual({
      category: "Transfer",
      category_source: "manual",
      flow_type: "transfer",
      flow_source: "user",
    });
  });

  it("leaves the source alone when the category is cleared", () => {
    expect(categoryPatch(null)).toEqual({ category: null });
  });
});

describe("restorePatch", () => {
  it("clears the Transfer label so the next sync categorizes the row", () => {
    expect(restorePatch({ credit_debit_indicator: "DBIT", category: "Transfer" })).toEqual({
      flow_type: "spend",
      flow_source: "user",
      category: null,
      category_source: null,
    });
  });

  it("keeps any other category", () => {
    expect(restorePatch({ credit_debit_indicator: "CRDT", category: "Income" })).toEqual({
      flow_type: "income",
      flow_source: "user",
    });
  });
});

describe("auto-paired transfers", () => {
  function setupPair() {
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useResolvePairMutation(queryClient), { wrapper });
    return { result, invalidate };
  }

  // protects=Keep / Not a transfer reach the database and every list refreshes
  it("calls resolve_transfer_pair and refetches the flows and the pairs", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    const { result, invalidate } = setupPair();
    await act(() => result.current.mutateAsync({ pairId: "p1", keep: false }));
    expect(rpc).toHaveBeenCalledWith("resolve_transfer_pair", { p_pair: "p1", p_keep: false });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["transfers"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["transfer-pairs"] });
  });

  // protects=Keep on a pair the sync changed meanwhile: an error toast and a fresh list, no crash
  it("surfaces an rpc error and still refetches", async () => {
    rpc.mockResolvedValue({ data: null, error: new Error("pair is stale") });
    const { result, invalidate } = setupPair();
    await expect(
      act(() => result.current.mutateAsync({ pairId: "p1", keep: true })),
    ).rejects.toThrow("pair is stale");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["transfer-pairs"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["transfers"] });
  });
});

describe("settling a To review group", () => {
  const rr = (account_uid: string, ref: string, dir: string) => ({
    account_uid,
    entry_reference: ref,
    booking_date: "2026-10-02",
    category: "Transfer",
    creditor_name: "Revolut",
    merchant_key: "revolut",
    currency: "EUR",
    amount: 10,
    credit_debit_indicator: dir,
    flow_type: dir === "DBIT" ? "spend" : "income",
    flow_source: "default",
  });
  const group = (rows: ReturnType<typeof rr>[], name: string | null = "Revolut") => ({
    key: "revolut",
    name,
    rows,
    totals: [],
    direction: "mixed" as const,
  });
  function setupGroup() {
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    return renderHook(() => useReviewGroupMutation(queryClient), { wrapper }).result;
  }
  function setupGroupWithCache(rows: Array<ReturnType<typeof rr>>) {
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    queryClient.setQueryData(["transfer-review"], rows);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const result = renderHook(() => useReviewGroupMutation(queryClient), { wrapper }).result;
    return { result, queryClient };
  }

  // protects=answering a group feels instant: it leaves the list before the saves finish
  it("removes the answered group from the review list right away", async () => {
    const a = rr("a1", "r1", "DBIT");
    const other = rr("a1", "r9", "DBIT");
    const { result, queryClient } = setupGroupWithCache([a, other]);
    await act(() => result.current.mutateAsync({ group: group([a]), choice: "transfer" }));
    expect(queryClient.getQueryData(["transfer-review"])).toEqual([other]);
  });

  it("puts the group back when the save fails", async () => {
    insertError = new Error("denied");
    const a = rr("a1", "r1", "DBIT");
    const { result, queryClient } = setupGroupWithCache([a]);
    await expect(
      act(() => result.current.mutateAsync({ group: group([a]), choice: "count" })),
    ).rejects.toThrow("denied");
    expect(queryClient.getQueryData(["transfer-review"])).toEqual([a]);
  });

  it("transfer: marks every row as the user's transfer and adds a rule for the name", async () => {
    const result = setupGroup();
    await act(() =>
      result.current.mutateAsync({ group: group([rr("a1", "r1", "DBIT")]), choice: "transfer" }),
    );
    expect(calls[0]?.update).toEqual({ flow_type: "transfer", flow_source: "user" });
    expect(calls[0]?.eq).toEqual({ account_uid: "a1" });
    expect(calls[1]).toMatchObject({
      table: "category_rules",
      select: true,
      eq: { match_field: "creditor_name", match_text: "Revolut" },
    });
    expect(calls[2]?.insert).toEqual({
      user_id: "u1",
      match_field: "creditor_name",
      match_mode: "contains",
      match_text: "Revolut",
      set_category: null,
      set_flow_type: "transfer",
    });
  });

  // protects=a mixed group counts each row by its own direction, never a credit as spend
  it("count: debits become spend and credits income", async () => {
    const result = setupGroup();
    await act(() =>
      result.current.mutateAsync({
        group: group([rr("a1", "r1", "DBIT"), rr("a1", "r2", "CRDT")]),
        choice: "count",
      }),
    );
    expect(calls[0]).toMatchObject({
      update: { flow_type: "spend", flow_source: "user" },
      in: { entry_reference: ["r1"] },
    });
    expect(calls[1]).toMatchObject({
      update: { flow_type: "income", flow_source: "user" },
      in: { entry_reference: ["r2"] },
    });
    expect(calls[3]?.insert).toMatchObject({ set_flow_type: "spend" });
  });

  // protects=answering the same name twice changes its rule instead of piling up rules
  it("updates the name's existing flow rule instead of adding one", async () => {
    existingRule = [{ id: "rule1" }];
    const result = setupGroup();
    await act(() =>
      result.current.mutateAsync({ group: group([rr("a1", "r1", "DBIT")]), choice: "transfer" }),
    );
    expect(calls[2]).toMatchObject({
      table: "category_rules",
      update: { set_flow_type: "transfer" },
      eq: { id: "rule1" },
    });
    expect(calls.some((c) => c.insert)).toBe(false);
  });

  it("adds no rule when the rows have no name to match", async () => {
    const result = setupGroup();
    await act(() =>
      result.current.mutateAsync({ group: group([rr("a1", "r1", "DBIT")], null), choice: "count" }),
    );
    expect(calls.map((c) => c.table)).toEqual(["transactions"]);
  });

  // Polish pass 2 re-audit: rule text is capped at 200 in the database, so a longer bank name
  // would make the whole answer fail. The rows are still answered; only the rule is skipped.
  it("adds no rule for a name longer than a rule can hold", async () => {
    const result = setupGroup();
    await act(() =>
      result.current.mutateAsync({
        group: group([rr("a1", "r1", "DBIT")], "x".repeat(201)),
        choice: "count",
      }),
    );
    expect(calls.map((c) => c.table)).toEqual(["transactions"]);
  });

  // Polish pass 3 #5: the boundary itself, so ">" can't silently become ">=".
  it("still adds a rule for a name of exactly 200 characters", async () => {
    const result = setupGroup();
    await act(() =>
      result.current.mutateAsync({
        group: group([rr("a1", "r1", "DBIT")], "x".repeat(200)),
        choice: "count",
      }),
    );
    expect(calls.find((c) => c.insert)?.insert).toMatchObject({ match_text: "x".repeat(200) });
  });

  it("fails when signed out", async () => {
    getUser.mockResolvedValueOnce({ data: { user: null } });
    const result = setupGroup();
    await expect(
      act(() =>
        result.current.mutateAsync({ group: group([rr("a1", "r1", "DBIT")]), choice: "count" }),
      ),
    ).rejects.toThrow("signed out");
  });

  it("surfaces a rule insert error", async () => {
    insertError = new Error("denied");
    const result = setupGroup();
    await expect(
      act(() =>
        result.current.mutateAsync({ group: group([rr("a1", "r1", "DBIT")]), choice: "count" }),
      ),
    ).rejects.toThrow("denied");
  });
});

describe("payback answers", () => {
  const payment = {
    account_uid: "a1",
    entry_reference: "p1",
    booking_date: "2026-11-15",
    amount: 60,
    currency: "EUR",
    amount_eur: 60,
    payer: "ANNA ROSSI",
    linked_contact: null,
  };
  const result = { settled: ["b1"], settled_eur: 60, left_eur: 0, linked: true };

  it("a yes records the contact and remembers the payer, then refreshes the list and bills", async () => {
    const { queryClient, wrapper } = setup();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    rpc.mockResolvedValueOnce({ data: result, error: null });
    const { result: hook } = renderHook(() => useRecordPaybackMutation(queryClient), { wrapper });
    await expect(
      act(() => hook.current.mutateAsync({ payment, contact: "Anna" })),
    ).resolves.toEqual(result);
    expect(rpc).toHaveBeenLastCalledWith("record_payback", {
      p_account: "a1",
      p_ref: "p1",
      p_contact: "Anna",
      p_remember: true,
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["payback-candidates"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["splits"] });
  });

  // protects=bills picked for another payment are never older than the last save
  it.each([
    ["saved", null, false],
    ["refused", { message: "no" }, true],
  ])("a %s payback makes the bills out of date", async (_what, error, own) => {
    const { queryClient, wrapper } = setup();
    const mine = ["payback-bills", "a1|p1", "anna"];
    const other = ["payback-bills", "a1|p2", "anna"];
    for (const key of [mine, other]) queryClient.setQueryData(key, {});
    rpc.mockResolvedValueOnce({ data: { not_placed: 0, linked: true }, error });
    const { result: hook } = renderHook(() => useApplyPaybackMutation(queryClient), { wrapper });
    await act(() =>
      hook.current
        .mutateAsync({ payment, contact: "Anna", shares: [], announce: () => {} })
        .catch(() => {}),
    );
    expect(queryClient.getQueryState(other)?.isInvalidated).toBe(true);
    // Once saved, the database refuses to list bills for this payment.
    expect(queryClient.getQueryState(mine)?.isInvalidated).toBe(own);
  });

  // protects=an answered question can't be answered twice; fails_when=its row stays until the
  // refetch lands, clickable again
  it("an answered payment leaves the list at once, and a cold cache is fine", async () => {
    const { queryClient, wrapper } = setup();
    const other = { ...payment, entry_reference: "p2" };
    queryClient.setQueryData(["payback-candidates"], [payment, other]);
    rpc.mockResolvedValueOnce({ data: result, error: null });
    const { result: hook } = renderHook(() => useRecordPaybackMutation(queryClient), { wrapper });
    await act(() => hook.current.mutateAsync({ payment, contact: "Anna" }));
    expect(queryClient.getQueryData(["payback-candidates"])).toEqual([other]);
    // Nothing cached yet (the list never loaded): nothing to remove, no crash.
    const cold = setup();
    rpc.mockResolvedValueOnce({ data: result, error: null });
    const { result: coldHook } = renderHook(() => useRecordPaybackMutation(cold.queryClient), {
      wrapper: cold.wrapper,
    });
    await act(() => coldHook.current.mutateAsync({ payment, contact: "Anna" }));
    expect(cold.queryClient.getQueryData(["payback-candidates"])).toBeUndefined();
  });

  // protects=the toast and its Undo after leaving the page mid-save; fails_when=the result is
  // announced from a per-call callback, which React Query skips once the page has unmounted
  it("announces the result even if the page closed while it saved", async () => {
    const { queryClient, wrapper } = setup();
    let answer: (v: unknown) => void = () => {};
    rpc.mockReturnValueOnce(new Promise((r) => (answer = r)));
    const announce = vi.fn();
    const { result: hook, unmount } = renderHook(() => useRecordPaybackMutation(queryClient), {
      wrapper,
    });
    act(() => hook.current.mutate({ payment, contact: "Anna", announce }));
    unmount();
    answer({ data: result, error: null });
    await waitFor(() => expect(announce).toHaveBeenCalledWith(result));
  });

  it("'not a payback' sends an empty contact", async () => {
    const { queryClient, wrapper } = setup();
    rpc.mockResolvedValueOnce({ data: { ...result, settled: [], linked: false }, error: null });
    const { result: hook } = renderHook(() => useRecordPaybackMutation(queryClient), { wrapper });
    await act(() => hook.current.mutateAsync({ payment, contact: "" }));
    expect(rpc).toHaveBeenLastCalledWith(
      "record_payback",
      expect.objectContaining({ p_contact: "" }),
    );
  });

  it("a refused answer says it couldn't save and still refreshes the list", async () => {
    const { toast } = await import("sonner");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { queryClient, wrapper } = setup();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const err = Object.assign(new Error("Payment already checked"), { code: "P0001" });
    rpc.mockResolvedValueOnce({ data: null, error: err });
    const { result: hook } = renderHook(() => useRecordPaybackMutation(queryClient), { wrapper });
    await act(() => hook.current.mutateAsync({ payment, contact: "Anna" }).catch(() => {}));
    expect(toast.error).toHaveBeenLastCalledWith("Couldn't save", expect.anything());
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["payback-candidates"] });
    log.mockRestore();
  });

  // protects=settling by hand and an answer never run at once, so a refund is not counted twice
  // (#152); fails_when=the answer is sent while a hand settle is still being saved
  it("an answer or an undo waits for a bill being settled by hand", async () => {
    const { queryClient, wrapper } = setup();
    const { result: hooks } = renderHook(
      () => ({
        settle: useSettleSplitMutation(queryClient),
        record: useRecordPaybackMutation(queryClient),
        undo: useUndoPaybackMutation(queryClient),
      }),
      { wrapper },
    );
    const bill = { account_uid: "a1", entry_reference: "b1" };
    const answers: Array<[string, () => void]> = [
      ["record_payback", () => hooks.current.record.mutate({ payment, contact: "Anna" })],
      ["undo_payback", () => hooks.current.undo.mutate({ payment, forget: false })],
    ];
    for (const [name, answer] of answers) {
      let release: () => void = () => {};
      updateGate = new Promise((r) => (release = r));
      settles.length = 0;
      rpc.mockClear();
      rpc.mockResolvedValueOnce({ data: result, error: null });
      act(() => hooks.current.settle.mutate({ txs: [bill], settled: true }));
      await waitFor(() => expect(settles).toHaveLength(1));
      act(() => answer());
      await act(() => new Promise((r) => setTimeout(r, 20)));
      expect(rpc).not.toHaveBeenCalled();
      release();
      await waitFor(() => expect(rpc).toHaveBeenCalledWith(name, expect.anything()));
    }
    updateGate = null;
  });

  // protects=a queued settle keeps its look; fails_when=the first save reloads the list before
  // the second is sent, and its bill flips back to open for a moment
  it("reloads the bills only after the last queued settle", async () => {
    const { queryClient, wrapper } = setup();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { result: hook } = renderHook(() => useSettleSplitMutation(queryClient), { wrapper });
    const reloads = () => invalidate.mock.calls.length;
    const gates: Array<() => void> = [];
    const hold = () => (updateGate = new Promise((r) => gates.push(r)));
    settles.length = 0;
    hold();
    act(() =>
      hook.current.mutate({ txs: [{ account_uid: "a1", entry_reference: "b1" }], settled: true }),
    );
    await waitFor(() => expect(settles).toHaveLength(1));
    hold();
    act(() =>
      hook.current.mutate({ txs: [{ account_uid: "a1", entry_reference: "b2" }], settled: true }),
    );
    await act(async () => gates[0]?.());
    await waitFor(() => expect(settles).toHaveLength(2));
    expect(reloads()).toBe(0);
    await act(async () => gates[1]?.());
    await waitFor(() => expect(reloads()).toBe(1));
    updateGate = null;
  });

  it("undo sends whether to forget the payer, and says so when it fails", async () => {
    const { toast } = await import("sonner");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { queryClient, wrapper } = setup();
    const { result: hook } = renderHook(() => useUndoPaybackMutation(queryClient), { wrapper });
    rpc.mockResolvedValueOnce({ data: { reopened: 1 }, error: null });
    await act(() => hook.current.mutateAsync({ payment, forget: true }));
    expect(rpc).toHaveBeenLastCalledWith("undo_payback", {
      p_account: "a1",
      p_ref: "p1",
      p_forget: true,
    });
    rpc.mockResolvedValueOnce({ data: null, error: new Error("Payment not found") });
    await act(() => hook.current.mutateAsync({ payment, forget: false }).catch(() => {}));
    expect(toast.error).toHaveBeenLastCalledWith("Couldn't undo", expect.anything());
    log.mockRestore();
  });
});
