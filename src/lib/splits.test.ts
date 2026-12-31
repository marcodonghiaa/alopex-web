import { describe, expect, it, vi } from "vitest";
import { cappedClient } from "@/test/capped-client";

// The demo client mirrors the real tables and views, and the demo data holds one split (Giulia).
vi.mock("@/integrations/supabase/client", async () => {
  const { createFakeClient } = await import("@/lib/demo/fake-client");
  return { supabase: createFakeClient(new Date("2026-11-08T12:00:00Z")) };
});

import {
  nameProblem,
  contactsFrom,
  equalSplit,
  togglePerson,
  splitProblem,
  evenShare,
  fetchSplitContacts,
  fetchSplits,
  joinNames,
  money,
  netOwed,
  NO_NAME,
  peopleFrom,
  parseNames,
  type SplitRow,
} from "./splits";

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

describe("splits", () => {
  it("parses and joins comma-separated names", () => {
    expect(parseNames(" Anna , ,Luca M ")).toEqual(["Anna", "Luca M"]);
    expect(parseNames(null)).toEqual([]);
    expect(joinNames(["Anna", "Luca M"])).toBe("Anna, Luca M");
    expect(joinNames([])).toBeNull();
  });

  it("splits evenly to the cent", () => {
    expect(evenShare(20, 3)).toBe(6.67);
    expect(evenShare(20, 2)).toBe(10);
  });

  // protects=no cent lost when a bill is shared; fails_when=the parts don't add up to the payment
  it("gives everyone an equal share, and the first names the cents left over", () => {
    expect(equalSplit(80, ["Anna", "Ben", "Carla"])).toEqual({
      mine: 20,
      shares: [
        { person: "Anna", amount: 20 },
        { person: "Ben", amount: 20 },
        { person: "Carla", amount: 20 },
      ],
    });
    expect(equalSplit(10, ["Anna", "Ben"])).toEqual({
      mine: 3.33,
      shares: [
        { person: "Anna", amount: 3.34 },
        { person: "Ben", amount: 3.33 },
      ],
    });
    expect(equalSplit(10, [])).toEqual({ mine: 10, shares: [] });
  });

  // protects=a split that can't be saved says what to correct; fails_when=a wrong total, a missing
  // name or a share under what was already paid passes
  it("says what is wrong with a split, or nothing when it can be saved", () => {
    const lunch = (anna: number | null, mine: number | null = 20) => ({
      mine,
      shares: [
        { person: "Anna", amount: anna },
        { person: "Ben", amount: 20 },
        { person: "Carla", amount: 20 },
      ],
    });
    const paid = new Map([["anna", 15]]);
    const problem = (parts: Parameters<typeof splitProblem>[1]) =>
      splitProblem(80, parts, paid, "EUR");
    expect(problem(lunch(20))).toBeNull();
    expect(splitProblem(80, { mine: 40, shares: [] }, new Map(), "EUR")).toBe(
      "Add who owes the rest.",
    );
    expect(problem(lunch(25))).toBe("€5.00 too much: the amounts must add up to €80.00.");
    expect(problem(lunch(15))).toBe("€5.00 left to share: the amounts must add up to €80.00.");
    expect(problem(lunch(20.01))).toMatch(/^€0\.01 too much/);
    expect(problem(lunch(null))).toBe("Enter an amount for Anna.");
    expect(problem(lunch(20, null))).toBe("Enter an amount for you, 0 if none of it is yours.");
    expect(problem(lunch(0, 40))).toBe("Anna needs an amount above zero.");
    expect(problem(lunch(10, 30))).toBe(
      "Anna already paid €15.00. Their share can't be less than that.",
    );
    // Nobody who paid can be left out.
    expect(problem({ mine: 60, shares: [{ person: "Ben", amount: 20 }] })).toBe(
      "Someone who already paid is missing from this split.",
    );
  });

  // protects=equal shares by default, and amounts you typed; fails_when=adding a person resets them
  it("shares again when people change, and keeps the amounts you typed", () => {
    const amounts = (e: ReturnType<typeof togglePerson>) => [
      e.mine,
      ...e.shares.map((s) => [s.person, s.amount]),
    ];
    const none = { mine: 80, shares: [] };
    const anna = togglePerson(80, none, "Anna");
    expect(amounts(anna)).toEqual([40, ["Anna", 40]]);
    const both = togglePerson(80, anna, "Ben");
    expect(amounts(both)).toEqual([26.67, ["Anna", 26.67], ["Ben", 26.66]]);
    expect(amounts(togglePerson(80, both, "anna"))).toEqual([40, ["Ben", 40]]);
    // An old bill with your part known: that part stays, the rest is shared.
    const old = togglePerson(80, { mine: 20, shares: [] }, "Anna");
    expect(amounts(old)).toEqual([20, ["Anna", 60]]);
    expect(amounts(togglePerson(80, old, "Ben"))).toEqual([20, ["Anna", 30], ["Ben", 30]]);
    // Amounts typed by hand: a new person gets what is left, the others stay.
    const typed = { mine: 20, shares: [{ person: "Anna", amount: 25 }] };
    typed.shares.push({ person: "Ben", amount: 15 });
    expect(amounts(togglePerson(80, typed, "Carla"))).toEqual([
      20,
      ["Anna", 25],
      ["Ben", 15],
      ["Carla", 20],
    ]);
    expect(amounts(togglePerson(80, typed, "Ben"))).toEqual([20, ["Anna", 25]]);
  });

  // protects=saved contacts; fails_when=names repeat by case or lose their most-used order
  it("lists past names once, most used first", () => {
    expect(
      contactsFrom([
        { owed_by: "Luca M" },
        { owed_by: "anna, luca m" },
        { owed_by: null },
        { owed_by: "Bea" },
        { owed_by: "Anna" },
      ]),
    ).toEqual(["anna", "Luca M", "Bea"]);
  });

  // protects=who-owes-what totals; fails_when=a paid share counts, or a part payment doesn't lower it
  it("totals what each person still owes", () => {
    const luca = { person: "Luca", person_key: "luca" };
    const bea = { person: "Bea", person_key: "bea" };
    const people = peopleFrom([
      row(),
      row({ person: "anna", people: 2, owed: 20, paid: 15, open: 5, open_eur: 5 }),
      row({ person: NO_NAME, person_key: "not assigned" }),
      row({ ...luca, people: 2, open: 10, open_eur: 10 }),
      row({ ...luca, paid: 20, open: 0, open_eur: 0 }),
      // A split refund: there you owe her.
      row({ ...bea, open_eur: 20.004 }),
      row({ ...bea, open_eur: -20 }),
    ]);
    expect(people.map((p) => [p.name, p.open, p.rows.length])).toEqual([
      ["Anna", 25, 2],
      [NO_NAME, 20, 1],
      ["Luca", 10, 2],
      ["Bea", 0, 2],
    ]);
  });
});

