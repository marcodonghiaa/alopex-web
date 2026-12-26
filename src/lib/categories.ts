export const CATEGORIES = [
  "Shopping",
  "Entertainment",
  "Groceries",
  "Dine Out",
  "Services",
  "Housing",
  "Transports",
  "Experiences",
  "Income",
  "Health",
  "Transfer",
  "Taxes",
  "Others",
] as const;

/** What the spending views call a missing category. */
export const UNCATEGORIZED_LABEL = "Uncategorized";

/** What a row the sync just added reads as until post-sync (15 minutes after each sync) sorts it. */
export const SORTING_LABEL = "Sorting…";

/** How long a row without a category counts as still being sorted: post-sync runs 15 minutes after the sync. */
export const SORTING_WINDOW_MS = 30 * 60_000;

/** No category yet, and added recently enough that post-sync hasn't had its turn. */
export function isBeingSorted(
  tx: { category: string | null; created_at?: string | null },
  now: number = Date.now(),
): boolean {
  if (tx.category != null || !tx.created_at) return false;
  const age = now - Date.parse(tx.created_at);
  return age >= 0 && age < SORTING_WINDOW_MS;
}

/** A row's category as the lists show it: its name, "Sorting…" while new, else "Uncategorized". */
export function categoryLabel(
  tx: { category: string | null; created_at?: string | null },
  now: number = Date.now(),
): string {
  return tx.category ?? (isBeingSorted(tx, now) ? SORTING_LABEL : UNCATEGORIZED_LABEL);
}

export const TRANSACTION_TYPES = ["Subscription", "One-time"] as const;

// Categories are one hue ordered by lightness, not a rainbow: a colour is a RANK. Rank 0 is
// the darkest tone (chart-1); ranks 4 and up share the lightest (chart-5).
export function categoryTone(rank: number): string {
  const step = Math.min(Math.max(Math.floor(rank), 0), 4) + 1;
  return `var(--color-chart-${step})`;
}

const UNKNOWN_CATEGORY_COLOR = "var(--color-muted-foreground)";

// Your own categories get one of these, picked from the name so it stays the same everywhere.
const CUSTOM_COLORS = ["#0ea5e9", "#f43f5e", "#22c55e", "#a855f7", "#f59e0b", "#10b981", "#e11d48"];

// Colours you can pick for a category (Settings › Categories), saved by name so the palette
// can be retuned for both themes without touching anyone's data. The built-in colours are among them.
export const CATEGORY_PALETTE = {
  pink: "#ec4899",
  red: "#ef4444",
  orange: "#f97316",
  brown: "#a16207",
  yellow: "#eab308",
  lime: "#84cc16",
  green: "#22c55e",
  teal: "#14b8a6",
  cyan: "#06b6d4",
  blue: "#3b82f6",
  indigo: "#6366f1",
  violet: "#8b5cf6",
  fuchsia: "#d946ef",
  slate: "#64748b",
  gray: "#94a3b8",
} as const;
export type PaletteColor = keyof typeof CATEGORY_PALETTE;
export const PALETTE_COLORS = Object.keys(CATEGORY_PALETTE) as Array<PaletteColor>;

// One fixed colour per category, reused by the spending chart, its rows, avatars and pills so a
// category reads the same everywhere. A better-tuned palette is still to be chosen (2026-11-09).
const CATEGORY_COLORS: Record<(typeof CATEGORIES)[number], PaletteColor> = {
  Shopping: "pink",
  Entertainment: "violet",
  Groceries: "indigo",
  "Dine Out": "orange",
  Services: "blue",
  Housing: "teal",
  Transports: "yellow",
  Experiences: "cyan",
  Income: "lime",
  Health: "fuchsia",
  Transfer: "slate",
  Taxes: "brown",
  Others: "gray",
};

export function isPaletteColor(name: unknown): name is PaletteColor {
  return typeof name === "string" && Object.hasOwn(CATEGORY_PALETTE, name);
}

export type CategoryLook = { icon?: string | null | undefined; color?: string | null | undefined };

// The icon and colour you picked per category, as last read from user_categories (see
// useCategories). Kept here so every colour and avatar reads the same choice.
let looks = new Map<string, CategoryLook>();
export function setCategoryLooks(rows: ReadonlyArray<{ name: string } & CategoryLook>) {
  looks = new Map(rows.map((r) => [r.name, { icon: r.icon, color: r.color }]));
}

/** The icon name for a category: yours, else the built-in one; null for none (shows a letter). */
export function categoryIconName(category: string | null | undefined): string | null {
  if (!category || category === UNCATEGORIZED_LABEL) return null;
  const picked = looks.get(category)?.icon;
  if (picked) return picked;
  // A built-in's icon is its name in kebab case (names from components/icons/icon-set.ts).
  return (CATEGORIES as ReadonlyArray<string>).includes(category)
    ? category.toLowerCase().replace(/ /g, "-")
    : null;
}

/** The colour name you picked for a category, or null for its default. */
export function pickedColor(category: string): PaletteColor | null {
  const c = looks.get(category)?.color;
  return isPaletteColor(c) ? c : null;
}

/** The category's colour: the one you picked, else the built-in one, else one hashed from the name. */
export function categoryColor(category: string | null | undefined): string {
  if (!category || category === UNCATEGORIZED_LABEL) return UNKNOWN_CATEGORY_COLOR;
  const picked = pickedColor(category);
  if (picked) return CATEGORY_PALETTE[picked];
  // Own keys only, so a category called "constructor" isn't read off Object.prototype.
  if (Object.hasOwn(CATEGORY_COLORS, category))
    return CATEGORY_PALETTE[(CATEGORY_COLORS as Record<string, PaletteColor>)[category]!];
  let hash = 0;
  for (const ch of category) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return CUSTOM_COLORS[hash % CUSTOM_COLORS.length]!;
}

export const MAX_CATEGORY_NAME = 40;

/** A typed category name with spaces tidied, and why it can't be saved (null when it can).
 * `taken` is every other category: renaming leaves the original out. */
export function checkCategoryName(raw: string, taken: ReadonlyArray<string>) {
  const name = raw.trim().replace(/\s+/g, " ");
  const error = !name
    ? "Type a name."
    : name.length > MAX_CATEGORY_NAME
      ? `At most ${MAX_CATEGORY_NAME} characters.`
      : taken.some((c) => c.toLowerCase() === name.toLowerCase())
        ? `"${name}" is already in the list.`
        : null;
  return { name, error };
}

/** Built-ins nobody may hide: transfers and income depend on them (the database refuses too). */
export const ALWAYS_SHOWN: ReadonlyArray<string> = ["Transfer", "Income"];

/** Your list: the built-in categories minus the ones you hid, plus your own (user_categories). */
export function categoriesFor(rows: Array<{ name: string; hidden: boolean }>): Array<string> {
  const hidden = new Set(rows.filter((r) => r.hidden).map((r) => r.name));
  const builtIn = CATEGORIES as ReadonlyArray<string>;
  const own = rows.filter((r) => !r.hidden && !builtIn.includes(r.name)).map((r) => r.name);
  return sortCategories([...builtIn.filter((c) => !hidden.has(c)), ...own]);
}

/** A→Z, case-insensitive, in the browser's language: one order for every category list. */
export function sortCategories(names: ReadonlyArray<string>): Array<string> {
  return [...names].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: "base", numeric: true }),
  );
}
