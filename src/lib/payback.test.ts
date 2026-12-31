import { describe, expect, it } from "vitest";
import {
  appliedMessage,
  debtorsFrom,
  namesLookAlike,
  dismissMessage,
  owesLine,
  paybackMessage,
  namesWithoutRate,
  notPaybackReason,
  payersFrom,
  paybackPlan,
  suggestPaybacks,
  undoChanges,
  withoutToLink,
  type Debtor,
  type PaybackCandidate,
  type PaybackShare,
  type PaymentIn,
} from "@/lib/payback";
import type { GroupSummary } from "@/lib/import/splitwise-balances";
import { NO_NAME, peopleFrom, type SplitPerson, type SplitRow } from "@/lib/splits";

const person = (name: string, open: number): SplitPerson => ({ name, open, rows: [] });
const group = (currency: string, people: GroupSummary["people"]): GroupSummary => ({
  group: "Flat",
  myBalance: 0,
  myBalanceEur: 0,
  currency,
  updatedAt: "2026-11-01",
  people,
  stale: false,
});
const pay = (over: Partial<PaybackCandidate> = {}): PaybackCandidate => ({
  account_uid: "acc",
  entry_reference: "p1",
  booking_date: "2026-11-15",
  amount: 320,
  currency: "EUR",
  amount_eur: 320,
  payer: "MARIO VERDI",
  linked_contact: null,
  ...over,
});
const debtor = (name: string, open: number): Debtor => ({
  name,
  open,
  onSplitwise: 0,
  splitwiseOnly: false,
});

describe("namesLookAlike", () => {
  it.each([
    ["MARIO VERDI", "Marverdi"],
    ["Verdi Mario", "Marverdi"],
    ["Mario Verdi", "marioverdi"],
    ["Anna Rossi", "Anna"],
    ["ANNA  ROSSÌ.", "anna rossi"],
    ["Mario Verdi", "Mar Verdi"],
    ["Maria José García", "Jose Garcia"],
  ])("%s could be %s", (payer, contact) => expect(namesLookAlike(payer, contact)).toBe(true));

  it.each([
    ["Mario Verdi", "Anna"],
    ["Mario Verdi", "Ma"],
    ["Mario Verdi", "Verdiana"],
    ["Mario Verdi", "Mario Verdi Rossi"],
    ["Anna", "Annabella"],
    ["Anna Rossi", "Aross"],
    [null, "Anna"],
    ["...", "Anna"],
    ["Anna", " - "],
    // One word you wrote must be a whole word of the payer's (or the nickname rule).
    ["Mario Verdi", "Mar"],
    ["Anna Rossi", "Ross"],
    // A company is never a person paying you back, whatever its name.
    ["ACME SRL", "Acme"],
    ["Rossi Anna S.r.l.", "Anna Rossi"],
    ["Verdi Mario S.P.A.", "Marverdi"],
    ["Anna Rossi GmbH", "Anna"],
    ["Bianchi & Co. Ltd", "Bianchi"],
  ])("%s is not %s", (payer, contact) => expect(namesLookAlike(payer, contact)).toBe(false));

  it("an initial matches a word that starts with it, either side, next to a whole word", () => {
    expect(namesLookAlike("M. VERDI", "Mario Verdi")).toBe(true);
    expect(namesLookAlike("LUCA MARINO", "Luca M")).toBe(true);
    expect(namesLookAlike("Luca M.", "Luca Marino")).toBe(true);
    expect(namesLookAlike("Anna Rossi", "A R")).toBe(false);
    expect(namesLookAlike("Mario Verdi", "Mar V")).toBe(true);
    expect(namesLookAlike("Luca Marino", "M")).toBe(false);
    expect(namesLookAlike("M Verdi", "Mario Verdi Rossi")).toBe(false);
    expect(namesLookAlike("L. Bianchi", "Luca Marino")).toBe(false);
  });

  it("a surname that looks like a company word is still a person", () => {
    expect(namesLookAlike("Maria Sá", "Maria")).toBe(true);
  });

  it("uses each payer word once", () => {
    expect(namesLookAlike("Anna", "Anna Anna")).toBe(false);
    expect(namesLookAlike("Anna Anna", "Anna Anna")).toBe(true);
  });
});

