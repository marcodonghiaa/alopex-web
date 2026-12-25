import { describe, expect, it, vi } from "vitest";
import {
  asOf,
  axisDateFormatter,
  addDays,
  countsInTotal,
  formatDayMonth,
  isDay,
  monthBounds,
} from "./date";

describe("formatDayMonth", () => {
  it("reads a date-only string as the local day, without the year", () => {
    expect(formatDayMonth("2025-03-01")).toBe("1 Mar");
  });

  it("shows a dash for no date", () => {
    expect(formatDayMonth(null)).toBe("—");
  });
});

describe("axisDateFormatter", () => {
  it("shows day and month on a short range, so daily ticks stay distinct", () => {
    const fmt = axisDateFormatter("2026-09-26", "2026-10-15");
    expect(fmt("2026-09-26")).toBe("26 Sept");
    expect(fmt("2026-09-27")).not.toBe(fmt("2026-09-26"));
  });

  it("shows month and year on a range longer than six months", () => {
    const fmt = axisDateFormatter("2025-01-01", "2026-10-15");
    expect(fmt("2026-03-09")).toBe("Mar 26");
  });

  it("treats a missing range as short", () => {
    expect(axisDateFormatter(undefined, undefined)("2026-10-15")).toBe("15 Oct");
  });

  // protects=the 180-day limit counts calendar days; fails_when=the extra hour of the October
  // clock change makes exactly 180 days look longer
  it("keeps day labels for exactly 180 days across a clock change", () => {
    vi.stubEnv("TZ", "Europe/Rome");
    try {
      expect(axisDateFormatter("2026-06-01", "2026-11-28")("2026-10-15")).toBe("15 Oct");
      expect(axisDateFormatter("2026-06-01", "2026-11-29")("2026-10-15")).toBe("Oct 26");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

// Regression: a weeks-old balance looked current on the Accounts page.
describe("asOf", () => {
  it("dates a balance from before today", () => {
    expect(asOf("2026-11-03", "2026-11-05")).toBe("as of 3 Nov");
    expect(asOf("2025-12-30", "2026-11-05")).toBe("as of 30 Dec 2025");
  });

  it("says nothing for today's balance or none", () => {
    expect(asOf("2026-11-05", "2026-11-05")).toBeNull();
    expect(asOf(null, "2026-11-05")).toBeNull();
  });
});

describe("addDays", () => {
  it("moves a calendar day across months, years and DST changes", () => {
    expect(addDays("2026-03-28", 2)).toBe("2026-03-30");
    expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
  });
});

describe("isDay", () => {
  it("is a real calendar day written YYYY-MM-DD", () => {
    expect(isDay("2026-02-28")).toBe(true);
    expect(isDay("2024-02-29")).toBe(true);
  });

  it("not a day that doesn't exist, another shape, or text around it", () => {
    for (const d of [
      "2026-13-45",
      "2026-02-30",
      "2025-02-29",
      "2026-1-05",
      "zz",
      "",
      "2026-01-05T08",
    ])
      expect(isDay(d)).toBe(false);
  });
});

describe("countsInTotal", () => {
  it("keeps bank balances up to 30 days old and every manual one, like net worth", () => {
    const today = "2026-11-24";
    expect(countsInTotal({ manual: false, snapshot_date: "2026-10-25" }, today)).toBe(true);
    expect(countsInTotal({ manual: false, snapshot_date: "2026-10-24" }, today)).toBe(false);
    expect(countsInTotal({ manual: false, snapshot_date: null }, today)).toBe(false);
    expect(countsInTotal({ manual: true, snapshot_date: "2025-01-01" }, today)).toBe(true);
  });
});

describe("monthBounds", () => {
  it("spans the month", () => {
    expect(monthBounds(new Date(2026, 11, 15))).toEqual({ start: "2026-12-01", end: "2027-01-01" });
  });
});