describe("fetching splits", () => {
  it("reads saved contacts and open splits", async () => {
    expect(await fetchSplitContacts()).toContain("Giulia");
    const splits = await fetchSplits();
    expect(splits.length).toBeGreaterThan(0);
    expect(splits.every((r) => r.owed_eur > 0)).toBe(true);
    expect(peopleFrom(splits)[0]?.name).toBe("Giulia");
  });

  // protects=no double counting with Splitwise; fails_when=a charge matched to a Splitwise expense
  // or moved to transfers still shows as a split bill
  it("leaves out charges matched to Splitwise and transfers", async () => {
    const { supabase } = await import("@/integrations/supabase/client");
    const [first, second] = await fetchSplits();
    await supabase
      .from("transactions")
      .update({ import_batch_id: "batch-1" })
      .eq("entry_reference", first!.entry_reference!);
    await supabase
      .from("transactions")
      .update({ flow_type: "transfer" })
      .eq("entry_reference", second!.entry_reference!);
    const refs = (await fetchSplits()).map((r) => r.entry_reference);
    expect(refs).not.toContain(first!.entry_reference);
    expect(refs).not.toContain(second!.entry_reference);
  });
});

// One bill in the demo client, split and settled the way the app does it.
describe("fetching a split per person", () => {
  const key = { account_uid: "acc-split", entry_reference: "lunch" };
  const addBill = async (over: Record<string, unknown> = {}) => {
    const { supabase } = await import("@/integrations/supabase/client");
    await supabase.from("transactions").insert({
      ...key,
      amount: 80,
      personal_amount: 20,
      currency: "EUR",
      booking_date: "2026-11-07",
      credit_debit_indicator: "DBIT",
      creditor_name: "Osteria",
      flow_type: "spend",
      owed_by: "Anna, Ben, Carla",
      owed_settled: false,
      ...over,
    } as never);
    return supabase;
  };
  const rows = async (ref = key.entry_reference) =>
    (await fetchSplits()).filter((r) => r.entry_reference === ref);

  // An old bill keeps no payments, only which payback settled it.
  // fails_when=the page offers to reopen it, so they owe again while the payback stays recorded
  it("doesn't offer to reopen an old bill that a payback settled", async () => {
    await addBill({ entry_reference: "old-paid-back", owed_by: "Anna", owed_settled: true });
    expect((await rows("old-paid-back"))[0]).toMatchObject({ open: 0, reopen: true });
    const { supabase } = await import("@/integrations/supabase/client");
    await supabase
      .from("transactions")
      .update({ settled_by_account: "acc", settled_by_ref: "p1" } as never)
      .eq("entry_reference", "old-paid-back");
    expect((await rows("old-paid-back"))[0]).toMatchObject({ open: 0, reopen: false });
  });

  // protects=a part payment lowers what that person owes, and only them (the plan's €15 of €20);
  // fails_when=the page reads the bill's one settled flag instead of each person's share
  it("keeps €5 open after a person paid €15 of €20", async () => {
    const supabase = await addBill();
    await supabase.rpc("settle_share", {
      p_account: key.account_uid,
      p_ref: key.entry_reference,
      p_person: "Anna",
      p_amount: 15,
    });
    const [anna, ben] = await rows();
    expect(anna).toMatchObject({
      person: "Anna",
      creditor_name: "Osteria",
      owed: 20,
      paid: 15,
      open: 5,
      open_eur: 5,
      people: 3,
      by_hand: 15,
      hand_payments: 1,
      reopen: true,
    });
    expect(ben).toMatchObject({ person: "Ben", open: 20, by_hand: 0, reopen: false });
  });

  // protects=bills split before names were needed; fails_when=one drops off the page, or gets a name
  // nobody typed
  it("shows an old bill with no name as Not assigned until it gets one", async () => {
    const ref = { ...key, entry_reference: "unnamed" };
    const supabase = await addBill({ ...ref, owed_by: null });
    expect(await rows("unnamed")).toMatchObject([{ person: NO_NAME, open: 60 }]);
    await supabase.rpc("save_split", {
      p_account: ref.account_uid,
      p_ref: "unnamed",
      p_mine: 20,
      p_shares: [{ person: "Dora", amount: 60 }],
    });
    expect(await rows("unnamed")).toMatchObject([{ person: "Dora", open: 60 }]);
  });

  it("lets an old settled bill be reopened, and not a share only a payback paid", async () => {
    await addBill({ entry_reference: "old", owed_by: "Dora", owed_settled: true });
    expect(await rows("old")).toMatchObject([{ paid: 60, open: 0, reopen: true }]);

    const supabase = await addBill({ entry_reference: "paid", owed_by: null });
    await supabase.rpc("save_split", {
      p_account: key.account_uid,
      p_ref: "paid",
      p_mine: 77,
      p_shares: [{ person: "Elio", amount: 3 }],
    });
    await addBill({
      entry_reference: "elio-pays",
      amount: 3,
      personal_amount: null,
      owed_by: null,
      credit_debit_indicator: "CRDT",
      flow_type: "income",
    });
    await supabase.rpc("record_payback", {
      p_account: key.account_uid,
      p_ref: "elio-pays",
      p_contact: "Elio",
    });
    expect(await rows("paid")).toMatchObject([{ paid: 3, open: 0, by_hand: 0, reopen: false }]);
  });
});