describe("debtorsFrom", () => {
  const rate = (c: string) => (c === "EUR" ? 1 : c === "GBP" ? 1.2 : null);

  it("adds split bills and Splitwise per name, case-insensitive, in euros", () => {
    const out = debtorsFrom(
      [person("Anna", 60), person("Luca", -20), person("Bea", 0)],
      [
        group("GBP", [
          { person: "anna", balance: -50, owesYou: true },
          { person: "Max", balance: 10, owesYou: false },
        ]),
      ],
      rate,
    );
    expect(out).toEqual([{ name: "Anna", open: 120, onSplitwise: 60, splitwiseOnly: false }]);
  });

  it("marks Splitwise-only debtors and drops groups without a rate", () => {
    const out = debtorsFrom(
      [],
      [
        group("EUR", [{ person: "Marverdi", balance: -320, owesYou: true }]),
        group("XYZ", [{ person: "Zed", balance: -5, owesYou: true }]),
      ],
      rate,
    );
    expect(out).toEqual([{ name: "Marverdi", open: 320, onSplitwise: 320, splitwiseOnly: true }]);
  });

  it("leaves out names over 100 characters: the server can't record them", () => {
    const long = "A".repeat(101);
    expect(debtorsFrom([person(long, 50), person("😀".repeat(100), 5)], [], rate)).toEqual([
      { name: "😀".repeat(100), open: 5, onSplitwise: 0, splitwiseOnly: false },
    ]);
  });

  it("leaves out bills with no name: nobody can pay those back", () => {
    expect(debtorsFrom([person(NO_NAME, 50), person("Anna", 10)], [], rate)).toEqual([
      { name: "Anna", open: 10, onSplitwise: 0, splitwiseOnly: false },
    ]);
  });

  it("rounds to the cent and drops what is under a cent", () => {
    expect(debtorsFrom([person("A", 10.004), person("B", 0.004)], [], rate)).toEqual([
      { name: "A", open: 10, onSplitwise: 0, splitwiseOnly: false },
    ]);
  });
});

