import { describe, expect, it } from "vitest";
import {
  debtorsFrom,
  namesLookAlike,
  dismissMessage,
  owesLine,
  paybackMessage,
  namesWithoutRate,
  suggestPaybacks,
  withoutToLink,
  type Debtor,
  type PaybackCandidate,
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
    ).toBe("Marked as Mar paying you back. Record it in Splitwise too.");
    expect(
      paybackMessage(
        "Mar",
        { settled: [], settled_eur: 0, left_eur: 10, linked: true },
        false,
        money,
      ),
    ).toMatch(/No bill was fully covered/);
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
