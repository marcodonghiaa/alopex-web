import { describe, expect, it } from "vitest";
import { placePlan, suggestPlace, type OpenBill, type PlaceOption } from "./not-placed";

const bill = (name: string, over: Partial<OpenBill> = {}): OpenBill => ({
  account_uid: "a",
  entry_reference: name,
  name,
  booking_date: "2026-10-10",
  open: 20,
  currency: "EUR",
  value: 20,
  pending: false,
  ...over,
});
const item = (bills: Array<OpenBill>, over = {}) => ({
  payback: {
    account_uid: "a",
    entry_reference: "pay",
    booking_date: "2026-10-12",
    contact: "Ben",
    currency: "EUR",
    amount: 8,
    not_placed: 8,
    to_splitwise: 0,
    ...over,
  },
  bills,
});

describe("suggestPlace", () => {
  it("takes the bill of exactly this amount, else the oldest", () => {
    const old = bill("old");
    const exact = bill("exact", { open: 8, value: 8 });
    expect(suggestPlace(item([old, exact]))).toEqual({ to: "bill", bill: exact, amount: 8 });
    expect(suggestPlace(item([old, bill("new")]))).toEqual({ to: "bill", bill: old, amount: 8 });
  });
  it("never suggests more than the person owes there", () => {
    const small = bill("small", { open: 5, value: 5 });
    expect(suggestPlace(item([small]))).toMatchObject({ to: "bill", amount: 5 });
  });
  it("suggests Splitwise only without a bill that can take money", () => {
    expect(suggestPlace(item([bill("old")], { to_splitwise: 3 }))).toMatchObject({ to: "bill" });
    expect(suggestPlace(item([], { to_splitwise: 3 }))).toEqual({ to: "splitwise", amount: 3 });
  });
  it("says why a bill can't take money yet", () => {
    const pending = bill("pending", { pending: true });
    const noRate = bill("no rate", { value: null });
    expect(suggestPlace(item([pending]))).toEqual({ to: "waiting", bill: pending });
    expect(suggestPlace(item([noRate]))).toEqual({ to: "no-rate", bill: noRate });
    expect(suggestPlace(item([]))).toEqual({ to: "nothing" });
  });
});

describe("placePlan", () => {
  // Rates by hand: one euro is two dollars, so $20 owed is worth €10.
  const option = (over: Partial<PlaceOption> = {}): PlaceOption => ({
    account_uid: "a",
    entry_reference: "bill",
    name: "Diner",
    booking_date: "2026-10-10",
    amount: 60,
    currency: "USD",
    open: 20,
    mine: 40,
    openValue: 10,
    mineValue: 20,
    rate: 2,
    ...over,
  });
  it("pays the debt first, then lowers your own part", () => {
    expect(placePlan(50, option(), 4)).toMatchObject({ paid: 8, mine: null, left: 46 });
    expect(placePlan(50, option(), 15)).toMatchObject({ paid: 20, mine: 30, left: 35 });
  });
  it("the full value pays exactly all of it, whatever the rounding", () => {
    const all = option({ open: 0, openValue: 0, mine: 1000, mineValue: 2.53, rate: 1 / 0.002534 });
    expect(placePlan(5, all, 2.53)).toMatchObject({ mine: 0 });
    expect(placePlan(5, all, 1)).toMatchObject({ mine: 605.37 });
  });
  it("refuses no amount, too much, and an amount worth nothing in the other currency", () => {
    expect(placePlan(50, option(), null)).toEqual({ problem: "amount", most: 30 });
    expect(placePlan(50, option(), 0)).toEqual({ problem: "amount", most: 30 });
    expect(placePlan(50, option(), 30.01)).toEqual({ problem: "too-much", most: 30 });
    expect(placePlan(7, option(), 7.01)).toEqual({ problem: "too-much", most: 7 });
    expect(placePlan(50, option({ rate: 0.0025 }), 1)).toEqual({ problem: "too-little", most: 30 });
  });
  it("can't compare without an exchange rate", () => {
    expect(placePlan(50, option({ openValue: null }), 4)).toEqual({ problem: "no-rate" });
    expect(placePlan(50, option({ rate: null }), 4)).toEqual({ problem: "no-rate" });
  });
});