describe("suggestPaybacks", () => {
  it("a linked payer is asked about while that person still owes you", () => {
    const debtors = [debtor("Marverdi", 320)];
    expect(suggestPaybacks([pay({ payer: "X Y", linked_contact: "marverdi" })], debtors)).toEqual([
      {
        payment: expect.objectContaining({ entry_reference: "p1" }),
        debtor: debtors[0],
        reason: "linked",
      },
    ]);
    expect(suggestPaybacks([pay({ linked_contact: "Someone Else" })], debtors)).toEqual([]);
  });

  it("a name that looks alike is asked about, whatever the amount", () => {
    const out = suggestPaybacks(
      [pay({ amount_eur: 50 })],
      [debtor("Anna", 10), debtor("Marverdi", 320)],
    );
    expect(out.map((s) => [s.debtor.name, s.reason])).toEqual([["Marverdi", "name"]]);
  });

  it("of several look-alikes, the one owing closest to the amount", () => {
    const out = suggestPaybacks(
      [pay({ payer: "Anna Rossi", amount_eur: 95 })],
      [debtor("Anna", 20), debtor("Rossi", 100)],
    );
    expect(out[0]?.debtor.name).toBe("Rossi");
  });

  // protects=shared bills in the guesses; fails_when=a guess uses the whole bill, or ignores what
  // was already paid
  it("uses what each person still owes, not the whole bill", () => {
    const share = (name: string, paid: number): SplitRow => ({
      account_uid: "acc",
      entry_reference: "lunch",
      booking_date: "2026-11-01",
      creditor_name: "Osteria",
      currency: "EUR",
      person: name,
      person_key: name.toLowerCase(),
      owed: 20,
      paid,
      open: 20 - paid,
      owed_eur: 20,
      open_eur: 20 - paid,
      people: 2,
      by_hand: paid,
      hand_payments: paid ? 1 : 0,
      reopen: paid > 0,
    });
    const debtors = debtorsFrom(peopleFrom([share("Anna", 15), share("Ben", 0)]), [], () => null);
    const guess = (amount: number) =>
      suggestPaybacks([pay({ payer: "ACME SRL", amount_eur: amount })], debtors).map(
        (s) => s.debtor.name,
      );
    expect(guess(5)).toEqual(["Anna"]);
    expect(guess(20)).toEqual(["Ben"]);
    expect(guess(40)).toEqual([]);
  });

  it("an exact amount is asked about only when one person owes it", () => {
    const one = suggestPaybacks(
      [pay({ payer: "ACME SRL", amount_eur: 42.5 })],
      [debtor("Bea", 42.5), debtor("Ugo", 10)],
    );
    expect(one.map((s) => [s.debtor.name, s.reason])).toEqual([["Bea", "amount"]]);
    expect(
      suggestPaybacks(
        [pay({ payer: "ACME SRL", amount_eur: 42.5 })],
        [debtor("Bea", 42.5), debtor("Ugo", 42.5)],
      ),
    ).toEqual([]);
    expect(
      suggestPaybacks([pay({ payer: "ACME SRL", amount_eur: null })], [debtor("Bea", 42.5)]),
    ).toEqual([]);
  });

  // protects=one question per person (U6); fails_when=two payments both ask "Is this Anna?" for
  // more than she owes, or the older one is asked first
  it("asks about one payment per person at a time, the newest first", () => {
    const older = pay({ entry_reference: "old", booking_date: "2026-11-01", payer: "Anna Rossi" });
    const newer = pay({ entry_reference: "new", booking_date: "2026-11-10", payer: "ANNA ROSSI" });
    const other = pay({ entry_reference: "bea", booking_date: "2026-11-05", payer: "Bea Neri" });
    const debtors = [debtor("Anna", 60), debtor("Bea", 20)];
    const out = suggestPaybacks([older, other, newer], debtors);
    expect(out.map((s) => [s.payment.entry_reference, s.debtor.name])).toEqual([
      ["new", "Anna"],
      ["bea", "Bea"],
    ]);
    // Once the newest is answered (it leaves the list), the older one is asked.
    expect(suggestPaybacks([older, other], debtors).map((s) => s.payment.entry_reference)).toEqual([
      "bea",
      "old",
    ]);
  });

  it("payments with no guess are left out", () => {
    expect(
      suggestPaybacks([pay({ payer: "Employer Srl", amount_eur: 2000 })], [debtor("Anna", 60)]),
    ).toEqual([]);
    expect(suggestPaybacks([pay()], [])).toEqual([]);
  });
});

describe("withoutToLink", () => {
  it("leaves out a payment To link already suggests for a Splitwise expense", () => {
    const settleUp = pay({ entry_reference: "settle" });
    const other = pay({ entry_reference: "other" });
    expect(
      withoutToLink([settleUp, other], [{ accountUid: "acc", entryReference: "settle" }]),
    ).toEqual([other]);
  });

  it("keeps a payment with the same reference on another account", () => {
    const payment = pay({ account_uid: "acc2", entry_reference: "settle" });
    expect(withoutToLink([payment], [{ accountUid: "acc", entryReference: "settle" }])).toEqual([
      payment,
    ]);
  });

  it("keeps every payment when To link suggests none", () => {
    const payments = [pay(), pay({ entry_reference: "p2" })];
    expect(withoutToLink(payments, [])).toEqual(payments);
  });

  it("a person's older payment is asked about when To link takes their newest", () => {
    const newest = pay({ entry_reference: "new", booking_date: "2026-11-15" });
    const older = pay({ entry_reference: "old", booking_date: "2026-11-01" });
    const left = withoutToLink([newest, older], [{ accountUid: "acc", entryReference: "new" }]);
    expect(suggestPaybacks(left, [debtor("Marverdi", 320)])[0]?.payment).toBe(older);
  });
});

