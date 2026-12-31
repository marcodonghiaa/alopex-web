import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { NO_NAME, type SplitRow } from "@/lib/splits";
import { OwedView } from "./owed-view";

const row = (over: Partial<SplitRow> = {}): SplitRow => ({
  entry_reference: "r1",
  account_uid: "a1",
  booking_date: "2026-11-01",
  creditor_name: "Pizzeria",
  currency: "EUR",
  person: "Anna",
  person_key: "anna",
  owed: 20,
  paid: 0,
  open: 20,
  owed_eur: 20,
  open_eur: 20,
  people: 1,
  by_hand: 0,
  hand_payments: 0,
  reopen: false,
  ...over,
});
const luca = { person: "Luca M", person_key: "luca m" };
const paid = { paid: 20, open: 0, open_eur: 0 };
const byHand = (amount: number) => ({
  paid: amount,
  open: 20 - amount,
  open_eur: 20 - amount,
  by_hand: amount,
  hand_payments: 1,
  reopen: true,
});

const view = (rows: Array<SplitRow>) => {
  const on = { onSettle: vi.fn(), onReopen: vi.fn(), onSettleAll: vi.fn() };
  render(<OwedView rows={rows} {...on} />);
  return on;
};
const click = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));
const summary = (name: string) => screen.getByText(name).closest("summary")!;

