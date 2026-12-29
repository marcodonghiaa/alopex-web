import { describe, expect, it } from "vitest";
import { createFakeClient } from "./fake-client";

// The demo's stand-in for the database view v_unexplained_credits and the function answer_credits.
const NOW = new Date(2026, 9, 19, 12);
const ACC = "demo-acc-main";
type Client = ReturnType<typeof createFakeClient>;

/** A demo database holding only the given credits (no name, no note), so each case stands alone. */
async function withCredits(rows: Array<Record<string, unknown>>): Promise<Client> {
  const c = createFakeClient(NOW);
  await c.from("transactions").delete().neq("entry_reference", "");
  await c.from("transactions").insert(
    rows.map((r) => ({
      account_uid: ACC,
      amount: 200,
      currency: "EUR",
      booking_date: "2026-10-10",
      created_at: "2026-10-10T09:00:00Z",
      credit_debit_indicator: "CRDT",
      flow_type: "uncounted",
      flow_source: "default",
      pending: false,
      ...r,
    })) as never,
  );
  return c;
}
const credits = async (c: Client) =>
  (await c.from("v_unexplained_credits").select("*").order("entry_reference")).data ?? [];
const answer = (c: Client, refs: Array<string>, p_answer: string | null) =>
  c.rpc("answer_credits", {
    p_rows: refs.map((entry_reference) => ({ account_uid: ACC, entry_reference })),
    p_answer,
  });
const stored = async (c: Client, ref: string) =>
  (await c.from("transactions").select("*").eq("entry_reference", ref)).data?.[0];

