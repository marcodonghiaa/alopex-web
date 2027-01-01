import { beforeEach, describe, expect, it } from "vitest";
import { createFakeClient } from "./fake-client";
import { DEMO_USER_ID } from "./generate";

// "Money to place" in the demo follows unplaced_paybacks, place_payback, dismiss_payback and
// undo_payback.
const ACC = "demo-place-acc";
const row = (ref: string, over: Record<string, unknown> = {}) => ({
  entry_reference: ref,
  account_uid: ACC,
  user_id: DEMO_USER_ID,
  amount: 40,
  personal_amount: null,
  owed_by: null,
  currency: "EUR",
  booking_date: "2026-10-10",
  credit_debit_indicator: "DBIT",
  flow_type: "spend",
  owed_settled: false,
  payback_contact: null,
  ...over,
});
const payback = (ref: string, amount: number, over: Record<string, unknown> = {}) =>
  row(ref, {
    amount,
    credit_debit_indicator: "CRDT",
    debtor_name: "Nora Verdi",
    flow_type: "transfer",
    flow_source: "user",
    payback_contact: "Nora",
    booking_date: "2026-10-12",
    ...over,
  });

let c: ReturnType<typeof createFakeClient>;
const seed = async (...rows: Array<Record<string, unknown>>) => {
  await c.from("transactions").insert(rows as never);
};
const owesInSplitwise = async (...debts: Array<[string, number, string?]>) => {
  await c.from("splitwise_balances").insert(
    debts.map(([group_name, open, currency = "EUR"]) => ({
      group_name,
      person: "Nora",
      balance: -open,
      currency,
      is_me: false,
      basis: "api",
      updated_at: "2026-10-01T09:00:00Z",
      user_id: DEMO_USER_ID,
    })) as never,
  );
};
beforeEach(async () => {
  c = createFakeClient(new Date("2026-10-20T12:00:00Z"));
  // Two dollars to the euro: easy to check by hand.
  await c.from("fx_rates").delete().eq("currency", "USD");
  await c
    .from("fx_rates")
    .insert([{ currency: "USD", date: "2026-10-01", rate_to_eur: 0.5 }] as never);
});

const listed = async (contact = "Nora") =>
  ((await c.rpc("unplaced_paybacks")).data ?? []).filter((p) => p.contact === contact);
const place = async (over: Record<string, unknown> = {}) => {
  const { data, error } = await c.rpc("place_payback", {
    p_account: ACC,
    p_ref: "pay",
    ...over,
  } as never);
  return error ? error.message : data;
};
const onBill = (bill: string, amount?: number) =>
  place({
    p_bill_account: ACC,
    p_bill_ref: bill,
    ...(amount !== undefined && { p_amount: amount }),
  });
const bill = async (ref: string) =>
  (
    await c
      .from("transactions")
      .select("personal_amount, owed_by, owed_settled")
      .eq("account_uid", ACC)
      .eq("entry_reference", ref)
      .single()
  ).data;
const undo = () => c.rpc("undo_payback", { p_account: ACC, p_ref: "pay" });

describe("unplaced_paybacks", () => {
  it("lists a payback that lowered nothing, with what the person still owes on bills", async () => {
    await seed(row("bar", { personal_amount: 25, owed_by: "Nora" }), payback("pay", 20));
    expect(await listed()).toEqual([
      {
        account_uid: ACC,
        entry_reference: "pay",
        booking_date: "2026-10-12",
        contact: "Nora",
        currency: "EUR",
        amount: 20,
        not_placed: 20,
        on_bills: 15,
        to_splitwise: 0,
      },
    ]);
  });
  it("offers Splitwise only what the bills cannot take, up to what is owed there", async () => {
    await owesInSplitwise(["Casa", 3]);
    await seed(row("bar", { personal_amount: 25, owed_by: "Nora" }), payback("pay", 20));
    expect(await listed()).toMatchObject([{ on_bills: 15, to_splitwise: 3 }]);
  });
  it("leaves out ordinary income, 'not a payback', and paybacks already on a bill", async () => {
    await seed(
      row("bar", { personal_amount: 20, owed_by: "Nora" }),
      payback("income", 9, { payback_contact: null, flow_type: "income" }),
      payback("no", 9, { payback_contact: "" }),
      payback("pay", 20, { payback_contact: null, flow_type: "income" }),
    );
    await c.rpc("apply_payback", {
      p_account: ACC,
      p_ref: "pay",
      p_contact: "Nora",
      p_shares: [{ account_uid: ACC, entry_reference: "bar", amount: 20 }],
    });
    expect(await listed()).toEqual([]);
    expect(await listed("")).toEqual([]);
  });
  it("leaves out a payback that closed an old bill whole", async () => {
    await seed(
      row("bar", {
        personal_amount: 20,
        owed_by: "Nora",
        owed_settled: true,
        settled_by_account: ACC,
        settled_by_ref: "pay",
      }),
      payback("pay", 30),
    );
    expect(await listed()).toEqual([]);
  });
});