describe("fetching splits past the 1000-row cap", () => {
  // protects=no split dropped, and no name or payment missed, on a long history;
  // fails_when=any of the reads stops at the server's row cap
  it("reads every split, with its merchant and what was paid by hand", async () => {
    const { supabase } = await import("@/integrations/supabase/client");
    // 1100 bills, one a day. What was paid by hand comes back last, so an unpaged read misses it.
    const key = (i: number) => ({
      account_uid: "acc",
      entry_reference: `r${String(i).padStart(4, "0")}`,
    });
    const days = Array.from({ length: 1100 }, (_, i) => ({
      ...key(i),
      booking_date: new Date(Date.UTC(2023, 0, 1 + i)).toISOString().slice(0, 10),
      creditor_name: `Shop ${i}`,
    }));
    const fake = cappedClient({
      v_transactions_eur: days,
      person_shares: days.map((d) => ({ ...row({ owed: 10, paid: 1, open: 9 }), ...d })),
      payback_uses: days.map((d, i) => ({
        id: d.entry_reference,
        bill_account: d.account_uid,
        bill_ref: d.entry_reference,
        person_key: "anna",
        kind: "by_hand",
        amount: i === 1099 ? 1 : 0.5,
      })),
    });
    const spy = vi.spyOn(supabase, "from").mockImplementation(fake.client.from as never);
    const splits = await fetchSplits();
    spy.mockRestore();
    expect(splits).toHaveLength(1100);
    expect(splits.find((r) => r.entry_reference === "r0000")?.creditor_name).toBe("Shop 0");
    expect(splits.find((r) => r.entry_reference === "r1099")?.by_hand).toBe(1);
  });

  it("says what to do when the database has no shares yet", async () => {
    const { supabase } = await import("@/integrations/supabase/client");
    const missing = Promise.resolve({
      data: null,
      error: { code: "PGRST205", message: "no table" },
    });
    const q = new Proxy(
      {},
      { get: (_t, k) => (k === "then" ? missing.then.bind(missing) : () => q) },
    );
    const spy = vi.spyOn(supabase, "from").mockReturnValue(q as never);
    await expect(fetchSplits()).rejects.toThrow(/database update first/);
    spy.mockRestore();
  });
});

