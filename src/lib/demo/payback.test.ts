import { beforeEach, describe, expect, it } from "vitest";
import { createFakeClient } from "./fake-client";
import { DEMO_USER_ID } from "./generate";

// "This is a payback" in the demo follows preview_payback, apply_payback and undo_payback.
const ACC = "demo-hand-acc";
const row = (ref: string, over: Record<string, unknown> = {}) => ({
  entry_reference: ref,
  account_uid: ACC,
  user_id: DEMO_USER_ID,
  amount: 40,
  personal_amount: 20,
  currency: "EUR",
  booking_date: "2026-10-10",
  credit_debit_indicator: "DBIT",
  flow_type: "spend",
  owed_by: "Nora",
  owed_settled: false,
  payback_contact: null,
  ...over,
});
const credit = (ref: string, amount: number, over: Record<string, unknown> = {}) =>
  row(ref, {
    amount,
    personal_amount: null,
    owed_by: null,
    credit_debit_indicator: "CRDT",
    debtor_name: "Nora Verdi",
    flow_type: "income",
    booking_date: "2026-10-12",
    ...over,
  });

let c: ReturnType<typeof createFakeClient>;
const seed = async (...rows: Array<Record<string, unknown>>) => {
  await c.from("transactions").insert(rows as never);
};
beforeEach(async () => {
  c = createFakeClient(new Date("2026-10-20T12:00:00Z"));
  // Two dollars to the euro: easy to check by hand.
  await c.from("fx_rates").delete().eq("currency", "USD");
  await c
    .from("fx_rates")
    .insert([{ currency: "USD", date: "2026-10-01", rate_to_eur: 0.5 }] as never);
});

type Preview = {
  shares: Array<Record<string, unknown>>;
  not_placed: number;
  currency: string;
};
const preview = async (ref = "pay", contact = "Nora") => {
  const { data, error } = await c.rpc("preview_payback", {
    p_account: ACC,
    p_ref: ref,
    p_contact: contact,
  });
  return error ? error.message : (data as unknown as Preview);
};
const amounts = async (ref = "pay", contact = "Nora") => {
  const p = await preview(ref, contact);
  if (typeof p === "string") throw new Error(p);
  return [p.shares.map((s) => [s["entry_reference"], s["amount"]]), p.not_placed];
};
type Send = { ref: string; amount: number; full?: boolean };
const apply = async (shares: Array<Send>, ref = "pay", contact = "Nora", remember = false) => {
  const { data, error } = await c.rpc("apply_payback", {
    p_account: ACC,
    p_ref: ref,
    p_contact: contact,
    p_shares: shares.map((s) => ({
      account_uid: ACC,
      entry_reference: s.ref,
      amount: s.amount,
      paid_in_full: s.full ?? false,
    })),
    p_remember: remember,
  });
  return error ? error.message : data;
};
const undo = (ref = "pay") =>
  c.rpc("undo_payback", { p_account: ACC, p_ref: ref, p_forget: false });
const open = async (ref: string) => {
  const { data } = await c
    .from("person_shares")
    .select("person, open")
    .eq("account_uid", ACC)
    .eq("entry_reference", ref)
    .order("position");
  return data!.map((r) => [r.person, r.open]);
};
const payment = async (ref: string) =>
  (await c.from("transactions").select("*").eq("account_uid", ACC).eq("entry_reference", ref))
    .data![0]!;