describe("paybackMessage", () => {
  const money = (n: number) => `€${n.toFixed(2)}`;
  it("names the bills settled and what is left over", () => {
    expect(
      paybackMessage(
        "Anna",
        { settled: ["a", "b"], settled_eur: 260, left_eur: 240, linked: true },
        false,
        money,
      ),
    ).toBe("Anna paid you back: 2 bills settled, €240.00 left over.");
    expect(
      paybackMessage(
        "Anna",
        { settled: ["a"], settled_eur: 60, left_eur: 0, linked: false },
        false,
        money,
      ),
    ).toBe("Anna paid you back: 1 bill settled.");
  });
  it("with nothing settled, says why", () => {
    expect(
      paybackMessage(
        "Mar",
        { settled: [], settled_eur: 0, left_eur: 320, linked: true },
        true,
        money,
      ),
    ).toBe("Marked as Mar paying you back. Say where it goes in Money to place, on Who owes you.");
    expect(
      paybackMessage(
        "Mar",
        { settled: [], settled_eur: 0, left_eur: 10, linked: true },
        false,
        money,
      ),
    ).toBe(
      "Marked as Mar paying you back. No bill was fully covered, so none was settled. Say where it goes in Money to place, on Who owes you.",
    );
  });
});

// protects=no question built on a debt we could not value (#152); fails_when=someone whose
// Splitwise currency has no euro rate is ignored, and the money is pinned on somebody else
describe("suggestPaybacks with a Splitwise currency that has no euro rate", () => {
  const noDollar = (currency: string) => (currency === "EUR" ? 1 : null);

  it("names who owes you in a currency without a rate, and nobody else", () => {
    const groups = [
      group("USD", [
        { person: " Rossi ", owesYou: true, balance: 100 },
        { person: "Ugo", owesYou: false, balance: -5 },
      ]),
      group("EUR", [{ person: "Bea", owesYou: true, balance: 10 }]),
    ];
    expect(namesWithoutRate(groups, noDollar)).toEqual(["Rossi"]);
  });

  it("does not guess from an amount while anybody's debt is unknown", () => {
    const payment = pay({ payer: "ACME SRL", amount_eur: 42.5 });
    const debtors = [debtor("Bea", 42.5)];
    expect(suggestPaybacks([payment], debtors)).toHaveLength(1);
    expect(suggestPaybacks([payment], debtors, ["Ugo"])).toEqual([]);
  });

  it("does not guess from a name that also fits somebody left out", () => {
    const payment = pay({ payer: "Anna Rossi", amount_eur: 95 });
    const debtors = [debtor("Anna", 20)];
    expect(suggestPaybacks([payment], debtors, ["Rossi"])).toEqual([]);
    // Nobody else fits: still a safe question.
    expect(suggestPaybacks([payment], debtors, ["Ugo"])[0]?.debtor.name).toBe("Anna");
    // The same person, who also owes you in a currency with a rate.
    expect(suggestPaybacks([payment], debtors, ["anna"])[0]?.debtor.name).toBe("Anna");
  });

  it("still asks about a payer you linked yourself", () => {
    const payment = pay({ payer: "Anna Rossi", linked_contact: "Anna" });
    expect(suggestPaybacks([payment], [debtor("Anna", 20)], ["Rossi"])[0]?.reason).toBe("linked");
  });
});

describe("dismissMessage", () => {
  it("a linked payer is unlinked, and says so without promising more", () => {
    expect(dismissMessage("Anna", true)).toBe(
      "Got it: not Anna. This payer is no longer linked to them.",
    );
    expect(dismissMessage("Anna", false)).toBe("Got it: not a payback.");
  });
});

describe("owesLine", () => {
  const money = (n: number) => `€${n.toFixed(2)}`;
  // protects=the figure matches the page; fails_when=it shows one total no row on the page shows
  it("names each part so it matches the page: bills, Splitwise, or both", () => {
    const d = (open: number, onSplitwise: number): Debtor => ({
      name: "Giulia",
      open,
      onSplitwise,
      splitwiseOnly: onSplitwise >= open,
    });
    expect(owesLine(d(256, 0), money)).toBe("owes you €256.00");
    expect(owesLine(d(30.5, 30.5), money)).toBe("owes you €30.50 on Splitwise");
    expect(owesLine(d(286.5, 30.5), money)).toBe("owes you €256.00 in bills + €30.50 on Splitwise");
  });
});

