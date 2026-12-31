import { describe, expect, it } from "vitest";
import { createFakeClient } from "./fake-client";
import { DEMO_USER_ID } from "./generate";

// The demo keeps the same books on a split payment as the database: who owes what, what is paid.
const ACC = "demo-split-acc";
const row = (ref: string, over: Record<string, unknown> = {}) => ({
  entry_reference: ref,
  account_uid: ACC,
  user_id: DEMO_USER_ID,
  amount: 80,
  personal_amount: 20,
  currency: "EUR",
  booking_date: "2026-10-10",
  credit_debit_indicator: "DBIT",
  flow_type: "spend",
  owed_by: "Nora, Ben, Carla",
  owed_settled: false,
  ...over,
});

let c: ReturnType<typeof createFakeClient>;
const seed = async (...rows: Array<Record<string, unknown>>) => {
  c = createFakeClient(new Date("2026-10-20T12:00:00Z"));
  await c.from("transactions").insert(rows as never);
};
const shares = async (ref = "b") => {
  const { data } = await c
    .from("person_shares")
    .select("person, owed, paid, open, open_eur")
    .eq("account_uid", ACC)
    .eq("entry_reference", ref)
    .order("position");
  return data!.map((r) => [r.person, r.owed, r.paid, r.open]);
};
const bill = async (ref = "b") =>
  (
    await c
      .from("transactions")
      .select("personal_amount, owed_by, owed_settled, settled_at")
      .eq("account_uid", ACC)
      .eq("entry_reference", ref)
      .single()
  ).data!;
const save = async (mine: number, people: Array<[string, number]>, ref = "b") =>
  (
    await c.rpc("save_split", {
      p_account: ACC,
      p_ref: ref,
      p_mine: mine,
      p_shares: people.map(([person, amount]) => ({ person, amount })),
    })
  ).error?.message ?? null;
const settle = async (person: string, amount?: number, ref = "b") =>
  (
    await c.rpc("settle_share", {
      p_account: ACC,
      p_ref: ref,
      p_person: person,
      ...(amount === undefined ? {} : { p_amount: amount }),
    })
  ).error?.message ?? null;
const settleAll = async (settled: boolean, ref = "b") =>
  (
    await c.rpc("settle_splits", {
      p_rows: [{ account_uid: ACC, entry_reference: ref }],
      p_settled: settled,
    })
  ).error?.message ?? null;

describe("demo: a split saved before amounts per person", () => {
  it("owes equal parts to the cent, and is paid in full or not at all", async () => {
    await seed(
      row("b", { amount: 10, personal_amount: 0 }),
      row("done", { owed_settled: true }),
      row("nobody", { owed_by: null }),
      row("whole", { personal_amount: 80 }),
      row("moved", { flow_type: "transfer" }),
      row("imported", { import_batch_id: "batch" }),
    );
    expect(await shares()).toEqual([
      ["Nora", 3.34, 0, 3.34],
      ["Ben", 3.33, 0, 3.33],
      ["Carla", 3.33, 0, 3.33],
    ]);
    expect(await shares("done")).toEqual([
      ["Nora", 20, 20, 0],
      ["Ben", 20, 20, 0],
      ["Carla", 20, 20, 0],
    ]);
    expect(await shares("nobody")).toEqual([["Not assigned", 60, 0, 60]]);
    for (const ref of ["whole", "moved", "imported"]) expect(await shares(ref)).toEqual([]);
  });

  it("counts a split refund the other way in euros", async () => {
    await seed(row("b", { credit_debit_indicator: "CRDT", owed_by: "Nora" }));
    const { data } = await c.from("person_shares").select("open, open_eur").eq("account_uid", ACC);
    expect(data).toMatchObject([{ open: 60, open_eur: -60 }]);
  });
});