describe("demo: credits not counted yet", () => {
  it("lists a payment in with no name as waiting, with the question due after four days", async () => {
    const c = await withCredits([
      { entry_reference: "old", booking_date: "2026-10-15" },
      { entry_reference: "young", booking_date: "2026-10-16" },
    ]);
    expect(await credits(c)).toMatchObject([
      { entry_reference: "old", state: "waiting", question_due: true, amount_eur: 200 },
      { entry_reference: "young", state: "waiting", question_due: false, amount_eur: 200 },
    ]);
  });

  it("stores one answer for several payments, and counts them by it", async () => {
    const c = await withCredits([{ entry_reference: "a" }, { entry_reference: "b" }]);
    expect(await answer(c, ["a", "b"], "salary")).toEqual({ data: 2, error: null });
    expect(await credits(c)).toMatchObject([
      { entry_reference: "a", state: "answered", credit_answer: "salary", question_due: false },
      { entry_reference: "b", state: "answered", credit_answer: "salary", question_due: false },
    ]);
    expect(await stored(c, "a")).toMatchObject({
      flow_type: "income",
      flow_source: "answer",
      category: "Income",
      category_source: "rule",
    });
  });

  it("goes back to waiting when the answer is cleared, and drops the category it set", async () => {
    const c = await withCredits([{ entry_reference: "a" }]);
    await answer(c, ["a"], "own_money");
    expect(await stored(c, "a")).toMatchObject({ flow_type: "transfer", category: "Transfer" });
    expect(await answer(c, ["a"], null)).toEqual({ data: 1, error: null });
    expect(await credits(c)).toMatchObject([{ state: "waiting", credit_answer: null }]);
    expect(await stored(c, "a")).toMatchObject({
      flow_type: "uncounted",
      flow_source: "default",
      category: null,
      category_source: null,
    });
  });

  it("keeps a category picked by hand when an answer is given or cleared", async () => {
    const c = await withCredits([
      { entry_reference: "a", category: "Health", category_source: "manual" },
    ]);
    await answer(c, ["a"], "interest");
    expect(await stored(c, "a")).toMatchObject({ category: "Health", category_source: "manual" });
    await answer(c, ["a"], null);
    expect(await stored(c, "a")).toMatchObject({ category: "Health", category_source: "manual" });
  });

  it.each([
    ["an unknown answer", ["a"], "gift", "Unknown answer"],
    ["no payments", [], "salary", "Pick between 1 and 500 payments"],
    ["more than 500 payments", Array(501).fill("a"), "salary", "Pick between 1 and 500 payments"],
    ["a payment that is not there", ["a", "gone"], "salary", "Payment not found"],
    ["money out", ["a", "out"], "salary", "Payment not found"],
    [
      "a payment with a name",
      ["a", "named"],
      "salary",
      "This payment is not waiting for an answer",
    ],
  ])("refuses %s, and changes nothing", async (_, refs, given, message) => {
    const c = await withCredits([
      { entry_reference: "a" },
      { entry_reference: "out", credit_debit_indicator: "DBIT", flow_type: "spend" },
      { entry_reference: "named", debtor_name: "Sample GmbH", flow_type: "income" },
    ]);
    expect(await answer(c, refs, given)).toEqual({ data: null, error: { message, code: "P0001" } });
    expect(await credits(c)).toMatchObject([{ entry_reference: "a", state: "waiting" }]);
  });

  it("records a waiting payment as a payback, and undo asks again", async () => {
    const c = await withCredits([{ entry_reference: "a" }]);
    const row = { p_account: ACC, p_ref: "a" };
    const { error } = await c.rpc("record_payback", { ...row, p_contact: "Sample Friend" });
    expect(error).toBeNull();
    expect(await credits(c)).toMatchObject([{ state: "payback", question_due: false }]);
    await c.rpc("undo_payback", { ...row, p_forget: false });
    expect(await credits(c)).toMatchObject([{ state: "waiting", question_due: true }]);
  });

  it("gives an answered payment its answer back when a payback on it is undone", async () => {
    const c = await withCredits([{ entry_reference: "a" }]);
    await answer(c, ["a"], "salary");
    const row = { p_account: ACC, p_ref: "a" };
    await c.rpc("record_payback", { ...row, p_contact: "Sample Friend" });
    await c.rpc("undo_payback", { ...row, p_forget: false });
    expect(await credits(c)).toMatchObject([
      { state: "answered", credit_answer: "salary", income_kind: "regular" },
    ]);
  });
  it("says a gift is one-off income, and money moved is no income at all", async () => {
    const c = await withCredits([{ entry_reference: "a" }, { entry_reference: "b" }]);
    await answer(c, ["a"], "other_income");
    await answer(c, ["b"], "own_money");
    expect(await credits(c)).toMatchObject([{ income_kind: "one_off" }, { income_kind: null }]);
  });

  describe("once a CSV has a row for the payment", () => {
    /** A Trade Republic file already imported: a sale and one row of each deposit sender. */
    async function withCsv(rows: Array<Record<string, unknown>>) {
      const c = await withCredits(rows);
      await c.from("accounts").update({ bank_name: "Trade Republic" }).eq("uid", ACC);
      for (const t of ["investment_events", "holding_trades"] as const)
        await c.from(t).delete().neq("id", "");
      const event = { source: "trade_republic", event_date: "2026-10-12", amount_eur: 200 };
      await c.from("investment_events").insert([
        { ...event, id: "own", kind: "deposit", sender: "own" },
        { ...event, id: "other", kind: "deposit", sender: "other" },
        { ...event, id: "unknown", kind: "deposit", sender: null, event_date: "2026-10-01" },
      ] as never);
      await c
        .from("holding_trades")
        .insert([{ id: "sale", source: "trade_republic", trade_date: "2026-10-11" }] as never);
      return c;
    }
    const csv = (entry_reference: string, broker_ref: string, more = {}) => ({
      entry_reference,
      broker_ref,
      flow_type: "transfer",
      flow_source: "broker",
      ...more,
    });

    it("says what the CSV says, and that it corrected a different answer", async () => {
      const c = await withCsv([
        csv("a", "trade:sale"),
        csv("b", "event:own", { credit_answer: "salary" }),
        csv("c", "event:other", { flow_type: "income", credit_answer: "other_income" }),
        csv("d", "event:unknown", { flow_type: "uncounted", flow_source: "default" }),
      ]);
      expect(await credits(c)).toMatchObject([
        { state: "csv", csv_says: "sold_investment", csv_corrected: false },
        { state: "csv", csv_says: "own_money", csv_corrected: true },
        { state: "csv", csv_says: "other_income", csv_corrected: false },
        { state: "waiting", csv_says: "deposit", csv_corrected: false },
      ]);
    });
    it("keeps the answer for good when it is put back over the CSV", async () => {
      const c = await withCsv([csv("a", "event:own", { credit_answer: "salary" })]);
      await answer(c, ["a"], "salary");
      expect(await credits(c)).toMatchObject([
        { state: "final", credit_answer: "salary", csv_says: "own_money", csv_corrected: false },
      ]);
      await answer(c, ["a"], "interest");
      expect(await credits(c)).toMatchObject([{ state: "final", credit_answer: "interest" }]);
    });
    it("clears only the answer where the CSV decides", async () => {
      const c = await withCsv([
        csv("a", "event:own", { credit_answer: "salary", category: "Transfer" }),
      ]);
      await answer(c, ["a"], null);
      expect(await credits(c)).toMatchObject([{ state: "csv", credit_answer: null }]);
      expect(await stored(c, "a")).toMatchObject({ flow_type: "transfer", category: "Transfer" });
    });
    it("says when a payment is newer than the last imported row", async () => {
      const c = await withCsv([
        { entry_reference: "a", booking_date: "2026-10-12" },
        { entry_reference: "b", booking_date: "2026-10-13" },
        { entry_reference: "c", account_uid: "demo-acc-card" },
      ]);
      expect(await credits(c)).toMatchObject([
        { last_csv_date: "2026-10-12", after_last_csv: false },
        { last_csv_date: "2026-10-12", after_last_csv: true },
        { last_csv_date: null, after_last_csv: null },
      ]);
    });
  });

  it("leaves out named, hand-made and imported payments, but keeps an answered one", async () => {
    const c = await withCredits([
      { entry_reference: "a", debtor_name: "Someone" },
      { entry_reference: "b", import_batch_id: "batch" },
      { entry_reference: "c", credit_debit_indicator: "DBIT" },
      {
        entry_reference: "d",
        remittance_info: "Late note",
        credit_answer: "salary",
        flow_type: "income",
        flow_source: "answer",
      },
    ]);
    expect((await credits(c)).map((r) => r.entry_reference)).toEqual(["d"]);
  });
  describe("when a payment is changed by hand", () => {
    const change = (c: Client, patch: Record<string, unknown>) =>
      c
        .from("transactions")
        .update(patch as never)
        .eq("entry_reference", "a");

    it("drops the answer when the type is set", async () => {
      const c = await withCredits([{ entry_reference: "a" }]);
      await answer(c, ["a"], "salary");
      await change(c, { flow_type: "transfer", flow_source: "user" });
      expect(await stored(c, "a")).toMatchObject({ flow_type: "transfer", credit_answer: null });
      expect(await credits(c)).toEqual([]);
    });
    it("keeps the answer when the type is emptied", async () => {
      const c = await withCredits([{ entry_reference: "a" }]);
      await answer(c, ["a"], "other_income");
      await change(c, { flow_type: null });
      expect(await stored(c, "a")).toMatchObject({ credit_answer: "other_income" });
    });
    it("refuses to mark a payment as not counted", async () => {
      const c = await withCredits([{ entry_reference: "a", flow_type: "income" }]);
      expect(await change(c, { flow_type: "uncounted" })).toMatchObject({
        data: null,
        error: { message: "Only Alopex marks a payment as not counted yet" },
      });
      expect(await stored(c, "a")).toMatchObject({ flow_type: "income" });
    });
    it.each([
      ["Transfer", "transfer", "user"],
      ["Gifts", "income", "default"],
    ])("takes the category %s as the answer", async (category, flow_type, flow_source) => {
      const c = await withCredits([{ entry_reference: "a" }]);
      await change(c, { category, category_source: "manual" });
      expect(await stored(c, "a")).toMatchObject({ flow_type, flow_source, category });
      expect(await credits(c)).toEqual([]);
    });
    it("still asks after the user said it is not a payback", async () => {
      const c = await withCredits([{ entry_reference: "a" }]);
      await change(c, { payback_contact: "" });
      expect(await credits(c)).toMatchObject([{ state: "waiting", question_due: true }]);
    });
  });

  it("shows the feature in the demo's own data: two to answer, one too new, one a CSV corrected", async () => {
    const rows = await credits(createFakeClient(NOW));
    expect(rows.map((r) => [r.booking_date, r.state, r.question_due, r.csv_corrected])).toEqual([
      ["2026-09-01", "csv", false, true],
      ["2026-10-07", "waiting", true, false],
      ["2026-10-13", "waiting", true, false],
      ["2026-10-17", "waiting", false, false],
    ]);
    expect(rows.every((r) => r.last_csv_date === "2026-10-15")).toBe(true);
  });
});
