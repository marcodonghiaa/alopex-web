import { useState, type ReactNode } from "react";
import { formatPercent } from "@/lib/locale";
import { Link } from "@tanstack/react-router";
import { Cell, Pie, PieChart, ResponsiveContainer } from "recharts";
import {
  Bitcoin,
  Building2,
  ChevronRight,
  CreditCard,
  Landmark,
  ScrollText,
  Shapes,
} from "lucide-react";
import { shareSummary } from "@/lib/chart-summary";
import { formatDay } from "@/lib/date";
import {
  allocationHistory,
  type HistoryRow,
  type NetWorthRow,
  type ReconstructedRow,
  STOCKS_LABEL,
} from "@/lib/net-worth";
import { formatEur } from "@/lib/transactions";
import { ASSET_COLORS } from "@/lib/asset-colors";
import { tinted } from "@/lib/utils";
import { GroupedList, SectionTitle } from "@/components/ui/grouped-list";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { DetailRow } from "@/components/holdings/holding-row";
import { useMediaQuery } from "@/lib/use-is-mobile";

// Each class opens in a sheet whose link leads to the page that explains it. The stocks row is
// everything in the portfolio that isn't a bond (stocks, ETFs, funds), so it reads as the sum of
// those rows on Portfolio.
const CLASSES = [
  {
    key: "stocks_eur",
    label: STOCKS_LABEL,
    color: ASSET_COLORS.stock,
    icon: Building2,
    to: "/portfolio",
  },
  {
    key: "bonds_eur",
    label: "Bonds",
    color: ASSET_COLORS.bond,
    icon: ScrollText,
    to: "/portfolio",
  },
  { key: "crypto_eur", label: "Crypto", color: ASSET_COLORS.crypto, icon: Bitcoin, to: "/crypto" },
  { key: "cash_eur", label: "Cash", color: ASSET_COLORS.cash, icon: Landmark, to: "/accounts" },
  { key: "other_eur", label: "Unallocated", color: ASSET_COLORS.other, icon: Shapes, to: null },
] as const;

type RowTarget = "/portfolio" | "/crypto" | "/accounts";
const PAGE_NAME: Record<RowTarget, string> = {
  "/portfolio": "Portfolio",
  "/crypto": "Crypto",
  "/accounts": "Accounts",
};

// Intl writes a negative with a hyphen; the hero figure and signed amounts use a real minus.
const realMinus = (text: string) => text.replace("-", "−");

type Line = {
  key: string;
  label: string;
  avatar: ReactNode;
  value: number;
  /** Share of what you hold; none for a negative line. */
  share: number | null;
  /** Change over the chart's range; null when the range starts before any breakdown. */
  change: number | null;
  to: RowTarget | null;
};

const ROW = "flex min-h-16 w-full items-center gap-3 px-4 py-2.5 text-left sm:px-2";

// A breakdown row. With a page behind it, it is a button that opens the class in a sheet (as an
// iOS list drills in), and the sheet's link leads on to that page; the tab bar stays put.
function Row({
  line,
  money,
  rangeLabel,
  wide,
}: {
  line: Line;
  money: (eur: number) => string;
  rangeLabel: string | undefined;
  /** Desktop: the sheet slides in from the side, like Add on Portfolio. */
  wide: boolean;
}) {
  const [open, setOpen] = useState(false);
  const content = (
    <>
      {line.avatar}
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-foreground">{line.label}</span>
        {line.share != null && (
          <span className="block font-figure text-xs text-muted-foreground">
            {formatPercent(line.share)}
          </span>
        )}
      </span>
      <span className="font-figure text-sm text-foreground">{money(line.value)}</span>
    </>
  );
  if (!line.to) return <li className={ROW}>{content}</li>;
  // A change that rounds away to zero gets no sign (Intl keeps one on -0.3: "-€0").
  const signed = (v: number) => {
    const text = money(v);
    return /[1-9]/.test(text) ? `${v > 0 ? "+" : ""}${text}` : money(0);
  };
  return (
    <li>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={`${ROW} transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring sm:rounded-sm`}
      >
        {content}
        <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side={wide ? "right" : "bottom"}
          aria-describedby={undefined}
          className={
            wide
              ? "gap-0 overflow-y-auto bg-background p-6 sm:max-w-md [&>button]:size-11"
              : "max-h-[88dvh] gap-0 overflow-y-auto rounded-t-xl border-0 bg-background px-4 pt-2 pb-[calc(1.5rem+env(safe-area-inset-bottom))] [&>button]:size-11"
          }
        >
          {!wide && (
            <div aria-hidden className="mx-auto mb-3 h-1 w-9 rounded-md bg-muted-foreground/40" />
          )}
          <SheetHeader className="mb-4 flex-row items-center gap-3 space-y-0 pr-10 text-left">
            {line.avatar}
            <SheetTitle className="text-lg leading-snug">{line.label}</SheetTitle>
          </SheetHeader>
          <p className="mb-4 font-figure text-3xl font-semibold text-foreground">
            {money(line.value)}
          </p>
          {(line.share != null || (line.change != null && rangeLabel)) && (
            <dl className="mb-4 divide-y divide-hairline rounded-lg bg-card px-4 text-sm">
              {line.share != null && (
                <DetailRow label="Share of what you hold">
                  <span className="font-figure text-foreground">{formatPercent(line.share)}</span>
                </DetailRow>
              )}
              {line.change != null && rangeLabel && (
                <DetailRow label={rangeLabel}>
                  <span className="font-figure text-foreground">{signed(line.change)}</span>
                </DetailRow>
              )}
            </dl>
          )}
          <GroupedList>
            <Link
              to={line.to}
              className="flex min-h-12 items-center justify-between gap-3 px-4 text-[0.9375rem] text-primary active:bg-accent"
            >
              Open {PAGE_NAME[line.to]}
              <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </GroupedList>
        </SheetContent>
      </Sheet>
    </li>
  );
}