describe("who can have paid (This is a payback)", () => {
  // protects=people who owe come first in the list; fails_when=a contact who owes nothing is above them
  it("puts the people who owe you first, then everyone else you share bills with", () => {
    expect(
      payersFrom([debtor("Anna", 40), debtor("Ben", 12)], ["Zoe", "ben", "Carla"], [], null),
    ).toEqual({ owing: [debtor("Anna", 40), debtor("Ben", 12)], others: ["Zoe", "Carla"] });
  });

  it("puts the debtor the bank's name looks like on top", () => {
    const { owing } = payersFrom([debtor("Anna", 40), debtor("Ben", 12)], [], [], "BEN ROSSI");
    expect(owing.map((d) => d.name)).toEqual(["Ben", "Anna"]);
  });

  it("keeps people whose debt has no euro value, and leaves out names that can't pay", () => {
    expect(
      payersFrom([], ["Dora", NO_NAME, "x".repeat(101)], ["Dora", "Emil"], null).others,
    ).toEqual(["Dora", "Emil"]);
  });
});

const paymentIn = (over: Partial<PaymentIn> = {}): PaymentIn => ({
  account_uid: "acc",
  entry_reference: "p1",
  credit_debit_indicator: "CRDT",
  amount: 30,
  currency: "EUR",
  booking_date: "2026-11-15",
  creditor_name: "ANNA ROSSI",
  debtor_name: "ANNA ROSSI",
  remittance_info: null,
  bank_transaction_code: null,
  flow_type: "income",
  flow_source: "default",
  refund_of: null,
  personal_amount: null,
  import_batch_id: null,
  own_counterparty: null,
  credit_answer: null,
  pending: false,
  payback_contact: null,
  payback_prior_flow: null,
  confirmed_transfer: false,
  ...over,
});

describe("notPaybackReason", () => {
  // protects=the action is offered exactly where the database accepts it (can_be_payback)
  it.each<[string, Partial<PaymentIn>]>([
    ["income", {}],
    ["a flow the bank sync has not set yet", { flow_type: null, flow_source: null }],
    ["money not counted yet", { flow_type: "uncounted" }],
    ["a payment wrongly marked as a transfer", { flow_type: "transfer", flow_source: "user" }],
    ["a payment added by hand or from a bank file", { flow_source: "user" }],
    ["income from a confirmed pair you changed since", { confirmed_transfer: true }],
    ["a salary answer", { credit_answer: "salary", flow_source: "answer" }],
  ])("allows %s", (_what, over) => expect(notPaybackReason(paymentIn(over))).toBeNull());

  it.each<[string, Partial<PaymentIn>, RegExp]>([
    ["money out", { credit_debit_indicator: "DBIT" }, /money in/i],
    ["pending", { pending: true }, /confirmed/],
    ["a refund", { refund_of: "x" }, /refund/],
    ["a refunded row", { flow_type: "refunded" }, /refund/],
    ["a split payment", { personal_amount: 10 }, /split/],
    ["a Splitwise payment", { import_batch_id: "b" }, /Splitwise/],
    ["an own counterparty", { own_counterparty: true }, /own money/],
    ["an own account", { flow_type: "transfer", flow_source: "own_account" }, /own money/],
    ["a pair", { flow_type: "transfer", flow_source: "pair" }, /own money/],
    ["a confirmed pair", { flow_type: "transfer", confirmed_transfer: true }, /own money/],
    ["your own-money answer", { credit_answer: "own_money" }, /own money/],
    ["a sold investment", { credit_answer: "sold_investment" }, /sold/],
    ["a broker file", { flow_source: "broker" }, /CSV/],
    ["no amount", { amount: 0 }, /amount/],
  ])("refuses %s", (_what, over, text) => expect(notPaybackReason(paymentIn(over))).toMatch(text));
});

const share = (over: Partial<PaybackShare> = {}): PaybackShare => ({
  account_uid: "acc",
  entry_reference: "b1",
  person: "Anna",
  booking_date: "2026-11-01",
  currency: "EUR",
  open: 20,
  open_value: 20,
  amount: 20,
  ask_paid_in_full: false,
  ...over,
});