describe("place_payback on a payment", () => {
  it("pays the person's open share first; the rest lowers the user's own part", async () => {
    await seed(row("bar", { personal_amount: 25, owed_by: "Nora" }), payback("pay", 20));
    expect(await onBill("bar")).toEqual({ placed: 20, not_placed: 0 });
    expect(await bill("bar")).toMatchObject({
      personal_amount: 20,
      owed_by: "Nora",
      owed_settled: true,
    });
    expect(await listed()).toEqual([]);
  });
  it("puts only the given amount, and the rest stays listed", async () => {
    await seed(row("bar", { personal_amount: 25, owed_by: "Nora" }), payback("pay", 20));
    expect(await onBill("bar", 15)).toEqual({ placed: 15, not_placed: 5 });
    expect(await bill("bar")).toMatchObject({ personal_amount: 25, owed_settled: true });
    expect(await listed()).toMatchObject([{ not_placed: 5, on_bills: 0 }]);
  });
  it("takes a payment that was never split, and undo leaves it never split", async () => {
    await seed(row("solo"), payback("pay", 12));
    await onBill("solo");
    expect(await bill("solo")).toMatchObject({
      personal_amount: 28,
      owed_by: "Nora",
      owed_settled: true,
    });
    await undo();
    expect(await bill("solo")).toMatchObject({
      personal_amount: null,
      owed_by: null,
      owed_settled: false,
    });
    expect(await listed()).toEqual([]);
  });
  it("undo of extra money on a split bill gives back the own part and the open share", async () => {
    await seed(row("bar", { personal_amount: 20, owed_by: "Ben, Nora" }), payback("pay", 13));
    expect(await onBill("bar")).toEqual({ placed: 13, not_placed: 0 });
    expect(await bill("bar")).toMatchObject({
      personal_amount: 17,
      owed_by: "Ben, Nora",
      owed_settled: false,
    });
    await undo();
    expect(await bill("bar")).toMatchObject({
      personal_amount: 20,
      owed_by: "Ben, Nora",
      owed_settled: false,
    });
  });
  it("undo keeps the own part Splitwise gave the bill since", async () => {
    await seed(row("bar"), payback("pay", 12));
    await onBill("bar");
    await c
      .from("transactions")
      .update({ import_batch_id: "b", personal_amount: 10 })
      .eq("entry_reference", "bar");
    await undo();
    expect(await bill("bar")).toMatchObject({ personal_amount: 10 });
  });
  it("undo leaves a bill alone that is now smaller than what the others owe", async () => {
    await seed(row("bar", { personal_amount: 10, owed_by: "Ben" }), payback("pay", 5));
    await onBill("bar");
    expect(await bill("bar")).toMatchObject({ personal_amount: 5 });
    await c
      .from("transactions")
      .update({ import_batch_id: "b", amount: 20, personal_amount: 0 })
      .eq("entry_reference", "bar");
    await undo();
    expect(await bill("bar")).toMatchObject({ personal_amount: 0, owed_by: "Ben, Nora" });
  });
  it("stops at what fits, and uses the rate of the day the payback came", async () => {
    await seed(row("diner", { currency: "USD" }), payback("pay", 30));
    expect(await onBill("diner", 21)).toBe("That is more than fits on this payment");
    expect(await onBill("diner")).toEqual({ placed: 20, not_placed: 10 });
    expect(await bill("diner")).toMatchObject({ personal_amount: 0 });
    expect(await onBill("diner")).toBe("Nothing of your own part is left on this payment");
  });
  it.each([
    ["pending", { pending: true }],
    ["a transfer", { flow_type: "transfer" }],
    ["refunded", { flow_type: "refunded" }],
    ["linked to Splitwise", { import_batch_id: "batch" }],
    ["money in", { credit_debit_indicator: "CRDT", flow_type: "income" }],
  ])("refuses a payment that is %s", async (_what, over) => {
    await seed(row("bar", over), payback("pay", 12));
    expect(await onBill("bar")).toBe("This payment cannot take money from a payback");
  });
  it("refuses with the database's words", async () => {
    await seed(
      row("bar"),
      row("unnamed", { personal_amount: 20 }),
      row("closed", { personal_amount: 20, owed_by: "Ben", owed_settled: true }),
      row("nowhere", { currency: "XXX" }),
      payback("pay", 12),
      payback("two", 12, { payback_contact: "Nora, Ben" }),
      payback("nobody", 12, { payback_contact: "Not assigned" }),
    );
    expect(await onBill("bar", 0)).toBe("Choose an amount");
    expect(await onBill("bar", 0.001)).toBe("Choose an amount");
    expect(await onBill("bar", 12.01)).toBe("That is more than is left of this payback");
    expect(await onBill("gone")).toBe("Payment not found");
    expect(await onBill("unnamed")).toBe("Name who owes this split first");
    expect(await onBill("closed")).toBe("Reopen this split first");
    expect(await onBill("nowhere")).toBe(
      "There is no exchange rate for the day this payback arrived",
    );
    expect(await place({ p_ref: "gone" })).toBe("Payment not found");
    expect(await place({ p_ref: "two" })).toBe("A name cannot contain a comma");
    expect(await place({ p_ref: "nobody" })).toBe("Contact required");
    await onBill("bar");
    expect(await onBill("bar")).toBe("Nothing is left of this payback");
  });
});

