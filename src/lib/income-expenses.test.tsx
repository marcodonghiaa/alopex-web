import { describe, expect, it, vi } from "vitest";

const result = vi.hoisted(() => ({
  current: { data: null as unknown, error: null as unknown },
}));
vi.mock("@/integrations/supabase/client", () => {
  const q: Record<string, unknown> = {};
  for (const m of ["from", "select", "eq"]) q[m] = () => q;
  q["maybeSingle"] = () => Promise.resolve(result.current);
  return { supabase: q };
});

import { fetchIncomeExpenses, netAfterSpending } from "./income-expenses";

// protects=Income and Reports show the same net, and an empty month shows no net;
// fails_when=a month with no row reads as "+€0.00"
describe("netAfterSpending", () => {
  it("is income minus spending", () => {
    expect(netAfterSpending({ income_eur: 2450, expenses_eur: 1382.34 })).toBeCloseTo(1067.66);
    expect(netAfterSpending({ income_eur: null, expenses_eur: 20 })).toBe(-20);
  });
  it("is null for a month with nothing recorded", () => {
    expect(netAfterSpending(null)).toBeNull();
    expect(netAfterSpending(undefined)).toBeNull();
  });
});

describe("fetchIncomeExpenses", () => {
  it("returns the month's row", async () => {
    result.current = { data: { income_eur: 1, expenses_eur: 2 }, error: null };
    await expect(fetchIncomeExpenses("2026-11-01")).resolves.toEqual({
      income_eur: 1,
      expenses_eur: 2,
    });
  });
  it("throws the database error", async () => {
    result.current = { data: null, error: new Error("boom") };
    await expect(fetchIncomeExpenses("2026-11-01")).rejects.toThrow("boom");
  });
});

// Batch-A follow-up: the imported-months read failing must not hide a real month's net.
// fails_when=a failed imported-months read hides the net, or the net shows while it's still loading
describe("useMonthNet", () => {
  it("keeps the net when the imported months can't be read", async () => {
    const { renderHook, waitFor } = await import("@testing-library/react");
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
    const cashFlow = await import("@/lib/cash-flow");
    vi.spyOn(cashFlow, "fetchImportedSpend").mockRejectedValue(new Error("offline"));
    result.current = { data: { income_eur: 100, expenses_eur: 40 }, error: null };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { useMonthNet } = await import("./income-expenses");
    const { result: hook } = renderHook(() => useMonthNet("2026-11-01"), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    expect(hook.current).toMatchObject({ isPending: true, net: null });
    await waitFor(() => expect(hook.current.isPending).toBe(false));
    expect(hook.current).toMatchObject({ net: 60, importedOnly: false });
  });
});
