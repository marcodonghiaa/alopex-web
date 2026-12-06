import { describe, expect, it } from "vitest";
import {
  CATEGORIES,
  categoriesFor,
  categoryColor,
  categoryIconName,
  categoryTone,
  categoryLabel,
  checkCategoryName,
  isBeingSorted,
  sortCategories,
} from "./categories";

describe("categoryColor", () => {
  it("gives every built-in its own fixed colour", () => {
    expect(categoryColor("Shopping")).toBe("#ec4899");
    expect(categoryColor("Dine Out")).toBe("#f97316");
    const colors = CATEGORIES.map((c) => categoryColor(c));
    for (const c of colors) expect(c).toMatch(/^#[0-9a-f]{6}$/);
    expect(new Set(colors).size).toBe(CATEGORIES.length);
  });

  it("falls back to the muted token for missing categories", () => {
    expect(categoryColor("Uncategorized")).toBe("var(--color-muted-foreground)");
    expect(categoryColor(null)).toBe("var(--color-muted-foreground)");
    expect(categoryColor(undefined)).toBe("var(--color-muted-foreground)");
  });
});

// A self-hoster wanted their own categories instead of the built-in ones.
describe("built-in looks", () => {
  it("keeps each built-in's colour and icon", () => {
    expect(CATEGORIES.map((c) => [c, categoryColor(c), categoryIconName(c)])).toEqual([
      ["Shopping", "#ec4899", "shopping"],
      ["Entertainment", "#8b5cf6", "entertainment"],
      ["Groceries", "#6366f1", "groceries"],
      ["Dine Out", "#f97316", "dine-out"],
      ["Services", "#3b82f6", "services"],
      ["Housing", "#14b8a6", "housing"],
      ["Transports", "#eab308", "transports"],
      ["Experiences", "#06b6d4", "experiences"],
      ["Income", "#84cc16", "income"],
      ["Health", "#d946ef", "health"],
      ["Transfer", "#64748b", "transfer"],
      ["Taxes", "#a16207", "taxes"],
      ["Others", "#94a3b8", "others"],
    ]);
    expect(categoryIconName("constructor")).toBeNull();
  });
});

describe("categoriesFor", () => {
  it("drops the built-ins you hid and sorts yours in with the rest", () => {
    const list = categoriesFor([
      { name: "Taxes", hidden: true },
      { name: "Gym", hidden: false },
    ]);
    expect(list).not.toContain("Taxes");
    expect(list.indexOf("Gym")).toBe(list.findIndex((c) => c.localeCompare("Gym") > 0) - 1);
    expect(list).toContain("Transfer");
  });

  it("is the built-in list with no settings", () => {
    expect(categoriesFor([])).toEqual(sortCategories(CATEGORIES));
  });

  it("puts symbols, then numbers, before letters", () => {
    expect(sortCategories(["amore", "1 g", "-rep", "Zoo", "10 x", "2 y"])).toEqual([
      "-rep",
      "1 g",
      "2 y",
      "10 x",
      "amore",
      "Zoo",
    ]);
  });

  it("puts a category you just added in its place", () => {
    const list = categoriesFor([{ name: "1 g", hidden: false }]);
    expect(list[0]).toBe("1 g");
  });

  it("sorts A to Z ignoring case", () => {
    expect(sortCategories(["b", "Zoo", "apple", "Édith"])).toEqual(["apple", "b", "Édith", "Zoo"]);
  });
});

describe("categoryColor for your own categories", () => {
  it("gives a custom category a colour, the same every time", () => {
    expect(categoryColor("Gym")).toMatch(/^#[0-9a-f]{6}$/);
    expect(categoryColor("Gym")).toBe(categoryColor("Gym"));
  });
});

describe("categoryTone", () => {
  it("maps rank 0 to the darkest tone and clamps ranks past 4 to the lightest", () => {
    expect(categoryTone(0)).toBe("var(--color-chart-1)");
    expect(categoryTone(3)).toBe("var(--color-chart-4)");
    expect(categoryTone(4)).toBe("var(--color-chart-5)");
    expect(categoryTone(12)).toBe("var(--color-chart-5)");
    expect(categoryTone(-1)).toBe("var(--color-chart-1)");
  });
});

// Polish 2 #2: a category named like an Object key still gets a colour string.
describe("categoryColor with prototype names", () => {
  it.each(["constructor", "toString", "hasOwnProperty", "__proto__"])("%s hashes", (name) => {
    expect(categoryColor(name)).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("checkCategoryName", () => {
  it("tidies spaces and accepts a free name", () => {
    expect(checkCategoryName("  Pet   care ", ["Groceries"])).toEqual({
      name: "Pet care",
      error: null,
    });
  });

  it("refuses a blank, a too-long or a taken name, ignoring case", () => {
    expect(checkCategoryName("   ", []).error).toBe("Type a name.");
    expect(checkCategoryName("x".repeat(41), []).error).toBe("At most 40 characters.");
    expect(checkCategoryName("x".repeat(40), []).error).toBeNull();
    expect(checkCategoryName("groceries", ["Groceries"]).error).toBe(
      '"groceries" is already in the list.',
    );
  });
});

// protects=a row the sync just added reads "Sorting…", not "Uncategorized", until post-sync sorts it;
// fails_when=a fresh row says Uncategorized, or a row that stayed unsorted says Sorting forever
describe("isBeingSorted / categoryLabel", () => {
  const now = Date.parse("2026-12-01T05:20:00Z");
  const fresh = { category: null, created_at: "2026-12-01T05:17:05Z" };
  const old = { category: null, created_at: "2026-12-01T04:40:00Z" };

  it("is true for a row with no category added in the last 30 minutes", () => {
    expect(isBeingSorted(fresh, now)).toBe(true);
    expect(categoryLabel(fresh, now)).toBe("Sorting…");
  });

  it("is false once 30 minutes pass without a category (no AI key, rule-only)", () => {
    expect(isBeingSorted(old, now)).toBe(false);
    expect(categoryLabel(old, now)).toBe("Uncategorized");
  });

  it("is false for a categorized row or one without a creation time", () => {
    expect(isBeingSorted({ ...fresh, category: "Shopping" }, now)).toBe(false);
    expect(categoryLabel({ ...fresh, category: "Shopping" }, now)).toBe("Shopping");
    expect(isBeingSorted({ category: null, created_at: null }, now)).toBe(false);
    expect(isBeingSorted({ category: null }, now)).toBe(false);
  });

  it("ignores a creation time in the future or unreadable", () => {
    expect(isBeingSorted({ category: null, created_at: "2026-12-01T06:00:00Z" }, now)).toBe(false);
    expect(isBeingSorted({ category: null, created_at: "nope" }, now)).toBe(false);
  });
});
