import { describe, expect, it, vi } from "vitest";
import type { Tables } from "@/integrations/supabase/types";

const from = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: (t: string) => from(t) } }));

import {
  applyAnswer,
  fetchTxKeys,
  streamForTx,
  streamsToAsk,
  txKeyId,
  type AskableTx,
} from "./subscription-question";

type Stream = Tables<"recurring_streams">;

const stream = (over: Partial<Stream> = {}): Stream =>
  ({
    id: "s1",
    merchant_key: "yoga",
    account_uid: "acc",
    typical_amount: 39,
    first_charged: "2026-09-10",
    last_charged: "2026-11-10",
    next_expected: "2026-12-10",
    cadence: "monthly",
    detected_status: "suggested",
    user_status: null,
    prev_user_status: null,
    cancelled_on: null,
    ...over,
  }) as Stream;

const charge = (over: Partial<AskableTx> = {}): AskableTx => ({
  account_uid: "acc",
  entry_reference: "r1",
  booking_date: "2026-11-10",
  amount: 39,
  credit_debit_indicator: "DBIT",
  transaction_type: "One-time",
  pending: false,
  ...over,
});

const key = { merchant_key: "yoga", transaction_type_source: "ai" };

// protects=the question is asked only for a charge that really belongs to an unsure stream;
// fails_when=a one-off at the same merchant, a manual type, money in or a pending row is asked
describe("streamForTx", () => {
  it("matches a charge of the stream", () => {
    expect(streamForTx(charge(), key, [stream()])?.id).toBe("s1");
  });

  it.each([
    ["no merchant key", undefined],
    ["a type you set yourself", { ...key, transaction_type_source: "manual" }],
  ])("asks nothing with %s", (_label, k) => {
    expect(streamForTx(charge(), k, [stream()])).toBeNull();
  });

  it.each([
    ["pending", { pending: true }],
    ["money in", { credit_debit_indicator: "CRDT" }],
    ["a zero amount", { amount: 0 }],
    ["another account", { account_uid: "other" }],
    ["a charge before the stream began", { booking_date: "2026-08-01" }],
    ["an untagged price far from the stream's", { amount: 120 }],
  ])("asks nothing for %s", (_label, over) => {
    expect(streamForTx(charge(over), key, [stream()])).toBeNull();
  });

  it("asks for a tagged charge even at another price", () => {
    expect(
      streamForTx(charge({ amount: 120, transaction_type: "Subscription" }), key, [stream()])?.id,
    ).toBe("s1");
  });

  it("keeps an untagged charge within a quarter of the price", () => {
    expect(streamForTx(charge({ amount: 46 }), key, [stream()])?.id).toBe("s1");
  });

  it("picks the closest price among an aggregator's streams", () => {
    const streams = [
      stream({ id: "cheap", typical_amount: 5 }),
      stream({ id: "dear", typical_amount: 40 }),
    ];
    expect(streamForTx(charge(), key, streams)?.id).toBe("dear");
  });

  it("asks nothing when the stream has no price and the charge is untagged", () => {
    expect(streamForTx(charge(), key, [stream({ typical_amount: null })])).toBeNull();
  });
});

describe("streamsToAsk", () => {
  it("keeps only unanswered suggestions", () => {
    const today = new Date("2026-11-20T00:00:00");
    const got = streamsToAsk(
      [
        stream({ id: "a" }),
        stream({ id: "b", user_status: "confirmed" }),
        stream({ id: "c", user_status: "dismissed" }),
        stream({ id: "d", detected_status: "active" }),
      ],
      today,
    );
    expect(got.map((s) => s.id)).toEqual(["a"]);
  });
});

describe("applyAnswer", () => {
  it("confirm, dismiss and undismiss mirror stream_action", () => {
    const s = stream();
    expect(applyAnswer(s, "confirm").user_status).toBe("confirmed");
    const no = applyAnswer(s, "dismiss");
    expect(no).toMatchObject({ user_status: "dismissed", prev_user_status: null });
    expect(applyAnswer(no, "undismiss").user_status).toBeNull();
  });
});

describe("fetchTxKeys", () => {
  it("reads nothing without merchants", async () => {
    from.mockClear();
    expect((await fetchTxKeys([])).size).toBe(0);
    expect(from).not.toHaveBeenCalled();
  });

  it("maps each debit to its merchant key and type source", async () => {
    const rows = [
      {
        account_uid: "acc",
        entry_reference: "r1",
        merchant_key: "yoga",
        transaction_type_source: null,
      },
    ];
    let page = 0;
    const q: Record<string, unknown> = {};
    for (const m of ["select", "in", "eq", "order"]) q[m] = () => q;
    q["range"] = () => Promise.resolve({ data: page++ === 0 ? rows : [], error: null });
    from.mockReturnValue(q);
    const got = await fetchTxKeys(["yoga"]);
    expect(from).toHaveBeenCalledWith("transactions");
    expect(got.get(txKeyId("acc", "r1"))).toEqual({
      merchant_key: "yoga",
      transaction_type_source: null,
    });
  });

  it("throws a read error", async () => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "in", "eq", "order"]) q[m] = () => q;
    q["range"] = () => Promise.resolve({ data: null, error: new Error("boom") });
    from.mockReturnValue(q);
    await expect(fetchTxKeys(["yoga"])).rejects.toThrow("boom");
  });
});