describe("money with a bad currency code", () => {
  it("#7 writes it as text instead of throwing", () => {
    expect(money(12.5, "XX1")).toBe("12.50 XX1");
  });
});

// protects=Who owes you leads with the net and names its direction (#10);
// fails_when=the net sign flips, or a settled balance reads as a debt
describe("netOwed", () => {
  it("nets what you owe against what is owed to you", () => {
    expect(netOwed(269.5, 22)).toEqual({ label: "Net owed to you", amount: 247.5 });
  });
  it("says you owe when your side is bigger", () => {
    expect(netOwed(10, 40)).toEqual({ label: "Net you owe", amount: 30 });
  });
  it("treats an even or sub-cent balance as settled", () => {
    expect(netOwed(5, 5)).toEqual({ label: "Net owed to you", amount: 0 });
    expect(netOwed(5, 5.004)).toEqual({ label: "Net owed to you", amount: 0 });
  });
});

describe("nameProblem", () => {
  it.each([
    ["Anna, Ben", "One name at a time, without a comma."],
    ["x".repeat(101), "A name can have up to 100 characters."],
    [" not assigned ", "Type the person's name."],
    ["x".repeat(100), null],
    ["Luca M", null],
  ])("%s", (name, problem) => {
    expect(nameProblem(name)).toBe(problem);
  });
});
