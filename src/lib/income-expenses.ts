import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { fetchImportedSpend, importedOnlyMonths } from "@/lib/cash-flow";

/** A month's row of v_income_vs_expenses_monthly; null when nothing was recorded that month. */
export interface IncomeExpenseRow {
  income_eur: number | null;
  expenses_eur: number | null;
}

/** One month's income and spending, the source of Reports' and Income's net lines. */
export async function fetchIncomeExpenses(monthISO: string): Promise<IncomeExpenseRow | null> {
  const { data, error } = await supabase
    .from("v_income_vs_expenses_monthly")
    .select("income_eur,expenses_eur")
    .eq("month", monthISO)
    .maybeSingle();
  if (error) throw error;
  return data as IncomeExpenseRow | null;
}

/** Shared cache key, so Reports and Income ask once per month. */
export const incomeExpensesKey = (monthISO: string) => ["reports-income-expenses", monthISO];

/** Income minus spending; null for a month with no row (nothing recorded is not a net of zero). */
export const netAfterSpending = (row: IncomeExpenseRow | null | undefined): number | null =>
  row ? (row.income_eur ?? 0) - (row.expenses_eur ?? 0) : null;

/**
 * A month's net after spending for Reports and Income. `importedOnly`: the month has only imported
 * spending totals (no bank data, no income), so its net is left out (null) instead of reading as
 * money taken from savings, as Cash flow does. Shares Cash flow's cached list of imported months.
 */
export function useMonthNet(monthISO: string) {
  const flow = useQuery({
    queryKey: incomeExpensesKey(monthISO),
    queryFn: () => fetchIncomeExpenses(monthISO),
  });
  const imported = useQuery({
    queryKey: ["cash-flow", "imported"],
    queryFn: () => fetchImportedSpend(supabase),
  });
  const row = flow.data;
  // Failed to read the imported months: the net shows as before rather than not at all.
  const importedOnly =
    row != null &&
    imported.data != null &&
    importedOnlyMonths(
      [{ ...row, month: monthISO }],
      imported.data.history,
      imported.data.bankSpend,
    ).has(monthISO);
  return {
    // Held back until the imported months are known, so such a month never flashes as a loss.
    net: importedOnly || imported.isPending ? null : netAfterSpending(row),
    importedOnly,
    isPending: flow.isPending || imported.isPending,
    /** The month's income and spending read, for a page's "couldn't load" alert. */
    query: flow,
  };
}
