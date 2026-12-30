import { BROKERS } from "@/lib/brokers";
import type { BrokerParser, CsvResult, ParseContext } from "@/lib/brokers";
import { csvLines, parseDate, splitLine } from "@/lib/brokers/csv";
import { MAX_CHARS } from "@/lib/import/parse-csv";
import { netShares, parseAmount } from "@/lib/trades";
import type { Trade } from "@/lib/trades";

// Your trades as a spreadsheet export. Header row required, in any order and either case:
//   date, side, isin (or symbol for coins), shares, price, fee (optional)
// Separated by comma, semicolon or tab. Prices are per share in EUR. Dates are 2026-10-30 or 30/10/2026.
// A broker export Alopex knows (src/lib/brokers) is recognised by its columns and read as it comes.

function readHeader(firstLine: string) {
  const headerLine = firstLine.replace(/^\uFEFF/, "");
  const separator = [";", "\t", ","].find((s) => headerLine.includes(s)) ?? ",";
  return { separator, header: splitLine(headerLine, separator).map((h) => h.toLowerCase()) };
}

/** The broker whose export this is, by its header row; undefined for a plain spreadsheet. */
export function detectBroker(text: string): BrokerParser | undefined {
  const first = text.split(/\r?\n/).find((l) => l.trim() !== "");
  return first ? BROKERS.find((b) => b.detect(readHeader(first).header)) : undefined;
}

/**
 * All or nothing: any error means nothing is saved, so a half-imported holding can't look right.
 * `from` is the broker you said the file comes from: then only that broker's format is accepted.
 */
export function parseTradesCsv(text: string, ctx: ParseContext, from?: BrokerParser): CsvResult {
  const { kind, knownKeys, today } = ctx;
  // Same limit as every other import: a wrong, huge file would freeze the tab while it splits.
  if (text.length > MAX_CHARS) {
    return {
      trades: [],
      errors: ["The file is too large (limit is 2 MB). Is it the right file?"],
      notes: [],
    };
  }
  const lines = csvLines(text);
  if (lines.length === 0) return { trades: [], errors: ["The file is empty."], notes: [] };

  const { separator, header } = readHeader(lines[0]!);
  if (from && !from.detect(header)) {
    // Another broker Alopex knows: say which, and where it's imported.
    const other = BROKERS.find((b) => b !== from && b.detect(header));
    if (other) {
      const where =
        other.kind === kind || other.kind === "both"
          ? `pick ${other.name} instead`
          : `import it on the ${other.kind === "crypto" ? "Crypto" : "Portfolio"} page`;
      return { trades: [], errors: [`This file comes from ${other.name}: ${where}.`], notes: [] };
    }
    return {
      trades: [],
      errors: [
        `This doesn't look like a ${from.name} export. If ${from.name} changed its file, tell us and we'll fix it. Nothing was imported.`,
      ],
      notes: [],
      unknownFormat: true,
    };
  }
  const broker = from ?? BROKERS.find((b) => b.detect(header));
  if (broker) return broker.parse(lines, separator, header, ctx);

  const keyName = kind === "stock" ? "isin" : "symbol";
  const at = (name: string) => header.indexOf(name);
  const required = ["date", "side", keyName, "shares", "price"];
  const missing = required.filter((n) => at(n) < 0);
  // Columns missing and others we don't know: not a half-made file but some broker's export, or
  // one whose format changed. Say so, never guess.
  const ours = new Set([...required, "symbol", "isin", "fee"]);
  if (missing.length > 0 && header.some((h) => h !== "" && !ours.has(h))) {
    return {
      trades: [],
      errors: [
        `This file's format isn't one Alopex knows. It reads ${BROKERS.map((b) => b.name).join(", ")} exports, or a file with the columns ${required.join(", ")}. Nothing was imported.`,
      ],
      notes: [],
      unknownFormat: true,
    };
  }
  if (missing.length > 0) {
    return {
      trades: [],
      errors: [`Missing column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}.`],
      notes: [],
    };
  }

  const trades: Array<Trade> = [];
  const errors: Array<string> = [];
  lines.slice(1).forEach((line, i) => {
    const cells = splitLine(line, separator);
    const fail = (message: string): void => {
      errors.push(`Line ${i + 2}: ${message}`);
    };
    const key = (cells[at(keyName)] ?? "").toUpperCase();
    const side = (cells[at("side")] ?? "").toLowerCase();
    const date = parseDate(cells[at("date")] ?? "");
    const shares = parseAmount(cells[at("shares")] ?? "");
    const price = parseAmount(cells[at("price")] ?? "");
    const feeText = at("fee") >= 0 ? (cells[at("fee")] ?? "") : "";
    const fee = feeText === "" ? 0 : parseAmount(feeText);

    if (!knownKeys.has(key)) return fail(`${key || "(blank)"} isn't one of your holdings.`);
    if (side !== "buy" && side !== "sell") return fail("side must be buy or sell.");
    if (date == null) return fail("date isn't valid.");
    if (date > today) return fail("date is in the future.");
    if (shares == null || shares <= 0) return fail("shares must be a number above zero.");
    if (price == null) return fail("price must be a number.");
    if (fee == null) return fail("fee must be a number.");
    trades.push({ kind, key, side, trade_date: date, shares, price_eur: price, fee_eur: fee });
  });
  return { trades, errors, notes: [] };
}