describe("paybackPlan", () => {
  const usd = share({ entry_reference: "u1", currency: "USD", open: 40, open_value: 37.2 });

  it("sends the chosen bills only, and says what fits none of them", () => {
    const plan = paybackPlan(30, "EUR", [
      { share: share(), amount: 20 },
      { share: share({ entry_reference: "b2" }), amount: 0 },
    ]);
    expect(plan).toMatchObject({ problem: null, notPlaced: 10, ask: null });
    expect(plan.send(false)).toEqual([
      { account_uid: "acc", entry_reference: "b1", amount: 20, paid_in_full: false },
    ]);
  });

  it("can put the money on no bill at all", () => {
    const plan = paybackPlan(30, "EUR", []);
    expect(plan).toMatchObject({ problem: null, notPlaced: 30, ask: null });
    expect(plan.send(false)).toEqual([]);
  });

  it.each<[string, Array<number | null>, RegExp]>([
    ["an amount that can't be read", [null], /Enter an amount/],
    ["more than is open", [20.01], /more than is still open/],
    ["more than the payment", [20, 11], /more than this payment/],
  ])("stops at %s", (_what, amounts, text) =>
    expect(
      paybackPlan(
        30,
        "EUR",
        amounts.map((amount, i) => ({ share: share({ entry_reference: `b${i}` }), amount })),
      ).problem,
    ).toMatch(text),
  );

  // 3% of 37.20 is 1.116: 1.11 is asked about, 1.12 is not (the same line the database draws).
  it("asks 'in full?' for a small gap in another currency, and leaves a bigger one open", () => {
    const near = paybackPlan(36.09, "EUR", [{ share: usd, amount: 36.09 }]);
    expect(near.ask).toEqual({ gap: 1.11, over: false });
    expect(near.send(true)[0]).toMatchObject({ amount: 36.09, paid_in_full: true });
    expect(near.send(false)[0]).toMatchObject({ paid_in_full: false });
    expect(paybackPlan(36.08, "EUR", [{ share: usd, amount: 36.08 }]).ask).toBeNull();
  });

  it("asks when a little more than the bill arrived, only if the last bill paid is the foreign one", () => {
    expect(paybackPlan(37.9, "EUR", [{ share: usd, amount: 37.2 }]).ask).toEqual({
      gap: 0.7,
      over: true,
    });
    const euroLast = paybackPlan(57.9, "EUR", [
      { share: usd, amount: 37.2 },
      { share: share(), amount: 20 },
    ]);
    expect(euroLast.ask).toBeNull();
  });

  it("never asks in one currency, or when nothing is missing", () => {
    expect(paybackPlan(19.9, "EUR", [{ share: share(), amount: 19.9 }]).ask).toBeNull();
    expect(paybackPlan(37.2, "EUR", [{ share: usd, amount: 37.2 }]).ask).toBeNull();
  });

  it("counts money you left aside to the bill once she paid in full", () => {
    // 36.50 arrived, 36.00 typed: in full, the bill takes all 36.50 and 0.70 is ignored.
    expect(paybackPlan(36.5, "EUR", [{ share: usd, amount: 36 }]).ask).toEqual({
      gap: 0.7,
      over: false,
    });
  });
});

describe("appliedMessage", () => {
  it.each([
    [1, 0, "Anna paid you back: 1 bill updated. It is now under Transfers."],
    [2, 4, "Anna paid you back: 2 bills updated, €4.00 not placed. It is now under Transfers."],
    [0, 30, "Marked as Anna paying you back, €30.00 not placed. It is now under Transfers."],
  ])("%i bills, %f left", (bills, left, text) =>
    expect(appliedMessage("Anna", bills, left, (v) => `€${v.toFixed(2)}`)).toBe(text),
  );
});