describe("demo: save_split", () => {
  it("saves each person's amount and your part", async () => {
    await seed(row("b", { personal_amount: null, owed_by: null }));
    expect(
      await save(15, [
        ["Nora", 25],
        [" Ben ", 40],
      ]),
    ).toBeNull();
    expect(await shares()).toEqual([
      ["Nora", 25, 0, 25],
      ["Ben", 40, 0, 40],
    ]);
    expect(await bill()).toMatchObject({ personal_amount: 15, owed_by: "Nora, Ben" });
    // Saved again without Ben: he is gone.
    expect(await save(15, [["Nora", 65]])).toBeNull();
    expect(await shares()).toEqual([["Nora", 65, 0, 65]]);
  });

  it("refuses what the database refuses, and changes nothing", async () => {
    await seed(row("b"), row("done", { owed_settled: true }), row("sw", { import_batch_id: "x" }));
    expect(await save(80, [])).toBe("Every share needs a name");
    expect(await save(20, [[" ", 60]])).toBe("Every share needs a name");
    expect(await save(20, [["A".repeat(101), 60]])).toBe("A name can have up to 100 characters");
    expect(await save(20, [["Nora, Ben", 60]])).toBe("A name cannot contain a comma");
    expect(
      await save(20, [
        ["Nora", 30],
        ["nora", 30],
      ]),
    ).toBe("Each person can be on a payment only once");
    expect(await save(80, [["Nora", 0]])).toBe("Every share must be more than zero");
    expect(await save(20, [["Nora", 60]], "none")).toBe("Payment not found");
    expect(await save(20, [["Nora", 60]], "sw")).toMatch(/comes from Splitwise/);
    expect(await save(20, [["Nora", 65]])).toBe(
      "Your part and the shares do not add up to the payment",
    );
    expect(await save(20, [["Nora", 60]], "done")).toBe("Reopen this split first");
    expect(await shares()).toHaveLength(3);
  });

  it("never lets a share go under what was already paid", async () => {
    await seed(row("b"));
    await settle("Nora", 15);
    const less = "A share cannot be less than what was already paid";
    expect(await save(70, [["Nora", 10]])).toBe(less);
    expect(await save(20, [["Ben", 60]])).toBe(less);
    expect(await save(65, [["Nora", 15]])).toBeNull();
    expect(await bill()).toMatchObject({ owed_settled: true });
  });
});

describe("demo: settling by hand", () => {
  it("settles one person in part, then in full, and the bill once everyone paid", async () => {
    await seed(row("b"));
    expect(await settle("nora", 15)).toBeNull();
    expect((await shares())[0]).toEqual(["Nora", 20, 15, 5]);
    expect(await settle("Nora", 6)).toBe("That is more than is still open");
    expect(await settle("Nora")).toBeNull();
    expect((await shares())[0]).toEqual(["Nora", 20, 20, 0]);
    expect(await settle("Nora")).toBe("This share is already paid");
    expect(await bill()).toMatchObject({ owed_settled: false });
    await settle("Ben");
    await settle("Carla");
    expect(await bill()).toMatchObject({ owed_settled: true, settled_at: expect.any(String) });
  });

  it("refuses what the database refuses", async () => {
    await seed(
      row("b"),
      row("nobody", { owed_by: null }),
      row("done", { owed_settled: true }),
      row("sw", { import_batch_id: "x" }),
    );
    expect(await settle("Nora", 0)).toBe("The amount must be more than zero");
    expect(await settle("Nora", 1, "none")).toBe("Payment not found");
    expect(await settle("Nora", 1, "sw")).toMatch(/comes from Splitwise/);
    expect(await settle("Not assigned", 1, "nobody")).toBe("Name who owes this split first");
    expect(await settle("Nora", 1, "done")).toBe("Reopen this split first");
    expect(await settle("Dora")).toBe("This person does not owe anything on this payment");
  });

  it("settles a whole bill, and reopening takes back what was settled by hand", async () => {
    await seed(row("b"));
    await settle("Nora", 15);
    expect(await settleAll(true)).toBeNull();
    expect((await shares()).map((s) => s[3])).toEqual([0, 0, 0]);
    expect(await settleAll(false)).toBeNull();
    expect((await shares()).map((s) => s[2])).toEqual([0, 0, 0]);
    expect(await bill()).toMatchObject({ owed_settled: false, settled_at: null });
  });
});

