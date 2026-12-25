import { describe, expect, it, vi } from "vitest";
import {
  CHART_RANGES,
  RANGE_LABEL,
  allocationHistory,
  chartPoints,
  inRange,
  monthAgo,
  monthNetWorth,
  onOrBefore,
  periodBaseline,
  withHistory,
} from "./net-worth";

const snap = (snapshot_date: string, total_eur: number) => ({ snapshot_date, total_eur });

describe("periodBaseline", () => {
  const rows = [snap("2026-09-02", 2495), snap("2026-09-03", 2388), snap("2026-09-04", 74406)];

  it("is the first snapshot when no start date is configured", () => {
    expect(periodBaseline(rows)?.snapshot_date).toBe("2026-09-02");
    expect(periodBaseline(rows, "")?.snapshot_date).toBe("2026-09-02");
  });

  it("skips snapshots from before the configured start date", () => {
    expect(periodBaseline(rows, "2026-09-04")?.snapshot_date).toBe("2026-09-04");
  });

  it("uses the first snapshot after the start date when that day itself is missing", () => {
    expect(periodBaseline(rows, "2026-09-03T12")?.snapshot_date).toBe("2026-09-04");
  });

  it("is undefined when nothing is on or after the start date", () => {
    expect(periodBaseline(rows, "2027-01-01")).toBeUndefined();
  });
});

describe("withHistory", () => {
  const real = (d: string, t: number) => ({
    snapshot_date: d,
    total_eur: t,
    bank_total_eur: t,
    portfolio_total_eur: 0,
    crypto_total_eur: 0,
  });
  const hist = (d: string) => ({
    snapshot_date: d,
    stocks_eur: 100,
    bonds_eur: 50,
    crypto_eur: 30,
    cash_eur: 20,
    liabilities_eur: 10,
    total_eur: 190,
  });

  it("is a no-op without history", () => {
    const rows = [real("2026-09-04", 74406)];
    expect(withHistory([], rows, "2026-09-04")).toEqual(rows);
  });

  it("maps history into the chart buckets: cash is bank, stocks+bonds are portfolio", () => {
    const [h] = withHistory([hist("2025-11-30")], [real("2026-09-04", 74406)], "2026-09-04");
    expect(h).toMatchObject({
      snapshot_date: "2025-11-30",
      total_eur: 190,
      bank_total_eur: 20,
      portfolio_total_eur: 150,
      crypto_total_eur: 30,
    });
  });

  it("drops partial snapshots before the baseline once history exists", () => {
    const rows = [real("2026-09-02", 2495), real("2026-09-04", 74406)];
    const out = withHistory([hist("2025-11-30")], rows, "2026-09-04");
    expect(out.map((r) => r.snapshot_date)).toEqual(["2025-11-30", "2026-09-04"]);
  });

  it("drops history that overlaps real snapshots", () => {
    const out = withHistory([hist("2026-09-30")], [real("2026-09-04", 74406)], "2026-09-04");
    expect(out.map((r) => r.snapshot_date)).toEqual(["2026-09-04"]);
  });
});