describe("undoChanges", () => {
  const now = new Date(2026, 10, 20);
  const bill = (ref: string, over = {}) => ({
    account_uid: "acc",
    entry_reference: ref,
    creditor_name: ref,
    booking_date: "2026-11-01",
    currency: "EUR",
    amount: 40,
    personal_amount: 10,
    credit_debit_indicator: "DBIT",
    settled_by_ref: null as string | null,
    ...over,
  });
  const use = (kind: string, over = {}) => ({
    kind,
    bill_account: "acc",
    bill_ref: "Bar",
    amount: 5,
    payback_amount: null as number | null,
    payback_currency: null as string | null,
    ...over,
  });

  it("lists each bill that opens again, with an ignored difference added to it", () => {
    expect(
      undoChanges(
        paymentIn({ payback_contact: "Anna", flow_type: "transfer" }),
        [use("share", { amount: 39 }), use("gap_ignored", { amount: 1 })],
        [bill("Bar", { currency: "USD" })],
        false,
        now,
      ),
    ).toEqual(["Bar, 1 Nov: Anna owes you US$40.00 again.", "The payment counts as income again."]);
  });

  it("names a deleted bill without an amount: it is in no total any more", () => {
    expect(
      undoChanges(
        paymentIn({ payback_contact: "Anna" }),
        [use("share", { amount: 39 })],
        [bill("Bar", { deleted: true })],
        false,
        now,
      )[0],
    ).toBe("A deleted bill no longer counts as paid.");
  });

  it("says that a remembered payer comes back with 'not a payback'", () => {
    expect(
      undoChanges(paymentIn({ payback_contact: "", dismissed_link_contact: "Anna" }), [], []),
    ).toEqual([
      "Alopex can ask again if this payment is a payback.",
      "Alopex remembers again that this sender is Anna.",
    ]);
  });

  it("says when the payer stays remembered as that person", () => {
    const payment = paymentIn({ payback_contact: "Anna" });
    expect(undoChanges(payment, [], [], true)).toEqual([
      "The payment counts as income again.",
      "Alopex still remembers that this sender is Anna.",
    ]);
  });

  it("covers bills settled whole, before amounts per person", () => {
    expect(
      undoChanges(
        paymentIn({ payback_contact: "Anna" }),
        [],
        [
          bill("Bar", { settled_by_ref: "p1" }),
          bill("Shop", { settled_by_ref: "p1", credit_debit_indicator: "CRDT" }),
        ],
        false,
        now,
      ).slice(0, 2),
    ).toEqual([
      "Bar, 1 Nov: Anna owes you €30.00 again.",
      "Shop, 1 Nov: you owe Anna €30.00 again.",
    ]);
  });

  it("takes back money placed outside the bills", () => {
    const lines = undoChanges(
      paymentIn({ payback_contact: "Anna" }),
      [
        use("splitwise", {
          bill_ref: null,
          amount: null,
          payback_amount: 12,
          payback_currency: "EUR",
        }),
        use("extra", { amount: 3, payback_amount: 3, payback_currency: "EUR" }),
        use("dismissed", {
          bill_ref: null,
          amount: null,
          payback_amount: 1,
          payback_currency: "EUR",
        }),
      ],
      [bill("Bar")],
      false,
      now,
    );
    expect(lines).toEqual([
      "€12.00 no longer counts toward Splitwise.",
      "If you recorded this in Splitwise, remove it there too.",
      "Bar, 1 Nov: your part goes back up by €3.00.",
      "€1.00 you dismissed is no longer dismissed.",
      "The payment counts as income again.",
    ]);
  });

  it("asks once to remove it in Splitwise, however many groups it went to", () => {
    const sent = { bill_ref: null, amount: null, payback_currency: "EUR" };
    const uses = [
      use("splitwise", { ...sent, payback_amount: 5 }),
      use("splitwise", { ...sent, payback_amount: 4 }),
    ];
    expect(undoChanges(paymentIn({ payback_contact: "Anna" }), uses, [], false, now)).toEqual([
      "€5.00 no longer counts toward Splitwise.",
      "€4.00 no longer counts toward Splitwise.",
      "If you recorded this in Splitwise, remove it there too.",
      "The payment counts as income again.",
    ]);
  });

  it.each<[Partial<PaymentIn>, string]>([
    [{ payback_prior_flow: "transfer" }, "The payment goes back to being a transfer."],
    [{ payback_prior_flow: "income" }, "The payment counts as income again."],
    [
      { creditor_name: null, debtor_name: null },
      "The payment goes back to income, or to money not counted yet if Alopex can't tell what it was.",
    ],
    [
      { creditor_name: null, debtor_name: null, credit_answer: "interest" },
      "The payment counts as income again.",
    ],
    [{ payback_contact: "" }, "Alopex can ask again if this payment is a payback."],
  ])("says what the payment becomes: %o", (over, line) =>
    expect(undoChanges(paymentIn({ payback_contact: "Anna", ...over }), [], [])).toEqual([line]),
  );
});