const avatarOf = (color: string, Icon: typeof Shapes) => (
  <span
    aria-hidden
    className="flex size-10 shrink-0 items-center justify-center rounded-full"
    style={tinted(color)}
  >
    <Icon className="size-[1.125rem]" strokeWidth={2} />
  </span>
);

// What net worth is made of: a donut of the mix with each class's share and value beside it,
// for today or for `asOf` (the day being scrubbed on the chart above).
// Shares are of what you hold; debts (and a class below zero) follow as negative lines, so the
// values add up to net worth. Each line's sheet adds its change since `rangeStart` (the chart's
// first day), named `rangeLabel`.
export function AllocationChart({
  history,
  snapshots,
  reconstructed = [],
  asOf,
  rangeStart,
  rangeLabel,
  format = formatEur,
}: {
  history: Array<HistoryRow>;
  snapshots: Array<NetWorthRow>;
  reconstructed?: Array<ReconstructedRow>;
  asOf?: string | undefined;
  rangeStart?: string | undefined;
  rangeLabel?: string | undefined;
  format?: (eur: number) => string;
}) {
  // Asked once here, not per row (each would subscribe to matchMedia on every render).
  const wide = useMediaQuery("(min-width: 768px)");
  const rows = allocationHistory(history, snapshots, undefined, reconstructed);
  const shown = asOf ? rows.filter((r) => r.snapshot_date <= asOf).at(-1) : rows.at(-1);
  // A day before the first row has no mix: say so, and grey out the first row's mix so the card
  // keeps its height while the chart is scrubbed (#148, polish-4 U5).
  const before = !shown;
  const row = shown ?? rows[0];
  if (!row) return null;
  const start = rangeStart ? rows.filter((r) => r.snapshot_date <= rangeStart).at(-1) : undefined;
  const classes = CLASSES.map((c) => ({ ...c, value: row[c.key] ?? 0 }));
  const slices = classes.filter((s) => s.value > 0);
  // A class below zero (overdrawn cash) is a negative line like Debts, out of the donut and shares.
  const below = classes.filter((s) => s.value < 0);
  const gross = slices.reduce((sum, s) => sum + s.value, 0);
  if (gross <= 0) return null;
  const debts = row.liabilities_eur ?? 0;
  const money = (eur: number) => realMinus(format(eur));

  const lines: Array<Line> = [...slices, ...below].map((c) => ({
    key: c.key,
    label: c.label,
    avatar: avatarOf(c.color, c.icon),
    value: c.value,
    share: c.value > 0 ? c.value / gross : null,
    change: start ? c.value - (start[c.key] ?? 0) : null,
    to: c.to,
  }));
  if (debts > 0)
    lines.push({
      key: "debts",
      label: "Debts",
      avatar: (
        <span
          aria-hidden
          className="flex size-10 shrink-0 items-center justify-center rounded-full bg-negative/10 text-negative"
        >
          <CreditCard className="size-[1.125rem]" strokeWidth={2} />
        </span>
      ),
      value: -debts,
      share: null,
      change: start ? -(debts - (start.liabilities_eur ?? 0)) : null,
      to: "/accounts",
    });

  return (
    <section aria-labelledby="allocation-title">
      {/* Title above the list, like every grouped list (DESIGN.md "Section titles sit above"). */}
      <SectionTitle id="allocation-title">Breakdown</SectionTitle>
      {/* No "As of" line: a stale sync is flagged at the top of the page. */}
      {before && (
        <p className="pb-2 text-xs text-muted-foreground">
          No breakdown before {formatDay(row.snapshot_date)}.
        </p>
      )}

      <div
        inert={before}
        className={`flex flex-col items-center overflow-hidden rounded-lg bg-card sm:flex-row sm:justify-center sm:gap-6 sm:p-4 lg:gap-10 lg:p-6 ${before ? "opacity-30" : ""}`}
      >
        {/* Phones drop the donut: the rows carry each share, and the colours alone say nothing. */}
        <div
          className="hidden size-36 shrink-0 sm:block lg:size-48"
          role="img"
          aria-label={shareSummary(
            "Breakdown",
            slices.map((s) => ({ label: s.label, value: s.value })),
          )}
        >
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={slices}
                dataKey="value"
                nameKey="label"
                innerRadius="62%"
                outerRadius="100%"
                startAngle={90}
                endAngle={-270}
                stroke="var(--color-card)"
                strokeWidth={2}
                isAnimationActive={false}
              >
                {slices.map((s) => (
                  <Cell key={s.key} fill={s.color} />
                ))}
              </Pie>
            </PieChart>
          </ResponsiveContainer>
        </div>

        {/* Capped beside the donut so each label and its value stay a pair on a wide screen. */}
        <ul className="w-full min-w-0 flex-1 divide-y divide-hairline sm:max-w-md">
          {lines.map((line) => (
            <Row key={line.key} line={line} money={money} rangeLabel={rangeLabel} wide={wide} />
          ))}
        </ul>
      </div>
    </section>
  );
}