describe("chartPoints", () => {
  const row = (d: string, t: number) => ({
    snapshot_date: d,
    total_eur: t,
    bank_total_eur: t,
    portfolio_total_eur: 0,
    crypto_total_eur: 0,
  });

  it("marks only the two ends of a gap longer than 45 days for the dashed estimate", () => {
    const pts = chartPoints([
      row("2025-11-30", 58000),
      row("2026-09-04", 74000),
      row("2026-09-05", 75000),
    ]);
    expect(pts.map((p) => p.estimated_eur)).toEqual([58000, 74000, null]);
  });

  it("leaves normal spacing alone", () => {
    const pts = chartPoints([row("2025-10-31", 1), row("2025-11-30", 2)]);
    expect(pts.every((p) => p.estimated_eur === null)).toBe(true);
  });

  // protects=the 45-day limit counts calendar days; fails_when=the extra hour of the October
  // clock change makes exactly 45 days look like a gap
  it("does not mark exactly 45 days across a clock change as a gap", () => {
    vi.stubEnv("TZ", "Europe/Rome");
    try {
      const marks = (end: string) =>
        chartPoints([row("2026-10-01", 1), row(end, 2)]).map((p) => p.estimated_eur);
      expect(marks("2026-11-15")).toEqual([null, null]);
      expect(marks("2026-11-16")).toEqual([1, 2]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("adds a numeric time for the axis", () => {
    expect(chartPoints([row("2025-11-30", 1)])[0]?.ts).toBe(Date.parse("2025-11-30T00:00:00"));
  });
});

describe("period targets", () => {
  it("monthAgo clamps to the end of a shorter month", () => {
    expect(monthAgo("2026-03-31")).toBe("2026-02-28");
    expect(monthAgo("2026-10-18")).toBe("2026-09-18");
    expect(monthAgo("2026-01-15")).toBe("2025-12-15");
  });

  it("monthAgo goes back several months", () => {
    expect(monthAgo("2026-10-18", 6)).toBe("2026-04-18");
    expect(monthAgo("2026-08-31", 6)).toBe("2026-02-28");
    expect(monthAgo("2026-10-18", 12)).toBe("2025-10-18");
  });

  it("inRange keeps points within the range before the last one", () => {
    const pts = [
      snap("2025-01-01", 1),
      snap("2026-05-01", 2),
      snap("2026-09-20", 3),
      snap("2026-10-18", 4),
    ];
    expect(inRange(pts, "1M").map((p) => p.total_eur)).toEqual([3, 4]);
    expect(inRange(pts, "3M").map((p) => p.total_eur)).toEqual([3, 4]);
    expect(inRange(pts, "YTD").map((p) => p.total_eur)).toEqual([2, 3, 4]);
    expect(inRange([], "1M")).toEqual([]);
  });

  // iOS view board: WTD replaces 2Y. The week starts Monday, so it opens on the Sunday before.
  it("inRange WTD starts on the Sunday before the last point's week", () => {
    const pts = [
      snap("2026-11-07", 1), // Sat
      snap("2026-11-08", 2), // Sun: the base
      snap("2026-11-10", 3), // Tue
      snap("2026-11-12", 4), // Thu
    ];
    expect(inRange(pts, "WTD").map((p) => p.total_eur)).toEqual([2, 3, 4]);
    // On a Sunday the week is Monday to that Sunday, based on the Sunday before.
    const sunday = [snap("2026-11-08", 1), snap("2026-11-12", 2), snap("2026-11-15", 3)];
    expect(inRange(sunday, "WTD").map((p) => p.total_eur)).toEqual([1, 2, 3]);
  });

  // The newest snapshot is dated by the server's UTC day, which can be the user's tomorrow
  // (Sunday 23:55 in Los Angeles is already Monday in UTC). The range follows the user's day.
  it("inRange anchors on the user's local day when the last snapshot is ahead of it", () => {
    const pts = [
      snap("2026-11-14", 1), // Sat
      snap("2026-11-15", 2), // Sun: the base
      snap("2026-11-18", 3), // Wed
      snap("2026-11-22", 4), // Sun: the user's today
      snap("2026-11-23", 5), // Mon in UTC
    ];
    expect(inRange(pts, "WTD", "2026-11-22").map((p) => p.total_eur)).toEqual([2, 3, 4, 5]);
    expect(inRange(pts, "1M", "2026-11-22").map((p) => p.total_eur)).toEqual([1, 2, 3, 4, 5]);
    const newYear = [snap("2025-12-30", 1), snap("2025-12-31", 2), snap("2026-01-01", 3)];
    expect(inRange(newYear, "YTD", "2025-12-31").map((p) => p.total_eur)).toEqual([1, 2, 3]);
    // Sync behind today: anchor stays on the last snapshot so the chart is not empty.
    expect(inRange(pts, "WTD", "2026-12-10").map((p) => p.total_eur)).toEqual([4, 5]);
  });

  it("inRange defaults to the browser's local day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 22, 23, 55)); // local Sunday night
    const pts = [snap("2026-11-15", 1), snap("2026-11-22", 2), snap("2026-11-23", 3)];
    expect(inRange(pts, "WTD").map((p) => p.total_eur)).toEqual([1, 2, 3]);
    vi.useRealTimers();
  });

  it("offers WTD instead of 2Y", () => {
    expect(CHART_RANGES).toEqual(["WTD", "1M", "3M", "YTD", "ALL"]);
    expect(RANGE_LABEL.WTD).toBe("Week to date");
  });

  it("inRange ALL keeps every point", () => {
    const pts = [snap("2019-01-01", 1), snap("2026-10-18", 2)];
    expect(inRange(pts, "ALL")).toEqual(pts);
    expect(inRange([], "ALL")).toEqual([]);
  });
});

describe("withHistory with rebuilt months", () => {
  const live = (d: string) => ({
    snapshot_date: d,
    total_eur: 1000,
    bank_total_eur: 100,
    portfolio_total_eur: 800,
    crypto_total_eur: 100,
  });
  const hist = (d: string) => ({
    snapshot_date: d,
    stocks_eur: 100,
    bonds_eur: 50,
    crypto_eur: 30,
    cash_eur: 20,
    liabilities_eur: 10,
    total_eur: 190,
  });
  const rec = (d: string) => ({ snapshot_date: d, stocks_eur: 70, bonds_eur: 10, cash_eur: 20 });

  // protects=the main net worth chart has no hole between history and live data; fails_when=
  // rebuilt months are not merged, overwrite an imported month, or reach into the live period
  it("puts rebuilt months between the imported history and the live snapshots", () => {
    const rows = withHistory([hist("2025-11-30")], [live("2026-09-04")], "2026-09-04", [
      rec("2025-11-30"),
      rec("2025-12-31"),
      rec("2026-09-30"),
    ]);
    expect(rows.map((r) => r.snapshot_date)).toEqual(["2025-11-30", "2025-12-31", "2026-09-04"]);
    expect(rows[0]?.total_eur).toBe(190);
    expect(rows[1]).toMatchObject({
      total_eur: 100,
      bank_total_eur: 20,
      portfolio_total_eur: 80,
      crypto_total_eur: 0,
    });
  });

  // protects=rebuilt months carry crypto into the total and the crypto line; fails_when=crypto_eur is ignored
  it("counts a rebuilt month's crypto in its total", () => {
    const [row] = withHistory([], [live("2026-09-04")], "2026-09-04", [
      { ...rec("2026-08-31"), crypto_eur: 5 },
    ]);
    expect(row).toMatchObject({ total_eur: 105, crypto_total_eur: 5 });
  });

  it("uses rebuilt months even when nothing was imported", () => {
    const rows = withHistory([], [live("2026-09-04")], "2026-09-04", [rec("2026-08-31")]);
    expect(rows.map((r) => r.snapshot_date)).toEqual(["2026-08-31", "2026-09-04"]);
  });
});

describe("withHistory with a partial first live day", () => {
  const row = (d: string, bank: number, portfolio: number, crypto: number) => ({
    snapshot_date: d,
    total_eur: bank + portfolio + crypto,
    bank_total_eur: bank,
    portfolio_total_eur: portfolio,
    crypto_total_eur: crypto,
  });
  const rec = {
    snapshot_date: "2026-08-31",
    stocks_eur: 50_000,
    bonds_eur: 10_000,
    cash_eur: 15_000,
    crypto_eur: 5_000,
  };
  const totals = (rows: Array<{ total_eur: number }>) => rows.map((r) => r.total_eur);

  // protects=no crash to ~2k when live data starts with bank balances only; fails_when=a live day
  // missing a component the rebuilt history had is plotted
  it("keeps the rebuilt point until every component has live data", () => {
    const live = [
      row("2026-09-02", 2_400, 0, 0),
      row("2026-09-03", 2_400, 0, 0),
      row("2026-09-04", 15_000, 60_000, 5_000),
      row("2026-09-05", 15_100, 60_500, 5_000),
    ];
    const out = withHistory([], live, undefined, [rec]);
    expect(out.map((r) => r.snapshot_date)).toEqual(["2026-08-31", "2026-09-04", "2026-09-05"]);
    expect(Math.min(...totals(out))).toBe(80_000);
  });

  it("is unchanged without rebuilt history", () => {
    const live = [row("2026-09-02", 2_400, 0, 0), row("2026-09-04", 15_000, 60_000, 5_000)];
    expect(withHistory([], live)).toEqual(live);
  });

  it("does not touch component gaps after the live data is complete", () => {
    const live = [
      row("2026-09-04", 15_000, 60_000, 5_000),
      row("2026-09-05", 15_000, 0, 5_000),
      row("2026-09-06", 15_000, 60_000, 5_000),
    ];
    const out = withHistory([], live, undefined, [rec]);
    expect(out.slice(1)).toEqual(live);
  });

  it("trusts live data after a week even if a component stays at 0", () => {
    const live = [row("2026-09-02", 15_000, 60_000, 0), row("2026-09-10", 15_000, 60_000, 0)];
    const out = withHistory([], live, undefined, [rec]);
    expect(out.map((r) => r.snapshot_date)).toEqual(["2026-08-31", "2026-09-10"]);
  });

  // protects=live data shows from day 7 on; fails_when=the hour lost in the March clock change
  // makes 7 days look shorter and hides one more day
  it("trusts live data after exactly a week across a clock change", () => {
    vi.stubEnv("TZ", "Europe/Rome");
    try {
      const live = ["2026-03-26", "2026-04-01", "2026-04-02", "2026-04-03"].map((d) =>
        row(d, 15_000, 60_000, 0),
      );
      const out = withHistory([], live, undefined, [{ ...rec, snapshot_date: "2026-02-28" }]);
      expect(out.map((r) => r.snapshot_date)).toEqual(["2026-02-28", "2026-04-02", "2026-04-03"]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("onOrBefore", () => {
  const r = (d: string, t: number) => ({ snapshot_date: d, total_eur: t });
  it("returns the latest row on or before the date", () => {
    const rows = [r("2026-01-31", 1), r("2026-02-28", 2), r("2026-03-31", 3)];
    expect(onOrBefore(rows, "2026-02-28")?.total_eur).toBe(2);
    expect(onOrBefore(rows, "2026-03-15")?.total_eur).toBe(2);
  });
  it("is undefined when nothing is that old", () => {
    expect(onOrBefore([r("2026-01-31", 1)], "2026-01-30")).toBeUndefined();
  });
});

describe("allocationHistory", () => {
  const hist = (d: string) => ({
    snapshot_date: d,
    stocks_eur: 60,
    bonds_eur: 20,
    crypto_eur: 10,
    cash_eur: 10,
    liabilities_eur: 0,
    total_eur: 100,
  });
  const live = (d: string) => ({
    snapshot_date: d,
    total_eur: 1000,
    bank_total_eur: 100,
    portfolio_total_eur: 800,
    crypto_total_eur: 100,
  });

  // protects=the allocation chart reaches today; fails_when=live snapshots are not appended
  it("keeps the imported months and appends live snapshots as stocks, crypto and cash", () => {
    const rows = allocationHistory([hist("2025-11-30")], [live("2026-09-04"), live("2026-09-05")]);
    expect(rows.map((r) => r.snapshot_date)).toEqual(["2025-11-30", "2026-09-04", "2026-09-05"]);
    expect(rows[1]).toMatchObject({
      stocks_eur: 800,
      bonds_eur: 0,
      crypto_eur: 100,
      cash_eur: 100,
    });
  });

  // protects=bond funds count as bonds, matching the portfolio page; fails_when=live portfolio is all stocks
  it("splits the bond holdings out of a live portfolio", () => {
    const rows = allocationHistory([], [{ ...live("2026-09-04"), portfolio_bonds_eur: 300 }]);
    expect(rows[0]).toMatchObject({ stocks_eur: 500, bonds_eur: 300 });
  });

  // protects=live debts reach the chart rows; fails_when=liabilities stay hardcoded to 0
  it("carries live liabilities, and 0 when the view has none", () => {
    const rows = allocationHistory(
      [],
      [{ ...live("2026-09-04"), liabilities_eur: 250 }, live("2026-09-05")],
    );
    expect(rows.map((r) => r.liabilities_eur)).toEqual([250, 0]);
    expect(rows[0]).toMatchObject({ cash_eur: 100, total_eur: 1000 });
  });

  // protects=partial early snapshots do not distort the mix; fails_when=the start date is ignored
  it("leaves out live snapshots before the configured start", () => {
    const rows = allocationHistory([], [live("2026-09-02"), live("2026-09-04")], "2026-09-04");
    expect(rows.map((r) => r.snapshot_date)).toEqual(["2026-09-04"]);
  });

  it("drops imported months that overlap the live snapshots", () => {
    const rows = allocationHistory([hist("2026-09-30")], [live("2026-09-04")]);
    expect(rows.map((r) => r.snapshot_date)).toEqual(["2026-09-04"]);
  });

  const rec = (d: string) => ({ snapshot_date: d, stocks_eur: 70, bonds_eur: 10, cash_eur: 20 });

  // protects=the months between history and live data are filled from statements; fails_when=
  // rebuilt rows are ignored, or override a month the user already imported
  it("fills the months between the imported history and the live snapshots", () => {
    const rows = allocationHistory([hist("2025-11-30")], [live("2026-09-04")], undefined, [
      rec("2025-11-30"),
      rec("2025-12-31"),
      rec("2026-08-31"),
      rec("2026-09-30"),
    ]);
    expect(rows.map((r) => r.snapshot_date)).toEqual([
      "2025-11-30",
      "2025-12-31",
      "2026-08-31",
      "2026-09-04",
    ]);
    expect(rows[0]).toEqual(hist("2025-11-30"));
    expect(rows[1]).toMatchObject({ stocks_eur: 70, bonds_eur: 10, cash_eur: 20, crypto_eur: 0 });
  });

  // H156: the chart skipped the first live days that held bank balances only, but the Breakdown
  // did not, so on those days it showed stocks at 0 next to a chart point that still had them.
  it("skips the same partial first live days as the chart", () => {
    const bankOnly = (d: string) => ({
      snapshot_date: d,
      total_eur: 1100,
      bank_total_eur: 1100,
      portfolio_total_eur: 0,
      crypto_total_eur: 0,
    });
    const snapshots = [bankOnly("2026-10-25"), bankOnly("2026-10-26"), live("2026-11-01")];
    const rebuilt = [rec("2026-09-30"), { ...rec("2026-10-24"), cash_eur: 1100 }];
    const chart = withHistory([], snapshots, undefined, rebuilt).map((r) => r.snapshot_date);
    const alloc = allocationHistory([], snapshots, undefined, rebuilt).map((r) => r.snapshot_date);
    expect(alloc).toEqual(chart);
    expect(alloc).not.toContain("2026-10-25");
  });

  it("uses rebuilt months when there are no snapshots at all", () => {
    const rows = allocationHistory([], [], undefined, [rec("2026-08-31")]);
    expect(rows.map((r) => r.snapshot_date)).toEqual(["2026-08-31"]);
  });

  it("is the imported history alone when there are no snapshots", () => {
    expect(allocationHistory([hist("2025-11-30")], [])).toEqual([hist("2025-11-30")]);
  });
});

describe("monthNetWorth", () => {
  const row = (d: string, total: number) => ({
    snapshot_date: d,
    total_eur: total,
    bank_total_eur: total / 2,
    portfolio_total_eur: total / 2,
    crypto_total_eur: 0,
  });

  it("measures from the day before the month to its end", () => {
    const m = monthNetWorth(
      [row("2026-02-28", 100), row("2026-03-31", 130)],
      "2026-02-28",
      "2026-03-31",
    );
    expect(m?.delta?.total).toBe(30);
  });

  // protects=the parts add up to the total change; fails_when=a debt's growth is left out
  it("counts more debt as a fall", () => {
    const m = monthNetWorth(
      [
        row("2026-02-28", 100),
        {
          ...row("2026-03-31", 80),
          bank_total_eur: 50,
          portfolio_total_eur: 60,
          liabilities_eur: 30,
        },
      ],
      "2026-02-28",
      "2026-03-31",
    );
    expect(m?.delta).toMatchObject({ total: -20, bank: 0, portfolio: 10, debts: -30 });
    const d = m!.delta!;
    expect(d.bank + d.portfolio + d.crypto + d.debts).toBe(d.total);
  });

  it("has no change when nothing precedes the month", () => {
    const m = monthNetWorth([row("2026-03-10", 130)], "2026-02-28", "2026-03-31");
    expect(m?.end.total_eur).toBe(130);
    expect(m?.delta).toBeNull();
  });

  it("is null for a month with no data in it, not a zero change from older data", () => {
    const rows = [row("2026-01-15", 90), row("2026-02-10", 100)];
    expect(monthNetWorth(rows, "2026-02-28", "2026-03-31")).toBeNull();
  });

  it("is null with no rows", () => {
    expect(monthNetWorth([], "2026-02-28", "2026-03-31")).toBeNull();
  });
});
