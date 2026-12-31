import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { summarizeBalances } from "@/lib/import/splitwise-balances";
import { debtorsFrom, namesWithoutRate } from "@/lib/payback";
import { fetchSplits, peopleFrom } from "@/lib/splits";
import { useSplitwiseBalances } from "@/lib/use-splitwise-balances";

/** Who owes you money, biggest debt first, from your own splits and Splitwise. */
export function useDebtors() {
  const { balances, rates, rows, rate } = useSplitwiseBalances();
  const splits = useQuery({ queryKey: ["splits"], queryFn: fetchSplits, staleTime: 60_000 });
  const debtors = useMemo(
    () => debtorsFrom(peopleFrom(splits.data ?? []), summarizeBalances(rows, rate), rate),
    [splits.data, rows, rate],
  );
  const withoutRate = useMemo(
    () => namesWithoutRate(summarizeBalances(rows, rate), rate),
    [rows, rate],
  );
  return {
    debtors,
    /** Owe you on Splitwise in a currency with no euro rate, so no amount can be shown. */
    withoutRate,
    // Half the data would name the wrong people, so the list counts only once all of it is here.
    ready: splits.isSuccess && balances.isSuccess && rates.isSuccess,
    failed: splits.isError || balances.isError || rates.isError,
  };
}
