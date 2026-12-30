import { useState, type ReactNode } from "react";
import { ChevronDown, TriangleAlert } from "lucide-react";
import { formatMoney } from "@/lib/transactions";
import type { ReviewGroup } from "@/lib/transfer-review";
import type { ReviewChoice } from "./mutations";

// 44px, 4px corners (no pills); on a phone the two answers share the row under the name.
const BUTTON =
  "min-h-11 flex-1 shrink-0 rounded-sm bg-muted px-3 text-xs font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-50 sm:flex-none";

const countLabel = (direction: ReviewGroup["direction"]) =>
  direction === "mixed" ? "Not a transfer" : `Count as ${direction}`;

// Rows whose category and flow disagree (a "Transfer" counted as spend, an "Income" left out as a
// transfer), one line per merchant. The answer also becomes a rule for that merchant's future rows.
export function ReviewSection({
  groups,
  savingKey,
  onDecide,
  credits,
  startOpen = false,
}: {
  groups: Array<ReviewGroup>;
  savingKey: string | undefined;
  onDecide: (group: ReviewGroup, choice: ReviewChoice) => void;
  /** The part about unexplained credits, how many wait for an answer, and a title for when none do. */
  credits?: { due: number; title: string; content: ReactNode } | undefined;
  /** Open from the start, for a link that leads to this card. */
  startOpen?: boolean | undefined;
}) {
  const [open, setOpen] = useState(startOpen);
  if (groups.length === 0 && !credits) return null;
  const count = groups.length + (credits?.due ?? 0);
  // Collapsed by default behind a quiet header (iOS view board): there, not pushy.
  return (
    <section className="mb-6 overflow-hidden rounded-lg bg-card">
      <h2>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex min-h-12 w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold text-foreground sm:px-5"
        >
          {count > 0 && <TriangleAlert aria-hidden className="size-4 shrink-0 text-warning" />}
          <span className="flex-1">{count > 0 ? `To review (${count})` : credits?.title}</span>
          <ChevronDown
            aria-hidden
            className={`size-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
          />
        </button>
      </h2>
      {open && (
        <>
          {credits?.content}
          {groups.length > 0 && (
            <>
              <p className="-mt-1 px-4 pb-3 text-xs text-muted-foreground sm:px-5">
                Category and counting disagree. Your answer applies to future ones too.
              </p>
              <ul className="divide-y border-t">
                {groups.map((g) => (
                  <li key={g.key} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                    <div className="min-w-0 basis-full sm:basis-auto sm:flex-1">
                      <div className="truncate text-sm font-medium text-foreground">
                        {g.name?.trim() || "No name"}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {g.rows.length} transaction{g.rows.length === 1 ? "" : "s"} ·{" "}
                        {g.totals.map((t) => formatMoney(t.amount, t.currency)).join(" + ")}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={savingKey === g.key}
                      onClick={() => onDecide(g, "transfer")}
                      className={BUTTON}
                    >
                      It's a transfer
                    </button>
                    <button
                      type="button"
                      disabled={savingKey === g.key}
                      onClick={() => onDecide(g, "count")}
                      className={BUTTON}
                    >
                      {countLabel(g.direction)}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}
