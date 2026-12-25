import { dateLocale } from "@/lib/locale";

// Format a Date's LOCAL calendar day as YYYY-MM-DD. `date.toISOString()`
// converts to UTC first, which shifts the date across midnight in any
// positive UTC-offset zone (e.g. Europe/Dublin in summer) -- the wrong
// value for "which day/month did the user mean".
export function formatISODate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

const SHORT_RANGE_DAYS = 180;

// Daily snapshots need day-level ticks; month-only labels repeat ("Sept 26" x3).
export function axisDateFormatter(
  firstIso: string | undefined,
  lastIso: string | undefined,
): (iso: string) => string {
  const spanDays = firstIso && lastIso ? daysApart(firstIso, lastIso) : 0;
  const options: Intl.DateTimeFormatOptions =
    spanDays > SHORT_RANGE_DAYS
      ? { month: "short", year: "2-digit" }
      : { day: "numeric", month: "short" };
  return (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString(dateLocale(), options);
}

// A day as people read it: 3 Mar 2026.
/** The 1st of `month` and of the month after, as ISO dates. */
export function monthBounds(month: Date): { start: string; end: string } {
  return {
    start: formatISODate(new Date(month.getFullYear(), month.getMonth(), 1)),
    end: formatISODate(new Date(month.getFullYear(), month.getMonth() + 1, 1)),
  };
}

/** A day without its year, "3 Mar", or "—" for none. */
export function formatDayMonth(iso: string | null): string {
  return iso
    ? new Date(`${iso}T00:00:00`).toLocaleDateString(dateLocale(), {
        day: "numeric",
        month: "short",
      })
    : "—";
}

export function formatDay(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString(dateLocale(), {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** "as of 3 Nov" for a balance from before today (the bank didn't sync since), else null. */
export function asOf(snapshotDate: string | null, today: string): string | null {
  if (!snapshotDate || snapshotDate >= today) return null;
  const date = new Date(`${snapshotDate}T00:00:00`);
  return `as of ${date.toLocaleDateString(dateLocale(), {
    day: "numeric",
    month: "short",
    ...(snapshotDate.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
  })}`;
}

/** An ISO day moved by whole days, on the calendar (UTC), so time zones and DST don't shift it. */
export const addDays = (iso: string, days: number): string =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Calendar days from one YYYY-MM-DD to another. Read as UTC, where every day has 24 hours. */
export const daysApart = (fromIso: string, toIso: string): number =>
  (Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000;

/** A real calendar day written YYYY-MM-DD (not 2026-02-30). */
export const isDay = (s: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) &&
  addDays(s, 0) === s;

/**
 * Whether an account's last balance still counts toward the totals. A bank balance not updated
 * for 30 days (a bank left unlinked) drops out, like v_net_worth_daily does; a balance typed in
 * by hand always counts (H098).
 */
export function countsInTotal(
  a: { manual?: boolean | null; snapshot_date: string | null },
  today: string,
): boolean {
  if (a.manual) return true;
  return !!a.snapshot_date && a.snapshot_date > addDays(today, -31);
}
