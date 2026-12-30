import { describe, expect, it } from "vitest";
import { generateDemoData } from "@/lib/demo/generate";
import { EXPORT_TABLES } from "./tables";

// H022: the export says "everything in full" but left out custom categories, merchant renames and
// transfer-pair answers. fails_when=one of the user's own tables is dropped from data.json again.
describe("EXPORT_TABLES", () => {
  const names: Array<string> = EXPORT_TABLES.map((t) => t.name);

  it("includes custom categories, merchant renames and transfer pairs", () => {
    expect(names).toEqual(
      expect.arrayContaining(["user_categories", "merchant_aliases", "transfer_pairs"]),
    );
  });

  // protects=paybacks reach data.json, and paging never skips or repeats one of their rows.
  // fails_when=a payback table is dropped, or its order stops matching its primary key.
  it("includes split shares and paybacks, ordered by their primary keys", () => {
    expect(EXPORT_TABLES).toEqual(
      expect.arrayContaining([
        { name: "payment_shares", order: ["account_uid", "entry_reference", "person_key"] },
        { name: "payback_uses", order: ["id"] },
      ]),
    );
  });

  // protects=unpriced Coinbase coins and exchange rates reach data.json, paged without gaps.
  // fails_when=either is dropped or loses its stable order, or fx_rates is read before the rows
  // that say which currencies it needs.
  it("includes unpriced coins, and exchange rates last", () => {
    expect(EXPORT_TABLES).toContainEqual({ name: "coinbase_unpriced", order: ["asset_symbol"] });
    expect(EXPORT_TABLES.at(-1)).toEqual({ name: "fx_rates", order: ["date", "currency"] });
  });

  it("lists each table once", () => {
    expect(new Set(names).size).toBe(names.length);
  });

  // The demo's Export runs against its in-memory database, which refuses unknown tables.
  it("every exported table exists in the demo", () => {
    const demo = generateDemoData() as Record<string, unknown>;
    expect(names.filter((n) => !(n in demo))).toEqual([]);
  });
});