describe("OwedView", () => {
  it("says where split bills come from when there are none", () => {
    view([]);
    expect(screen.getByText(/No split bills yet/)).toBeTruthy();
  });

  // protects=per-person open totals; fails_when=shared bills double count or settled people clutter
  it("lists who still owes, and folds settled people", () => {
    view([
      row(luca),
      row({ ...luca, entry_reference: "r2", people: 2, open: 10, open_eur: 10 }),
      row({ entry_reference: "r2", people: 2, open: 10, open_eur: 10 }),
      row({ entry_reference: "r3", person: "Bea", person_key: "bea", ...paid }),
    ]);
    expect(summary("Luca M")).toHaveTextContent("Owes you · 2 open bills");
    expect(summary("Luca M")).toHaveTextContent("€30.00");
    expect(summary("Anna")).toHaveTextContent("€10.00");
    const settled = screen.getByText("Settled (1)").closest("details")!;
    expect(settled).not.toHaveAttribute("open");
    expect(within(settled).getByText("Bea").closest("summary")).toHaveTextContent("All paid back");
    expect(screen.getAllByText(/shared with 1 more/)).toHaveLength(2);
  });

  it("says when nobody owes anything any more", () => {
    view([row(paid)]);
    expect(screen.getByText("Nobody owes you from split bills.")).toBeTruthy();
  });

  it("shows money going the other way, e.g. a refund of a split bill", async () => {
    view([row({ owed_eur: -20, open_eur: -20 })]);
    expect(summary("Anna")).toHaveTextContent("You owe · 1 open bill");
    await userEvent.click(screen.getByText("Anna"));
    await click(/^Settle: Pizzeria/);
    expect(screen.getByLabelText("You paid Anna (EUR)")).toHaveValue("20");
  });

  // protects=a part payment (the plan's €15 of €20); fails_when=the page shows the share as fully
  // open or fully settled
  it("shows €5.00 open after €15.00 of €20.00", () => {
    view([row({ people: 3, ...byHand(15) }), row({ ...luca, people: 3 })]);
    expect(summary("Anna")).toHaveTextContent("€5.00");
    const anna = summary("Anna").closest("li")!;
    expect(anna).toHaveTextContent("€15.00 of €20.00 paid");
    expect(summary("Luca M")).toHaveTextContent("€20.00");
  });

  it("settles a share in full as filled in, or the part you type", async () => {
    const bill = row();
    const { onSettle } = view([bill]);
    await userEvent.click(screen.getByText("Anna"));
    await click(/^Settle: Pizzeria, 1 Nov, €20\.00/);
    const box = screen.getByLabelText("Anna paid (EUR)");
    expect(box).toHaveValue("20");
    expect(box).toHaveFocus();
    await click("Settle");
    expect(onSettle).toHaveBeenLastCalledWith(bill, undefined);
    expect(screen.queryByLabelText("Anna paid (EUR)")).toBeNull();

    await click(/^Settle: Pizzeria/);
    // What you type replaces the filled-in amount.
    await userEvent.keyboard("12,5{Enter}");
    expect(onSettle).toHaveBeenLastCalledWith(bill, 12.5);
  });

  // An old bill was settled as a whole, with no payments written down.
  // fails_when=reopening it opens Ben's share too without a word
  it("says who else an old settled bill opens again for", async () => {
    const old = { ...paid, people: 2, by_hand: 0, hand_payments: 0, reopen: true };
    const { onReopen } = view([row(old), row({ ...luca, ...old })]);
    await userEvent.click(screen.getByText("Settled (2)"));
    await userEvent.click(screen.getByText("Anna"));
    const anna = within(summary("Anna").closest("li")!);
    await userEvent.click(anna.getByRole("button", { name: /^Reopen bill: Pizzeria/ }));
    expect(onReopen).not.toHaveBeenCalled();
    expect(anna.getByRole("alert")).toHaveTextContent(/Anna €\d+\.00, Luca M €\d+\.00/);
    await userEvent.click(anna.getByRole("button", { name: "Reopen bill" }));
    expect(onReopen).toHaveBeenCalledTimes(1);
  });

  it("refuses more than is open, zero, or an unclear amount, and says why", async () => {
    const { onSettle } = view([row(byHand(15))]);
    await userEvent.click(screen.getByText("Anna"));
    await click(/^Settle: Pizzeria/);
    const box = screen.getByLabelText("Anna paid (EUR)");
    for (const [typed, why] of [
      ["6", "Enter an amount above 0, up to €5.00."],
      ["0", "Enter an amount above 0, up to €5.00."],
      ["1,250", /could mean/],
    ] as const) {
      await userEvent.clear(box);
      await userEvent.type(box, typed);
      await click("Settle");
      expect(screen.getByRole("alert")).toHaveTextContent(why);
      expect(box).toHaveAttribute("aria-invalid", "true");
    }
    expect(onSettle).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // protects=a bill paid in dollars; fails_when=the box takes euros for a dollar amount
  it("settles a foreign bill in its own currency", async () => {
    view([row({ currency: "USD", owed: 22, open: 22 })]);
    await userEvent.click(screen.getByText("Anna"));
    await click(/^Settle: Pizzeria/);
    expect(screen.getByLabelText("Anna paid (USD)")).toHaveValue("22");
  });

  it("settles a bill nobody is named on whole, and says how to settle a part", async () => {
    const bill = row({ person: NO_NAME, person_key: "not assigned" });
    const { onSettle } = view([bill]);
    await userEvent.click(screen.getByText(NO_NAME));
    expect(screen.getByText(/Name who owes it in Transactions/)).toBeTruthy();
    await click(/^Settle: Pizzeria/);
    expect(onSettle).toHaveBeenCalledWith(bill, undefined);
  });

  it("settles every bill a person owes alone", async () => {
    const a = row({ creditor_name: null, booking_date: null });
    const b = row({ entry_reference: "r2" });
    const shared = row({ entry_reference: "r4", people: 2 });
    const done = row({ entry_reference: "r3", ...paid });
    const { onSettleAll } = view([a, b, shared, done]);
    await userEvent.click(screen.getByText("Anna"));
    expect(screen.getByRole("button", { name: /^Settle: Transaction, —/ })).toBeTruthy();
    await click("Settle all 2 with Anna");
    expect(onSettleAll).toHaveBeenCalledWith("Anna", [a, b]);
  });

  // protects=what others paid (Marco's choice: reopen, with a warning); fails_when=reopening one
  // person's share silently removes somebody else's payment
  it("reopens at once when only that payment goes, else first says whose payments go", async () => {
    const alone = row({ entry_reference: "r2", ...byHand(20) });
    const anna = row({ people: 2, ...byHand(15) });
    const { onReopen } = view([alone, anna, row({ ...luca, people: 2, ...byHand(20) })]);
    await userEvent.click(screen.getByText("Anna"));
    const hers = within(summary("Anna").closest("li")!);
    await userEvent.click(
      hers.getByRole("button", { name: /^Reopen bill: Pizzeria, 1 Nov, €20\.00/ }),
    );
    expect(onReopen).toHaveBeenLastCalledWith(alone);

    await click(/^Settle: Pizzeria/);
    await click("Reopen bill");
    expect(onReopen).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Reopening removes/)).toHaveTextContent(
      "Reopening removes what was settled by hand on this bill: Anna €15.00, Luca M €20.00.",
    );
    await click("Cancel");
    expect(screen.queryByText(/Reopening removes/)).toBeNull();
    await click(/^Settle: Pizzeria/);
    await click("Reopen bill");
    await click("Reopen bill");
    expect(onReopen).toHaveBeenLastCalledWith(anna);
  });

  it("offers no reopening where only a payback paid", async () => {
    view([row(paid), row({ entry_reference: "r2" })]);
    await userEvent.click(screen.getByText("Anna"));
    expect(screen.getByText("Paid back ✓")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Reopen/ })).toBeNull();
  });

  // protects=bill day as booked; fails_when=a date-only day is read as UTC midnight
  it("shows a bill's own day west of UTC, not the day before", () => {
    const tz = process.env["TZ"];
    process.env["TZ"] = "America/New_York";
    try {
      view([row({ booking_date: "2026-11-01" })]);
      expect(screen.getByRole("button", { name: /Settle: .*1 Nov/ })).toBeTruthy();
      expect(screen.queryByText(/31 Oct/)).toBeNull();
    } finally {
      if (tz === undefined) delete process.env["TZ"];
      else process.env["TZ"] = tz;
    }
  });
});
