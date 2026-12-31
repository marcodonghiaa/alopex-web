import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { SplitwisePanel } from "@/components/import/splitwise-panel";
import { IMPORT_KEY, undoSplitwiseImport, type RpcClient } from "@/lib/import/splitwise-commit";
import type { ImportDone } from "@/components/import/splitwise-review";
import {
  browserStorage,
  clearLastImport,
  loadLastImport,
  refreshKeys,
  saveLastImport,
  type LastImport,
} from "@/lib/import/last-import";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { BalancesView } from "@/components/splitwise/balances-view";
import { summarizeBalances } from "@/lib/import/splitwise-balances";
import { importedMessage } from "@/lib/import/splitwise-format";
import { useSplitwiseBalances } from "@/lib/use-splitwise-balances";
import { OwedView } from "@/components/splitwise/owed-view";
import { LastImportRow } from "@/components/splitwise/last-import-row";
import {
  useRecordPaybackMutation,
  useSettleShareMutation,
  useSettleSplitMutation,
  useUndoPaybackMutation,
} from "@/components/transactions/mutations";
import { MoneyToPlaceCards } from "@/components/splitwise/money-to-place";
import { fetchMoneyToPlace, UNPLACED_KEY } from "@/lib/not-placed";
import { PaymentsToCheck } from "@/components/splitwise/payments-to-check";
import {
  debtorsFrom,
  fetchPaybackCandidates,
  dismissMessage,
  namesWithoutRate,
  paybackMessage,
  suggestPaybacks,
  withoutToLink,
  type Debtor,
  type PaybackCandidate,
  type PaybackSuggestion,
} from "@/lib/payback";
import { txId, type TxKey } from "@/lib/transactions";
import { toast } from "sonner";
import {
  fetchSplits,
  handPayments,
  money,
  netOwed,
  NO_NAME,
  peopleFrom,
  type SplitRow,
} from "@/lib/splits";
import { HeadlineFigure } from "@/components/headline-figure";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { GroupedList, SectionTitle } from "@/components/ui/grouped-list";
import { Skeleton } from "@/components/ui/skeleton";
import { SyncSetup } from "@/components/splitwise/sync-setup";
import { balancesSource } from "@/lib/splitwise-sync";
import { useSplitwiseConnection, useToLinkMatches } from "@/lib/use-splitwise-sync";
import { ToLink } from "@/components/splitwise/to-link";