const signature = (t: Trade) =>
  [
    t.kind,
    t.key,
    t.side,
    t.trade_date,
    Number(t.shares),
    Number(t.price_eur),
    Number(t.fee_eur),
  ].join("|");

type SavedTrade = Trade & { id?: string };

/** The file's trades that are new, and the ones saved before without the broker's id. */
function compareTrades(incoming: Array<Trade>, saved: Array<SavedTrade>) {
  const idOf = (t: Trade) => (t.external_id ? `${t.source}|${t.external_id}` : null);
  const savedIds = new Set(saved.map(idOf).filter((k) => k != null));
  const claimed = new Set(incoming.map(idOf).filter((k) => k != null && savedIds.has(k)));
  // Saved rows not already matched by id, grouped by contents: without an id, and with one.
  const plain = new Map<string, Array<SavedTrade>>();
  const withId = new Map<string, Array<SavedTrade>>();
  for (const t of saved) {
    const k = idOf(t);
    if (k && claimed.has(k)) continue;
    const pool = k ? withId : plain;
    pool.set(signature(t), [...(pool.get(signature(t)) ?? []), t]);
  }
  const take = (pool: Map<string, Array<SavedTrade>>, t: Trade) => pool.get(signature(t))?.shift();
  const seen = new Set<string>();
  const withoutId: Array<{ incoming: Trade; saved: SavedTrade }> = [];
  const fresh = incoming.filter((t) => {
    const k = idOf(t);
    if (k == null) return !take(plain, t) && !take(withId, t);
    if (savedIds.has(k) || seen.has(k)) return false;
    seen.add(k);
    // The same trade saved before ids were kept. A saved row with another id is another trade.
    const old = take(plain, t);
    if (old) withoutId.push({ incoming: t, saved: old });
    return !old;
  });
  return { fresh, withoutId };
}

/**
 * Importing the same file twice must not double your holdings: leave out what's already saved.
 * A trade with the broker's own id matches by that id, so two identical buys on one day stay two.
 * Without one (plain CSV, or trades saved before ids were kept) it matches by its contents, one
 * saved row per incoming row: two identical saved buys cover two incoming ones, not every copy.
 */
export function newTrades(incoming: Array<Trade>, saved: Array<Trade>): Array<Trade> {
  return compareTrades(incoming, saved).fresh;
}

export interface TradeFill {
  id: string;
  patch: { source: string; external_id: string; tax_eur?: number };
}

/**
 * Trades saved before the broker's id and tax were kept, and what this file adds to them. A tax
 * you saved is never replaced, and a trade from another broker is left alone.
 */
export function tradesToFill(incoming: Array<Trade>, saved: Array<SavedTrade>): Array<TradeFill> {
  return compareTrades(incoming, saved).withoutId.flatMap(({ incoming: t, saved: old }) => {
    if (!old.id || !t.source || !t.external_id) return [];
    if (old.source && old.source !== t.source) return [];
    const tax = !Number(old.tax_eur ?? 0) && t.tax_eur ? { tax_eur: t.tax_eur } : {};
    return [{ id: old.id, patch: { source: t.source, external_id: t.external_id, ...tax } }];
  });
}

/**
 * What each traded holding's share count should become, for those that differ. Counts your saved
 * trades too, and leaves alone anything the file doesn't mention or you don't hold a row for.
 */
export function shareUpdates(
  incoming: Array<Trade>,
  saved: Array<Trade>,
  holdings: Map<string, number>,
): Array<{ key: string; shares: number }> {
  const all = [...saved, ...newTrades(incoming, saved)];
  const keys = [...new Set(incoming.map((t) => t.key))];
  return keys.flatMap((key) => {
    const current = holdings.get(key);
    if (current === undefined) return [];
    // Rounded: summing many fractional buys leaves floating-point dust.
    const shares = Math.max(0, Math.round(netShares(all.filter((t) => t.key === key)) * 1e8) / 1e8);
    return Math.abs(shares - current) > 0.000001 ? [{ key, shares }] : [];
  });
}

export interface ImportSummary {
  buys: number;
  sells: number;
  /** First and last trade date, ISO. */
  from: string;
  to: string;
  /** Per holding, most trades first. */
  byKey: Array<{ key: string; buys: number; sells: number }>;
}

/** What a batch of trades adds up to, for the screen before you save. Null when there are none. */
export function summarizeImport(trades: Array<Trade>): ImportSummary | null {
  if (trades.length === 0) return null;
  const byKey = new Map<string, { key: string; buys: number; sells: number }>();
  let buys = 0;
  let from = trades[0]!.trade_date;
  let to = from;
  for (const t of trades) {
    const row = byKey.get(t.key) ?? { key: t.key, buys: 0, sells: 0 };
    if (t.side === "sell") row.sells++;
    else {
      row.buys++;
      buys++;
    }
    byKey.set(t.key, row);
    if (t.trade_date < from) from = t.trade_date;
    if (t.trade_date > to) to = t.trade_date;
  }
  return {
    buys,
    sells: trades.length - buys,
    from,
    to,
    byKey: [...byKey.values()].sort(
      (a, b) => b.buys + b.sells - (a.buys + a.sells) || a.key.localeCompare(b.key),
    ),
  };
}