describe("demo: preview_payback", () => {
  it("gives the money to the bill of exactly that amount, else to the oldest first", async () => {
    await seed(
      row("old", { booking_date: "2026-10-01", personal_amount: 10 }),
      row("new"),
      credit("pay", 20),
      credit("more", 35),
      credit("lots", 60),
    );
    expect(await amounts()).toEqual([
      [
        ["old", 0],
        ["new", 20],
      ],
      0,
    ]);
    expect(await amounts("more")).toEqual([
      [
        ["old", 30],
        ["new", 5],
      ],
      0,
    ]);
    expect(await amounts("lots")).toEqual([
      [
        ["old", 30],
        ["new", 20],
      ],
      10,
    ]);
    expect(await amounts("lots", "Nobody Yet")).toEqual([[], 60]);
  });

  it("values a bill in another currency on the day the money came, and asks about a small gap", async () => {
    await seed(
      row("usd", { currency: "USD" }),
      credit("pay", 9.8),
      credit("low", 9.6),
      credit("over", 10.2),
    );
    expect(await preview()).toMatchObject({
      currency: "EUR",
      shares: [{ open: 20, open_value: 10, amount: 9.8, ask_paid_in_full: true }],
    });
    expect(await preview("low")).toMatchObject({ shares: [{ ask_paid_in_full: false }] });
    expect(await preview("over")).toMatchObject({
      shares: [{ amount: 10, ask_paid_in_full: true }],
      not_placed: 0.2,
    });
  });

  it("leaves out refunds, and a bill without an exchange rate", async () => {
    await seed(
      row("refund", { credit_debit_indicator: "CRDT", flow_type: "income" }),
      row("odd", { currency: "XTS" }),
      credit("pay", 20),
    );
    expect(await amounts()).toEqual([[], 20]);
  });

  it("refuses what the database refuses", async () => {
    await seed(
      credit("pay", 20),
      credit("wait", 20, { pending: true }),
      credit("own", 20, { flow_type: "transfer", flow_source: "own_account" }),
      credit("sold", 20, { credit_answer: "sold_investment" }),
      credit("paired", 20, { flow_type: "transfer" }),
      credit("said", 20, { payback_contact: "" }),
    );
    await c.from("transfer_pairs").insert([
      {
        id: "p",
        in_account_uid: ACC,
        in_ref: "paired",
        out_account_uid: "x",
        out_ref: "y",
        status: "confirmed",
      },
    ] as never);
    expect(await preview("pay", " ")).toBe("Contact required");
    expect(await preview("pay", "not assigned")).toBe("Contact required");
    for (const ref of ["none", "wait", "own", "sold", "paired"])
      expect(await preview(ref)).toBe("Payment not found");
    expect(await preview("said")).toBe("Payment already checked");
  });
});

describe("demo: apply_payback", () => {
  it("pays part of an old shared bill, saves its equal parts, and undo opens it again", async () => {
    await seed(row("b", { amount: 60, owed_by: "Nora, Ben" }), credit("pay", 15));
    expect(await apply([{ ref: "b", amount: 15 }])).toEqual({ not_placed: 0, linked: false });
    expect(await open("b")).toEqual([
      ["Nora", 5],
      ["Ben", 20],
    ]);
    expect(await payment("pay")).toMatchObject({ payback_contact: "Nora", flow_type: "transfer" });
    expect((await undo()).data).toEqual({ reopened: 1 });
    expect(await open("b")).toEqual([
      ["Nora", 20],
      ["Ben", 20],
    ]);
    expect(await payment("pay")).toMatchObject({ payback_contact: null, flow_type: null });
  });

  it("closes a dollar bill 'in full', and undo takes the ignored difference back too", async () => {
    await seed(row("usd", { currency: "USD" }), credit("pay", 9.8));
    expect(await apply([{ ref: "usd", amount: 9.8, full: true }])).toMatchObject({ not_placed: 0 });
    expect(await open("usd")).toEqual([["Nora", 0]]);
    expect(await payment("usd")).toMatchObject({ owed_settled: true });
    await undo();
    expect(await open("usd")).toEqual([["Nora", 20]]);
  });

  it("leaves the difference open when it was not in full, and takes a surplus along when it was", async () => {
    await seed(row("usd", { currency: "USD" }), credit("pay", 9.8), credit("over", 10.2));
    await apply([{ ref: "usd", amount: 9.8 }]);
    expect(await open("usd")).toEqual([["Nora", 0.4]]);
    await undo();
    expect(await apply([{ ref: "usd", amount: 10, full: true }], "over")).toMatchObject({
      not_placed: 0,
    });
    expect(await open("usd")).toEqual([["Nora", 0]]);
  });

  it("gives a transfer and a type set by hand back what they were", async () => {
    await seed(
      credit("pay", 20, { flow_type: "transfer", flow_source: "bank" }),
      credit("mine", 20, { flow_source: "user" }),
    );
    for (const ref of ["pay", "mine"]) {
      expect(await apply([], ref)).toMatchObject({ not_placed: 20 });
      await undo(ref);
    }
    expect(await payment("pay")).toMatchObject({ flow_type: "transfer", flow_source: "bank" });
    expect(await payment("mine")).toMatchObject({ flow_type: "income", flow_source: "user" });
  });

  // protects=Undo works for a row from a bank CSV or PDF (first test of the plan)
  it("records and undoes a payment that came from a bank file", async () => {
    const { data } = await c.rpc("add_manual_transaction", {
      p_amount: 20,
      p_description: "Nora Verdi",
      p_direction: "CRDT",
      p_date: "2026-10-12",
      p_source: "Old bank",
    } as never);
    const { account_uid, entry_reference } = (
      data as unknown as Array<{ account_uid: string; entry_reference: string }>
    )[0]!;
    await seed(row("b"));
    const key = { p_account: account_uid, p_ref: entry_reference };
    const { error } = await c.rpc("apply_payback", {
      ...key,
      p_contact: "Nora",
      p_shares: [{ account_uid: ACC, entry_reference: "b", amount: 20 }],
    });
    expect(error).toBeNull();
    expect(await open("b")).toEqual([["Nora", 0]]);
    expect((await c.rpc("undo_payback", { ...key, p_forget: false })).error).toBeNull();
    expect(await open("b")).toEqual([["Nora", 20]]);
    const { data: after } = await c
      .from("transactions")
      .select("flow_type, payback_contact")
      .eq("account_uid", account_uid)
      .eq("entry_reference", entry_reference);
    expect(after).toMatchObject([{ flow_type: "income", payback_contact: null }]);
  });

  it("remembers the payer when asked to", async () => {
    await seed(credit("pay", 20));
    expect(await apply([], "pay", "Nora", true)).toMatchObject({ linked: true });
    const { data } = await c.from("payer_links").select("payer_key, contact");
    expect(data).toMatchObject([{ payer_key: "nora verdi", contact: "Nora" }]);
  });

  it.each<[string, Array<Send>, string]>([
    ["nothing on a bill", [{ ref: "b", amount: 0 }], "Choose an amount"],
    ["an unknown bill", [{ ref: "zz", amount: 1 }], "Payment not found"],
    [
      "somebody else's bill",
      [{ ref: "ben", amount: 1 }],
      "This person does not owe anything on this payment",
    ],
    ["a paid bill", [{ ref: "done", amount: 1 }], "This share is already paid"],
    [
      "no exchange rate",
      [{ ref: "odd", amount: 1 }],
      "There is no exchange rate for the day this payback arrived",
    ],
    ["too much for the bill", [{ ref: "b", amount: 20.01 }], "That is more than is still open"],
    [
      "too much in all",
      [
        { ref: "b", amount: 20 },
        { ref: "b2", amount: 6 },
      ],
      "The shares add up to more than this payment",
    ],
    [
      "in full in one currency",
      [{ ref: "b", amount: 19.9, full: true }],
      "Only a payment in another currency can be counted as paid in full",
    ],
    [
      "in full far off",
      [
        { ref: "usd", amount: 9, full: true },
        { ref: "b", amount: 16 },
      ],
      "The difference is too big to count as paid in full",
    ],
  ])("refuses %s and changes nothing", async (_what, shares, message) => {
    await seed(
      row("b"),
      row("b2"),
      row("ben", { owed_by: "Ben" }),
      row("done", { owed_settled: true }),
      row("odd", { currency: "XTS" }),
      row("usd", { currency: "USD" }),
      credit("pay", 25),
    );
    expect(await apply(shares)).toBe(message);
    expect(await open("b")).toEqual([["Nora", 20]]);
    expect(await open("usd")).toEqual([["Nora", 20]]);
    expect(await payment("pay")).toMatchObject({ payback_contact: null });
  });

  it("refuses a missing list, a missing or long name, and a payment it can't use", async () => {
    await seed(credit("pay", 20), credit("wait", 20, { pending: true }));
    const { error } = await c.rpc("apply_payback", {
      p_account: ACC,
      p_ref: "pay",
      p_contact: "Nora",
      p_shares: null,
    });
    expect(error?.message).toBe("Shares required");
    expect(await apply([], "pay", "")).toBe("Contact required");
    expect(await apply([], "pay", "x".repeat(101))).toBe("Contact name too long");
    expect(await apply([], "wait")).toBe("Payment not found");
    await apply([]);
    expect(await apply([])).toBe("Payment already checked");
  });
});