describe("demo: a payback on shares", () => {
  const credit = (ref: string, amount: number) =>
    row(ref, {
      amount,
      personal_amount: null,
      owed_by: null,
      credit_debit_indicator: "CRDT",
      debtor_name: "Nora Verdi",
      flow_type: "income",
      booking_date: "2026-10-12",
    });
  const record = async (ref: string) =>
    (
      await c.rpc("record_payback", {
        p_account: ACC,
        p_ref: ref,
        p_contact: "Nora",
        p_remember: false,
      })
    ).data;
  const undo = async (ref: string) =>
    (await c.rpc("undo_payback", { p_account: ACC, p_ref: ref, p_forget: false })).data;

  it("pays her open share only, and undo takes back only the payback", async () => {
    await seed(row("b"), credit("pay", 5));
    await settle("Nora", 15);
    expect(await record("pay")).toMatchObject({ settled: ["b"], settled_eur: 5, left_eur: 0 });
    expect(await shares()).toEqual([
      ["Nora", 20, 20, 0],
      ["Ben", 20, 0, 20],
      ["Carla", 20, 0, 20],
    ]);
    expect(await bill()).toMatchObject({ owed_settled: false });
    expect(await undo("pay")).toEqual({ reopened: 1 });
    expect((await shares())[0]).toEqual(["Nora", 20, 15, 5]);
  });

  it("closes the bill with the last share, oldest bill first, and leaves the rest over", async () => {
    await seed(row("b"), row("old", { booking_date: "2026-10-01" }), credit("pay", 30));
    await save(60, [["Nora", 20]]);
    await save(60, [["Nora", 20]], "old");
    expect(await record("pay")).toMatchObject({ settled: ["old"], settled_eur: 20, left_eur: 10 });
    expect(await bill("old")).toMatchObject({ owed_settled: true });
    expect(await shares()).toEqual([["Nora", 20, 0, 20]]);
    // Reopening by hand leaves what a payback paid.
    await settleAll(false, "old");
    expect(await bill("old")).toMatchObject({ owed_settled: true });
    await undo("pay");
    expect(await bill("old")).toMatchObject({ owed_settled: false });
  });

  it("settles nothing on an old bill shared by several people", async () => {
    await seed(row("b"), credit("pay", 20));
    expect(await record("pay")).toMatchObject({ settled: [], left_eur: 20 });
  });

  it("keeps a bill with a payback on it from being deleted", async () => {
    await seed(row("b"), credit("pay", 20));
    await save(60, [["Nora", 20]]);
    await record("pay");
    const remove = async () =>
      (
        await c
          .from("transactions")
          .update({ deleted_at: "2026-10-20T12:00:00Z" })
          .eq("account_uid", ACC)
          .eq("entry_reference", "b")
      ).error?.message ?? null;
    expect(await remove()).toBe("This payment has a payback on it. Undo the payback first.");
    await undo("pay");
    expect(await remove()).toBeNull();
  });
});

describe("demo: changing the payment itself", () => {
  const update = async (patch: Record<string, unknown>) =>
    (
      await c
        .from("transactions")
        .update(patch as never)
        .eq("account_uid", ACC)
        .eq("entry_reference", "b")
    ).error?.message ?? null;

  it("drops the saved amounts when the split no longer fits, until something is paid", async () => {
    await seed(row("b"));
    await save(20, [
      ["Nora", 45],
      ["Ben", 15],
    ]);
    expect(await update({ note: "lunch" })).toBeNull();
    expect((await shares())[0]).toEqual(["Nora", 45, 0, 45]);
    expect(await update({ amount: 100 })).toBeNull();
    expect((await shares())[0]).toEqual(["Nora", 40, 0, 40]);
    await settle("Nora", 10);
    const paid = "Part of this split was already paid. Undo that first, then change it.";
    expect(await update({ personal_amount: null, owed_by: null })).toBe(paid);
    expect(await update({ owed_settled: true })).toBe("Settle this split share by share");
    expect((await shares())[0]).toEqual(["Nora", 40, 10, 30]);
  });
});
