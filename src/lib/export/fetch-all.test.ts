import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  currenciesIn,
  ExportError,
  fetchAllRows,
  fetchAllTables,
  PAGE_SIZE,
  type PageFetcher,
} from "./fetch-all";
import { EXPORT_TABLES } from "./tables";

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ i }));

// A server holding `total` rows that never returns more than `cap` per request.
function server(total: number, cap = PAGE_SIZE): PageFetcher & ReturnType<typeof vi.fn> {
  return vi.fn(async (from: number, to: number) => ({
    data: rows(total).slice(from, Math.min(to + 1, from + cap)),
    error: null,
    count: total,
  }));
}

// protects=no table is ever exported short; fails_when=paging stops early or ignores the row count
describe("fetchAllRows", () => {
  it.each([0, 1, 999, 1000, 1001, 2500])("returns all %i rows", async (n) => {
    const fetchPage = server(n);
    const got = await fetchAllRows("t", fetchPage);
    expect(got).toHaveLength(n);
    expect(got.map((r) => r["i"])).toEqual(rows(n).map((r) => r.i));
  });

  it("asks for consecutive 1000-row windows", async () => {
    const fetchPage = server(2500);
    await fetchAllRows("t", fetchPage);
    expect(fetchPage.mock.calls).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
  });

  it("keeps going when the server caps pages below 1000", async () => {
    const got = await fetchAllRows("t", server(450, 100));
    expect(got).toHaveLength(450);
  });

  it("reports progress after each page", async () => {
    const onProgress = vi.fn();
    await fetchAllRows("t", server(1500), onProgress);
    expect(onProgress.mock.calls).toEqual([
      ["t", 1000, 1500],
      ["t", 1500, 1500],
    ]);
  });

  it("fails naming the table when a page errors mid-way", async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ data: rows(1000), error: null, count: 1500 })
      .mockResolvedValueOnce({ data: null, error: { message: "boom" }, count: null });
    const err = await fetchAllRows("transactions", fetchPage).catch((e) => e);
    expect(err).toBeInstanceOf(ExportError);
    expect(err).toMatchObject({ table: "transactions", message: "boom" });
  });

  it("fails instead of returning fewer rows than the table counted", async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ data: rows(1000), error: null, count: 1500 })
      .mockResolvedValueOnce({ data: [], error: null, count: 1500 });
    await expect(fetchAllRows("t", fetchPage)).rejects.toThrow(/fewer rows/);
  });

  it("fails when the server gives no count", async () => {
    const fetchPage = vi.fn().mockResolvedValue({ data: rows(3), error: null, count: null });
    await expect(fetchAllRows("t", fetchPage)).rejects.toThrow(/row count/);
  });
});

// protects=the export carries the exchange rates the user's own rows need, and no others;
// fails_when=a currency column is missed, or USD (crypto prices never name it) is dropped
describe("currenciesIn", () => {
  it("collects every currency column once, without EUR or empty values", () => {
    expect(
      currenciesIn({
        accounts: [{ currency: "EUR" }, { currency: "GBP" }, { currency: null }],
        transactions: [{ currency: "GBP", orig_currency: "JPY", creditor_name: "CHF" }],
        payment_shares: [{ payback_currency: "SEK" }, { payback_currency: "" }],
      }),
    ).toEqual(["GBP", "JPY", "SEK", "USD"]);
  });

  it("always includes USD", () => {
    expect(currenciesIn({})).toEqual(["USD"]);
  });
});

// protects=own tables stay limited to the signed-in user, and the shared rates table still loads;
// fails_when=a user filter is lost, or fx_rates is asked for a user_id column it doesn't have
describe("fetchAllTables", () => {
  function fakeClient(tables: Record<string, Array<Record<string, unknown>>>) {
    const filters: Record<string, Array<unknown>> = {};
    const orders: Record<string, Array<string>> = {};
    const client = {
      from: (table: string) => {
        filters[table] = [];
        orders[table] = [];
        const q = {
          select: () => q,
          eq: (...a: Array<unknown>) => (filters[table]!.push(["eq", ...a]), q),
          in: (...a: Array<unknown>) => (filters[table]!.push(["in", ...a]), q),
          order: (col: string) => (orders[table]!.push(col), q),
          range: async () => {
            const data = tables[table] ?? [];
            return { data, error: null, count: data.length };
          },
        };
        return q;
      },
    };
    return { client: client as unknown as SupabaseClient, filters, orders };
  }

  it("filters own tables by user and fx_rates by the user's currencies", async () => {
    const rates = [{ date: "2026-01-02", currency: "GBP", rate_to_eur: 1.15 }];
    const { client, filters, orders } = fakeClient({
      accounts: [{ uid: "a1", currency: "GBP" }],
      fx_rates: rates,
    });
    const got = await fetchAllTables(client, "u1");
    expect(got.fx_rates).toEqual(rates);
    for (const { name, order } of EXPORT_TABLES) {
      expect(orders[name]).toEqual(order);
      expect(filters[name]).toEqual(
        name === "fx_rates" ? [["in", "currency", ["GBP", "USD"]]] : [["eq", "user_id", "u1"]],
      );
    }
  });
});