describe("demo: paybacks a visitor can try", () => {
  it("has a dollar bill paid back within 3%, and a payback wrongly marked as a transfer", async () => {
    c = createFakeClient(new Date("2026-10-20T12:00:00Z"));
    const { data } = await c
      .from("transactions")
      .select("account_uid, entry_reference, debtor_name, flow_type")
      .in("debtor_name", ["SARA CONTI", "CARLA NERI"])
      .order("debtor_name");
    expect(data!.map((r) => r.flow_type)).toEqual(["transfer", "income"]);
    const look = async (i: number, contact: string) =>
      (
        await c.rpc("preview_payback", {
          p_account: data![i]!.account_uid,
          p_ref: data![i]!.entry_reference,
          p_contact: contact,
        })
      ).data as unknown as Preview;
    // Carla sent 25 for a share of 20.
    expect(await look(0, "Carla")).toMatchObject({ shares: [{ amount: 20 }], not_placed: 5 });
    expect((await look(1, "Sara")).shares).toMatchObject([
      { currency: "USD", ask_paid_in_full: true },
    ]);
  });

  it("does not offer a pending payment as a payback", async () => {
    await seed(credit("wait", 20, { pending: true }));
    const { data } = await c.rpc("payback_candidates", { p_days: 60 });
    expect(
      (data as Array<{ entry_reference: string }>).map((r) => r.entry_reference),
    ).not.toContain("wait");
  });
});
