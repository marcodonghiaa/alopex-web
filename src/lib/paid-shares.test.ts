import { beforeEach, describe, expect, it, vi } from "vitest";
import { cappedClient } from "@/test/capped-client";

const db = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/integrations/supabase/client", () => ({
  get supabase() {
    return db.client;
  },
}));

import { createFakeClient } from "@/lib/demo/fake-client";
import { DEMO_USER_ID } from "@/lib/demo/generate";
import { paybacksNamed, paybackTitle } from "./payback-query";
import { fetchPaidShares } from "./splits";
import { stillOwed } from "./transactions";

const failing = (error: unknown) => {
  const q: Record<string, unknown> = {
    then: (done: (r: unknown) => unknown) => Promise.resolve(done({ data: null, error })),
  };
  for (const step of ["select", "order", "range"]) q[step] = () => q;
  return { from: () => q };
};

describe("fetchPaidShares", () => {
  let client: ReturnType<typeof createFakeClient>;
  beforeEach(async () => {
    client = createFakeClient(new Date("2026-11-08T12:00:00Z"));
    db.client = client;
    await client.from("transactions").insert({
      entry_reference: "r1",
      account_uid: "a1",
      user_id: DEMO_USER_ID,
      booking_date: "2026-11-01",
      amount: 90,
      currency: "EUR",
      credit_debit_indicator: "DBIT",
      personal_amount: 30,
      owed_by: "Anna, Ben",
      flow_type: "spend",
    } as never);
  });

  it("adds up what each person paid, and says 0 for a bill nobody paid", async () => {
    expect((await fetchPaidShares()).get("a1|r1")).toBe(0);
    for (const [p_person, p_amount] of [
      ["Anna", 10.1],
      ["Ben", 20.2],
    ] as const)
      await client.rpc("settle_share", { p_account: "a1", p_ref: "r1", p_person, p_amount });
    expect((await fetchPaidShares()).get("a1|r1")).toBe(30.3);
  });

  it("reads past the server's row cap", async () => {
    const rows = Array.from({ length: 1100 }, (_, i) => ({
      account_uid: "a1",
      entry_reference: `r${i}`,
      person_key: "anna",
      paid: 1,
    }));
    const { from } = cappedClient({ person_shares: rows }).client;
    db.client = { from };
    expect((await fetchPaidShares()).size).toBe(1100);
  });

  it("finds nothing paid on a database without amounts per person", async () => {
    db.client = failing({ code: "PGRST205" });
    expect((await fetchPaidShares()).size).toBe(0);
  });

  it("passes any other error on", async () => {
    db.client = failing({ code: "500", message: "offline" });
    await expect(fetchPaidShares()).rejects.toMatchObject({ message: "offline" });
  });
});

describe("stillOwed", () => {
  it("is the others' part less what they paid, never below zero", () => {
    const tx = { amount: 50, personal_amount: 20 };
    expect(stillOwed(tx)).toBe(30);
    expect(stillOwed(tx, 9.9)).toBe(20.1);
    expect(stillOwed(tx, 30)).toBe(0);
    expect(stillOwed(tx, 31)).toBe(0);
    expect(stillOwed({ amount: null, personal_amount: null })).toBe(0);
  });

  // fails_when=a bill settled as a whole, with no amounts per person (Splitwise), still says owed
  it("is nothing on a settled bill without amounts per person, and all of it on an open one", () => {
    const tx = { amount: 50, personal_amount: 20 };
    expect(stillOwed({ ...tx, owed_settled: true })).toBe(0);
    expect(stillOwed({ ...tx, owed_settled: false })).toBe(30);
    expect(stillOwed({ ...tx, owed_settled: null })).toBe(30);
  });

  // fails_when=an old settled mark hides money that the amounts per person say is open
  it("trusts the amounts per person over the settled mark", () => {
    const tx = { amount: 50, personal_amount: 20, owed_settled: true };
    expect(stillOwed(tx, 0)).toBe(30);
    expect(stillOwed(tx, 10)).toBe(20);
    expect(stillOwed({ ...tx, owed_settled: false }, 30)).toBe(0);
  });
});

describe("paybacksNamed", () => {
  it("matches the shown name, ignoring case and outer spaces", () => {
    const paybacks = new Map([
      ["a|1", "Nora"],
      ["a|2", "Ben"],
    ]);
    expect(paybackTitle("Nora")).toBe("Payback from Nora");
    expect([...paybacksNamed(paybacks, " NORA ")]).toEqual(["a|1"]);
    expect([...paybacksNamed(paybacks, "payback from")]).toEqual(["a|1", "a|2"]);
    expect([...paybacksNamed(paybacks, "shop")]).toEqual([]);
  });
});