export const Route = createFileRoute("/_authenticated/splitwise")({
  head: () => ({
    meta: [
      { title: "Who owes you — Alopex" },
      {
        name: "description",
        content: "Who owes you, from your Splitwise groups and the bills you split.",
      },
      { property: "og:title", content: "Who owes you — Alopex" },
      {
        property: "og:description",
        content: "Who owes you, from your Splitwise groups and the bills you split.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SplitwisePage,
});

function SplitwisePage() {
  const { balances, rates, rows, rate } = useSplitwiseBalances();
  const groups = useMemo(() => summarizeBalances(rows, rate), [rows, rate]);
  const [importing, setImporting] = useState(false);
  const writing = useIsMutating({ mutationKey: IMPORT_KEY }) > 0;
  const queryClient = useQueryClient();
  const splits = useQuery({ queryKey: ["splits"], queryFn: fetchSplits, staleTime: 60_000 });
  const settle = useSettleSplitMutation(queryClient);
  const settleShare = useSettleShareMutation(queryClient);
  const connection = useSplitwiseConnection().data;
  const connected = connection?.connected === true;
  const source = balancesSource(connection, groups.length > 0);
  // Recent incoming payments to match to who owes you. On a database without the payback
  // functions yet this fails: the page works as before, only without the questions.
  const candidates = useQuery({
    queryKey: ["payback-candidates"],
    queryFn: fetchPaybackCandidates,
    staleTime: 60_000,
    retry: false,
  });
  // Money people paid back that lowered no debt yet.
  const toPlace = useQuery({
    queryKey: UNPLACED_KEY,
    queryFn: fetchMoneyToPlace,
    staleTime: 60_000,
    retry: false,
  });
  // The payments To link asks about are left out of the questions: one payment, one question.
  const toLink = useToLinkMatches();
  const record = useRecordPaybackMutation(queryClient);
  const undoPayback = useUndoPaybackMutation(queryClient);

  // The last Splitwise import, kept in this browser so it can be undone after looking at the page.
  const [userId, setUserId] = useState<string | null>(null);
  const [last, setLast] = useState<LastImport | null>(null);
  useEffect(() => {
    void supabase.auth.getUser().then(({ data }) => {
      const id = data.user?.id ?? null;
      setUserId(id);
      setLast(id ? loadLastImport(browserStorage(), id, "splitwise") : null);
    });
  }, []);

  const undo = useMutation({
    mutationFn: (batchId: string) => undoSplitwiseImport(supabase as unknown as RpcClient, batchId),
    onSuccess: ({ shares }, batchId) => {
      // Only forget the stored import when it is the one undone; a newer one keeps its Undo.
      setLast((current) => {
        if (current?.batchId !== batchId) return current;
        if (userId) clearLastImport(browserStorage(), userId, "splitwise");
        return null;
      });
      toast.success(
        shares === 1
          ? "Import undone: 1 expense removed"
          : `Import undone: ${shares} expenses removed`,
      );
      for (const queryKey of refreshKeys("splitwise"))
        void queryClient.invalidateQueries({ queryKey });
    },
    onError: (err) => toast.error(`Undo failed: ${err.message}`),
  });
  const undoBatch = (batchId: string) => {
    if (!undo.isPending) undo.mutate(batchId);
  };

  const onImported = (done: ImportDone) => {
    const entry = { batchId: done.batchId, count: done.shares };
    if (userId) saveLastImport(browserStorage(), userId, "splitwise", entry);
    setLast(entry);
    setImporting(false);
    toast.success(importedMessage(done), {
      duration: 10_000,
      action: { label: "Undo", onClick: () => undoBatch(done.batchId) },
    });
    if (done.balancesError) {
      toast.error(
        `The friends' balances were not saved (${done.balancesError}). Import again to retry.`,
      );
    }
  };

  const people = useMemo(() => peopleFrom(splits.data ?? []), [splits.data]);
  const totals = useMemo(() => {
    let owedToYou = 0;
    let youOwe = 0;
    for (const p of people) {
      if (p.open > 0) owedToYou += p.open;
      else youOwe -= p.open;
    }
    let missingRate = false;
    for (const g of groups) {
      const r2e = rate(g.currency);
      if (r2e === null) missingRate = true;
      // Saved before per-person amounts: my net in the group is all that's known.
      const amounts = g.stale ? [{ owesYou: g.myBalance > 0, balance: g.myBalance }] : g.people;
      for (const p of amounts) {
        const value = Math.abs(p.balance) * (r2e ?? 0);
        if (p.owesYou) owedToYou += value;
        else youOwe += value;
      }
    }
    return { owedToYou, youOwe, missingRate };
  }, [groups, rate, people]);

  const net = netOwed(totals.owedToYou, totals.youOwe);

  const debtors = useMemo(() => debtorsFrom(people, groups, rate), [people, groups, rate]);
  // Asked only once debts (with their euro rates) and payments are in: a half-loaded list would
  // guess wrong.
  const ready =
    splits.isSuccess &&
    balances.isSuccess &&
    rates.isSuccess &&
    candidates.isSuccess &&
    toLink.settled;
  const payments = useMemo(
    () =>
      withoutToLink(
        candidates.data ?? [],
        [...toLink.suggestions.values()].map((s) => s.tx),
      ),
    [candidates.data, toLink.suggestions],
  );
  const suggestions = useMemo(
    () => (ready ? suggestPaybacks(payments, debtors, namesWithoutRate(groups, rate)) : []),
    [ready, payments, debtors, groups, rate],
  );
  // Without exchange rates nothing is asked. Said only when a payment is waiting for an answer.
  const [retryingRates, setRetryingRates] = useState(false);
  const retryRates = () => {
    if (retryingRates) return;
    setRetryingRates(true);
    void rates.refetch().finally(() => setRetryingRates(false));
  };
  const ratesFailed =
    (rates.isError || retryingRates) &&
    candidates.isSuccess &&
    toLink.settled &&
    payments.length > 0;
  // The questions sit above the lists: the lists wait for them, so nothing moves under a tap.
  // (Rates load only after the balances: if those fail, rates never come and nothing is asked.)
  // A retry of the rates keeps the lists on screen.
  const asking =
    candidates.isPending ||
    toPlace.isPending ||
    !toLink.settled ||
    (rates.isPending && !balances.isError && !retryingRates);
  const busy = record.isPending && record.variables ? txId(record.variables.payment) : null;

  // Two clicks before the screen draws again would both answer, and the second one fail.
  const answering = useRef(false);
  const answer = (vars: Parameters<typeof record.mutate>[0]) => {
    if (record.isPending || answering.current) return;
    answering.current = true;
    record.mutate(vars, {
      onSettled: () => {
        answering.current = false;
      },
    });
  };
  const confirmPayback = (payment: PaybackCandidate, debtor: Debtor) => {
    answer({
      payment,
      contact: debtor.name,
      announce: (result) =>
        toast.success(
          paybackMessage(debtor.name, result, debtor.splitwiseOnly, (v) => money(v, "EUR")),
          {
            duration: 10_000,
            action: {
              label: "Undo",
              onClick: () => undoPayback.mutate({ payment, forget: result.linked }),
            },
          },
        ),
    });
  };
  const dismissPayback = (payment: PaybackCandidate, s: PaybackSuggestion) => {
    answer({
      payment,
      contact: "",
      announce: () =>
        toast.success(dismissMessage(s.debtor.name, s.reason === "linked"), {
          // Its only Undo: give it the same time as the Yes toast.
          duration: 10_000,
          action: {
            label: "Undo",
            onClick: () => undoPayback.mutate({ payment, forget: false }),
          },
        }),
    });
  };

  // Undo opens the bills again, which removes everything settled by hand on them. So it is offered
  // only when that is just what was settled now (`payments` of them), and checked again on the tap.
  const settledToast = (message: string, bills: Array<TxKey>, payments: number) => {
    const onlyThis = () =>
      handPayments(queryClient.getQueryData<Array<SplitRow>>(["splits"]) ?? [], bills).count <=
      payments;
    const undoSettle = () => {
      if (onlyThis()) settle.mutate({ txs: bills, settled: false });
      else
        toast.error("More was settled on this bill since then", {
          description: "Use Reopen bill: it says what else that removes.",
        });
    };
    toast.success(message, {
      duration: 10_000,
      ...(onlyThis() && { action: { label: "Undo", onClick: undoSettle } }),
    });
  };
  const settleOne = (row: SplitRow, amount?: number) =>
    settleShare.mutate({
      row,
      ...(amount !== undefined && { amount }),
      announce: () =>
        settledToast(
          `Settled ${money(amount ?? row.open, row.currency)}${row.person === NO_NAME ? "" : ` with ${row.person}`}`,
          [row],
          1,
        ),
    });
  const settleAll = (name: string, rows: Array<SplitRow>) =>
    settle.mutate({
      txs: rows,
      settled: true,
      announce: () => settledToast(`Settled ${rows.length} bills with ${name}`, rows, rows.length),
    });

  const loading = (label: string) => (
    <Skeleton role="status" aria-label={label} aria-hidden={false} className="h-24" />
  );

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-8 md:py-12">
      {/* The net first; the two rows below explain it. */}
      <h1 className="sr-only">Who owes you</h1>
      <section aria-label="Net balance" className="mb-6">
        {splits.isPending || balances.isPending ? (
          <Skeleton
            role="status"
            aria-label="Loading balances"
            aria-hidden={false}
            className="h-24 w-64"
          />
        ) : (
          <>
            <p className="text-[0.9375rem] text-muted-foreground">{net.label}</p>
            <div className="mt-1">
              <HeadlineFigure value={net.amount} currency="EUR" />
            </div>
          </>
        )}
      </section>

      <GroupedList>
        <dl className="divide-y divide-hairline">
          <div className="flex min-h-11 items-baseline justify-between gap-3 px-4 py-3 sm:px-5">
            <dt className="text-[0.9375rem]">Owed to you</dt>
            <dd className="font-figure text-[0.9375rem]">{money(totals.owedToYou, "EUR")}</dd>
          </div>
          <div className="flex min-h-11 items-baseline justify-between gap-3 px-4 py-3 sm:px-5">
            <dt className="text-[0.9375rem]">You owe</dt>
            <dd className="font-figure text-[0.9375rem]">{money(totals.youOwe, "EUR")}</dd>
          </div>
        </dl>
      </GroupedList>
      {totals.missingRate && (
        <p className="mt-2 px-1 text-xs text-muted-foreground">
          Some Splitwise amounts are left out: no exchange rate for their currency yet.
        </p>
      )}

      <ToLink connected={connected} matches={toLink} />
      {ratesFailed && (
        <div className="mt-8">
          {rates.error && (
            <Alert>
              Couldn't load your payback questions. The exchange rates failed: {rates.error.message}
            </Alert>
          )}
          <Button
            variant="quiet"
            // aria-disabled, not disabled: a disabled button drops keyboard focus to the page body.
            aria-disabled={retryingRates || undefined}
            className="mt-2 border border-rule aria-disabled:pointer-events-none aria-disabled:opacity-50"
            onClick={retryRates}
          >
            {retryingRates ? (
              <>
                <Loader2 className="size-4 animate-spin" /> Trying…
              </>
            ) : (
              "Try again"
            )}
          </Button>
        </div>
      )}
      <PaymentsToCheck
        suggestions={suggestions}
        debtors={debtors}
        busy={busy}
        onConfirm={confirmPayback}
        onDismiss={dismissPayback}
        afterLast="split-bills"
      />
      {toPlace.isError && (
        <Alert className="mt-8">
          Couldn't load your money to place. Everything else on this page still works.
        </Alert>
      )}
      <MoneyToPlaceCards
        // After a failed read the old cards may already be answered.
        items={toPlace.isError ? [] : (toPlace.data ?? [])}
        afterLast="split-bills"
      />

      <SectionTitle id="split-bills" focusable className="mt-8">
        Split bills · from your transactions
      </SectionTitle>
      {splits.isError ? (
        <Alert>Couldn't load your splits: {splits.error.message}</Alert>
      ) : splits.isPending || asking ? (
        loading("Loading split bills")
      ) : (
        <OwedView
          rows={splits.data}
          onSettle={settleOne}
          onReopen={(row) => settle.mutate({ txs: [row], settled: false })}
          onSettleAll={settleAll}
        />
      )}

      <SectionTitle className="mt-8">Splitwise groups{source ? ` · ${source}` : ""}</SectionTitle>
      {balances.isError ? (
        <Alert>Couldn't load Splitwise balances: {balances.error.message}</Alert>
      ) : balances.isPending || asking ? (
        loading("Loading Splitwise groups")
      ) : (
        <BalancesView groups={groups} connected={connected} />
      )}
      {/* Setup after the balances: quiet rows, like Connect a bank on Accounts. */}
      {!asking && <SyncSetup onImportFile={() => setImporting(true)} />}
      {last && (
        <LastImportRow
          count={last.count}
          pending={undo.isPending}
          onUndo={() => undoBatch(last.batchId)}
        />
      )}

      <Dialog open={importing} onOpenChange={(open) => writing || setImporting(open)}>
        <DialogContent className="left-0 top-0 block h-dvh max-h-dvh w-screen overflow-y-auto max-w-none translate-x-0 translate-y-0 rounded-none border-0 p-0 sm:rounded-none">
          <div className="mx-auto max-w-lg px-4 pt-6 pb-16 sm:pt-12">
            <DialogTitle className="sr-only">Import from Splitwise</DialogTitle>
            <DialogDescription className="sr-only">
              Your share of each expense counts as spending, and everyone's balance is saved.
            </DialogDescription>
            <SplitwisePanel onDone={onImported} />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