describe("place_payback to Splitwise", () => {
  const send = (amount?: number) =>
    place({ p_splitwise: true, ...(amount !== undefined && { p_amount: amount }) });
  it("fills the groups by name, each in its own currency, and does not count them twice", async () => {
    await owesInSplitwise(["Viaggio", 18, "USD"], ["Casa", 5]);
    await seed(payback("pay", 20));
    expect(await send(10)).toEqual({
      placed: 10,
      not_placed: 10,
      splitwise: [
        { group_name: "Casa", currency: "EUR", amount: 5 },
        { group_name: "Viaggio", currency: "USD", amount: 10 },
      ],
    });
    expect(await listed()).toMatchObject([{ not_placed: 10, to_splitwise: 4 }]);
  });
  it("undo frees what was sent there", async () => {
    await owesInSplitwise(["Casa", 5]);
    await seed(payback("pay", 5), payback("next", 5));
    await send();
    expect(await listed()).toMatchObject([{ entry_reference: "next", to_splitwise: 0 }]);
    await undo();
    expect(await listed()).toMatchObject([{ entry_reference: "next", to_splitwise: 5 }]);
  });
  it("refuses with the database's words", async () => {
    await seed(row("bar", { personal_amount: 25, owed_by: "Nora" }), payback("pay", 20));
    expect(await send()).toBe("This person owes nothing more in Splitwise");
    await owesInSplitwise(["Casa", 3]);
    expect(await send(4)).toBe("That is more than can go to Splitwise");
    expect(await place({ p_splitwise: true, p_bill_ref: "bar" })).toBe(
      "Choose a payment or Splitwise, not both",
    );
    await seed(row("bar2", { personal_amount: 0, owed_by: "Nora" }));
    expect(await send()).toBe(
      "This person still owes on a bill in Alopex. Put the money there first.",
    );
  });
});

describe("dismiss_payback", () => {
  it("takes the rest off the list, once, and undo makes it money in again", async () => {
    await seed(row("bar"), payback("pay", 20));
    await onBill("bar", 15);
    const dismiss = () => c.rpc("dismiss_payback", { p_account: ACC, p_ref: "pay" });
    expect((await dismiss()).data).toEqual({ dismissed: 5 });
    expect(await listed()).toEqual([]);
    expect((await dismiss()).error?.message).toBe("Nothing is left of this payback");
    await undo();
    expect((await dismiss()).error?.message).toBe("Payment not found");
    expect(await bill("bar")).toMatchObject({ personal_amount: null });
  });
});

describe("the demo's own money to place", () => {
  it("has one for each answer: a bill, Splitwise, and a payment to choose", async () => {
    const rows = (await c.rpc("unplaced_paybacks")).data ?? [];
    const by = Object.fromEntries(rows.map((r) => [r.contact, r]));
    expect(by["Ben"]).toMatchObject({ not_placed: 8, on_bills: 20, to_splitwise: 0 });
    expect(by["Sofia"]).toMatchObject({ not_placed: 20, on_bills: 0, to_splitwise: 20 });
    expect(by["Marta"]).toMatchObject({ not_placed: 12.5, on_bills: 0, to_splitwise: 0 });
    expect(rows).toHaveLength(3);
  });
});
