import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { queryWrapper } from "@/test/query-wrapper";
import { Toaster } from "@/components/ui/sonner";

const db = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/integrations/supabase/client", () => ({
  get supabase() {
    return db.client;
  },
}));

import { createFakeClient } from "@/lib/demo/fake-client";
import { DEMO_USER_ID } from "@/lib/demo/generate";
import { PaymentInSheet } from "./payment-in-sheet";

// jsdom has no pointer capture; the toast asks for it when its Undo is pressed.
HTMLElement.prototype.setPointerCapture ??= () => {};

const ACC = "acc";
const bill = (ref: string, creditor_name: string, over: Record<string, unknown> = {}) => ({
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
  creditor_name,
  ...over,
});
const credit = (amount: number, over: Record<string, unknown> = {}) =>
  bill("pay", "", {
    amount,
    personal_amount: null,
    owed_by: null,
    credit_debit_indicator: "CRDT",
    creditor_name: null,
    debtor_name: "Nora Verdi",
    flow_type: "income",
    booking_date: "2026-10-12",
    ...over,
  });

let c: ReturnType<typeof createFakeClient>;
const seed = async (...rows: Array<Record<string, unknown>>) => {
  await c.from("transactions").insert(rows as never);
};
// Dates show without a year only in the current year, so pin "today". Timers stay real.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
  return () => void vi.useRealTimers();
});

beforeEach(async () => {
  c = createFakeClient(new Date("2026-10-20T12:00:00Z"));
  db.client = c;
  await c.from("fx_rates").delete().eq("currency", "USD");
  await c
    .from("fx_rates")
    .insert([{ currency: "USD", date: "2026-10-01", rate_to_eur: 0.5 }] as never);
});

const onClose = vi.fn();
function Host() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <PaymentInSheet
        payment={open ? { account_uid: ACC, entry_reference: "pay", title: "Nora Verdi" } : null}
        onClose={() => {
          onClose();
          setOpen(false);
        }}
      />
      <Toaster />
    </>
  );
}
const show = () => {
  onClose.mockClear();
  return render(<Host />, { wrapper: queryWrapper() });
};
const press = async (name: string | RegExp) =>
  userEvent.click(await screen.findByRole("button", { name }));
/** Opens the picker and says Nora paid. */
const pickNora = async () => {
  show();
  await press("This is a payback");
  await press(/^Nora/);
  await screen.findByRole("button", { name: "Save payback" });
};
const amount = (name: RegExp) => screen.getByRole<HTMLInputElement>("textbox", { name });
const retype = async (box: HTMLElement, text: string) => {
  await userEvent.clear(box);
  if (text) await userEvent.type(box, text);
};
const open = async (ref: string, person = "nora") =>
  (
    await c
      .from("person_shares")
      .select("open")
      .eq("account_uid", ACC)
      .eq("entry_reference", ref)
      .eq("person_key", person)
  ).data![0]!.open;
const payment = async () =>
  (await c.from("transactions").select("*").eq("account_uid", ACC).eq("entry_reference", "pay"))
    .data![0]!;

describe("Who paid you back", () => {
  // protects=people who owe come first (first test of the plan)
  it("shows who owes you first, the payer's look-alike on top, then the other names", async () => {
    await seed(
      bill("a", "Bar"),
      bill("z", "Old bar", { owed_by: "Zed", owed_settled: true }),
      credit(20),
    );
    show();
    await press("This is a payback");
    const owing = within(await screen.findByRole("list", { name: "Owes you" }))
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(owing[0]).toMatch(/^Nora.*€20\.00/);
    expect(owing.length).toBeGreaterThan(3);
    const others = within(await screen.findByRole("list", { name: "Other names" }));
    expect(others.getByRole("button", { name: "Zed" })).toBeTruthy();
    expect(others.queryByRole("button", { name: /Nora|Not assigned/ })).toBeNull();
  });

  it("takes a new name, and says what is wrong with one it can't keep", async () => {
    await seed(credit(20));
    show();
    await press("This is a payback");
    const box = await screen.findByRole("textbox", { name: "Someone else" });
    await userEvent.type(box, "Nora, Ben");
    await press("Next");
    expect(await screen.findByRole("alert")).toHaveTextContent("One name at a time");
    await retype(box, "New Friend");
    await press("Next");
    expect(await screen.findByText(/New Friend has no open bills/)).toBeTruthy();
    await press("Save payback");
    await waitFor(async () =>
      expect(await payment()).toMatchObject({
        payback_contact: "New Friend",
        flow_type: "transfer",
      }),
    );
  });

  it("still takes a name when the list of who owes you can't load", async () => {
    await seed(credit(20));
    const from = c.from.bind(c);
    c.from = ((table: string) => {
      if (table === "splitwise_balances") throw new Error("down");
      return (from as (t: string) => unknown)(table);
    }) as never;
    show();
    await press("This is a payback");
    expect(await screen.findByText(/Couldn't load who owes you/)).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Someone else" })).toBeTruthy();
  });
});

describe("Which bills it paid", () => {
  // protects=the user can change the suggested bill (first test of the plan)
  it("suggests the oldest bill, and lets you move the money to another one", async () => {
    await seed(bill("a", "Bar", { booking_date: "2026-10-01" }), bill("b", "Pizzeria"), credit(15));
    await pickNora();
    // Nora alone owes the rest, so there is nothing to have shared out.
    expect(screen.queryByText(/equal parts/i)).toBeNull();
    expect(amount(/^Amount for Bar/).value).toBe("15");
    expect(screen.queryByRole("textbox", { name: /^Amount for Pizzeria/ })).toBeNull();
    await userEvent.click(screen.getByRole("checkbox", { name: /Bar/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /Pizzeria/ }));
    expect(amount(/^Amount for Pizzeria/).value).toBe("15");
    await press("Save payback");
    expect(
      await screen.findByText("Nora paid you back: 1 bill updated. It is now under Transfers."),
    ).toBeTruthy();
    expect(onClose).toHaveBeenCalled();
    expect(await open("a")).toBe(20);
    expect(await open("b")).toBe(5);
    // The message's Undo puts everything back.
    await press("Undo");
    await waitFor(async () => expect(await open("b")).toBe(20));
  });

  it("waits for amounts that fit, and says what is left over", async () => {
    await seed(bill("a", "Bar"), credit(25));
    await pickNora();
    expect(screen.getByRole("dialog")).toHaveTextContent(/€5\.00 is not placed on a bill/);
    await retype(amount(/^Amount for Bar/), "");
    const save = screen.getByRole("button", { name: "Save payback" }) as HTMLButtonElement;
    expect(screen.getByText("Enter an amount for each bill.")).toBeTruthy();
    expect(save.disabled).toBe(true);
    await userEvent.type(amount(/^Amount for Bar/), "21");
    expect(screen.getByText("That is more than is still open on the bill.")).toBeTruthy();
    expect(save.disabled).toBe(true);
    await retype(amount(/^Amount for Bar/), "10");
    expect(screen.getByRole("dialog")).toHaveTextContent(/€15\.00 is not placed on a bill/);
    expect(save.disabled).toBe(false);
  });

  // protects=the user can change an old bill's share (first test of the plan)
  it("says an old bill's part is assumed equal, and takes the corrected amounts", async () => {
    await seed(bill("a", "Bar", { amount: 60, owed_by: "Nora, Ben" }), credit(30));
    await pickNora();
    expect(screen.getByText(/equal parts/i)).toBeTruthy();
    expect(amount(/^Amount for Bar/).value).toBe("20");
    await press(/^Change shares: Bar/);
    await retype(await screen.findByRole("textbox", { name: "Nora" }), "30");
    await retype(screen.getByRole("textbox", { name: "Ben" }), "10");
    await press("Save");
    await waitFor(() => expect(amount(/^Amount for Bar/).value).toBe("30"));
    expect(screen.queryByText(/equal parts/i)).toBeNull();
    await press("Save payback");
    await waitFor(async () => expect(await open("a")).toBe(0));
    expect(await open("a", "ben")).toBe(10);
  });

  // protects=the user's own choice of bill, when correcting a share reads the bills again
  it("keeps the bill you chose when you then correct its shares", async () => {
    await seed(
      bill("a", "Bar", { booking_date: "2026-10-01" }),
      bill("b", "Pizzeria", { amount: 60, owed_by: "Nora, Ben" }),
      credit(20),
    );
    await pickNora();
    await userEvent.click(screen.getByRole("checkbox", { name: /Bar/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /Pizzeria/ }));
    expect(amount(/^Amount for Pizzeria/).value).toBe("20");
    await press(/^Change shares: Pizzeria/);
    await retype(await screen.findByRole("textbox", { name: "Nora" }), "15");
    await retype(screen.getByRole("textbox", { name: "Ben" }), "25");
    await press("Save");
    // Nora's whole part was ticked, so it follows the correction; Bar stays out.
    await waitFor(() => expect(amount(/^Amount for Pizzeria/).value).toBe("15"));
    expect(screen.getByRole("checkbox", { name: /Bar/ })).not.toBeChecked();
    await press("Save payback");
    await waitFor(async () => expect(await open("b")).toBe(0));
    expect(await open("a")).toBe(20);
  });

  it("keeps a part you typed when the shares are corrected, but never more than is open", async () => {
    await seed(bill("a", "Bar", { amount: 60, owed_by: "Nora, Ben" }), credit(30));
    await pickNora();
    await retype(amount(/^Amount for Bar/), "12");
    const correct = async (nora: string, ben: string) => {
      await press(/^Change shares: Bar/);
      await retype(await screen.findByRole("textbox", { name: "Nora" }), nora);
      await retype(screen.getByRole("textbox", { name: "Ben" }), ben);
      await press("Save");
      await waitFor(() => expect(screen.queryByRole("textbox", { name: "Ben" })).toBeNull());
      await waitFor(() => expect(screen.getByRole("dialog")).toHaveTextContent(`€${nora}.00 open`));
    };
    await correct("25", "15");
    expect(amount(/^Amount for Bar/).value).toBe("12");
    await correct("10", "30");
    expect(amount(/^Amount for Bar/).value).toBe("10");
  });

  it("gives a share that grew no more than the money the other bills leave", async () => {
    await seed(
      bill("a", "Bar", { booking_date: "2026-10-01" }),
      bill("b", "Pizzeria", { amount: 60, owed_by: "Nora, Ben" }),
      credit(45),
    );
    await pickNora();
    // Off and on again: the same amounts, now the user's own choice.
    await userEvent.click(screen.getByRole("checkbox", { name: /Bar/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /Bar/ }));
    await press(/^Change shares: Pizzeria/);
    await retype(await screen.findByRole("textbox", { name: "Nora" }), "30");
    await retype(screen.getByRole("textbox", { name: "Ben" }), "10");
    await press("Save");
    await waitFor(() => expect(amount(/^Amount for Pizzeria/).value).toBe("25"));
    expect(amount(/^Amount for Bar/).value).toBe("20");
  });

  it("asks for a name on a bill that has none, and then lists it", async () => {
    await seed(bill("n", "Trattoria", { owed_by: null }), credit(20));
    await pickNoName();
    await press(/^Add names: Trattoria/);
    await press("+ New");
    await userEvent.type(await screen.findByRole("textbox", { name: "New name" }), "Nora{Enter}");
    await press("Save");
    expect(await screen.findByRole("checkbox", { name: /Trattoria/ })).toBeChecked();
  });
  const pickNoName = async () => {
    show();
    await press("This is a payback");
    await userEvent.type(await screen.findByRole("textbox", { name: "Someone else" }), "Nora");
    await press("Next");
    await press(/Bills with no name/);
  };

  it("says where the money waits, and leaves the Splitwise reminder to that place", async () => {
    const row = {
      group_name: "Trip",
      currency: "EUR",
      updated_at: "2026-10-20T00:00:00Z",
      basis: "pairwise",
    };
    await c.from("splitwise_balances").insert([
      { ...row, person: "Alex", balance: 12, is_me: true },
      { ...row, person: "Nora", balance: -12, is_me: false },
    ] as never);
    await seed(credit(12));
    await pickNora();
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "€12.00 is not placed on a bill. It won't count as income. It waits in Money to place, on Who owes you.",
    );
    expect(screen.getByRole("dialog")).not.toHaveTextContent("Splitwise");
  });

  it("does not mention Splitwise when the bills use all the money", async () => {
    const row = { group_name: "Trip", currency: "EUR", basis: "pairwise" };
    await c.from("splitwise_balances").insert([
      { ...row, person: "Alex", balance: 12, is_me: true },
      { ...row, person: "Nora", balance: -12, is_me: false },
    ] as never);
    await seed(bill("a", "Bar"), credit(20));
    await pickNora();
    expect(screen.getByRole("dialog")).not.toHaveTextContent(/Splitwise/);
  });

  it("offers to try again when the bills can't load", async () => {
    await seed(bill("a", "Bar"), credit(20));
    const rpc = c.rpc.bind(c) as (fn: string, a?: unknown) => unknown;
    let down = true;
    c.rpc = ((fn: string, a?: unknown) =>
      fn === "preview_payback" && down
        ? Promise.resolve({ data: null, error: { code: "PGRST202", message: "no function" } })
        : rpc(fn, a)) as never;
    show();
    await press("This is a payback");
    await press(/^Nora/);
    expect(await screen.findByRole("alert")).toHaveTextContent(/database update/);
    down = false;
    await press("Try again");
    expect(await screen.findByRole("textbox", { name: /^Amount for Bar/ })).toBeTruthy();
  });

  // protects=no second read of the bills once saved: the database refuses it ("already checked")
  // protects=a double click never shows an error for something that worked; fails_when=the second
  // click, before the screen draws again, waits in line and is refused: "Payment not found"
  it("saves and undoes once on a double click", async () => {
    await seed(bill("a", "Bar"), credit(20));
    const rpc = vi.spyOn(c, "rpc");
    const calls = (name: string) => rpc.mock.calls.filter(([fn]) => String(fn) === name).length;
    const twice = async (name: string) => {
      const button = await screen.findByRole("button", { name });
      act(() => {
        button.click();
        button.click();
      });
      await waitFor(() => expect(onClose).toHaveBeenCalled());
      await new Promise((r) => setTimeout(r, 200));
    };
    await pickNora();
    await twice("Save payback");
    expect(calls("apply_payback")).toBe(1);
    expect(await open("a")).toBe(0);
    cleanup();
    show();
    await press("Undo payback");
    await screen.findByRole("list", { name: "What changes" });
    await twice("Undo payback");
    expect(calls("undo_payback")).toBe(1);
    expect(await open("a")).toBe(20);
    expect(screen.queryByText("Couldn't undo")).toBeNull();
  });

  it("a double click on Undo in the message undoes once", async () => {
    await seed(bill("a", "Bar"), credit(20));
    const rpc = vi.spyOn(c, "rpc");
    await pickNora();
    await press("Save payback");
    const undo = await screen.findByRole("button", { name: "Undo" });
    act(() => {
      undo.click();
      undo.click();
    });
    await waitFor(async () => expect(await open("a")).toBe(20));
    await new Promise((r) => setTimeout(r, 200));
    expect(rpc.mock.calls.filter(([fn]) => String(fn) === "undo_payback")).toHaveLength(1);
    expect(screen.queryByText("Couldn't undo")).toBeNull();
  });

  it("lets you press Undo again after it failed", async () => {
    await seed(credit(20, { payback_contact: "Nora", flow_type: "transfer" }));
    const real = c.rpc.bind(c) as unknown as (f: string, a?: unknown) => Promise<unknown>;
    let fail = true;
    vi.spyOn(c, "rpc").mockImplementation(((fn: string, args?: unknown) => {
      if (fn !== "undo_payback" || !fail) return real(fn, args);
      fail = false;
      return Promise.resolve({ data: null, error: new Error("No connection") });
    }) as never);
    show();
    await press("Undo payback");
    await screen.findByRole("list", { name: "What changes" });
    await press("Undo payback");
    expect(await screen.findByText("Couldn't undo")).toBeTruthy();
    await press("Undo payback");
    await waitFor(async () => expect(await payment()).toMatchObject({ payback_contact: null }));
  });

  it("does not ask for the bills again after saving", async () => {
    await seed(bill("a", "Bar"), credit(20));
    const rpc = vi.spyOn(c, "rpc");
    const previews = () => rpc.mock.calls.filter(([fn]) => String(fn) === "preview_payback").length;
    await pickNora();
    expect(previews()).toBe(1);
    await press("Save payback");
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(previews()).toBe(1);
  });

  it("shows cents with two digits, and whole amounts without", async () => {
    await seed(
      bill("a", "Bar", { booking_date: "2026-10-01", personal_amount: 25.4 }),
      bill("b", "Pizzeria"),
      credit(34.6),
    );
    await pickNora();
    expect(amount(/^Amount for Bar/).value).toBe("14.60");
    expect(amount(/^Amount for Pizzeria/).value).toBe("20");
  });

  it("keeps the picker open when saving is refused", async () => {
    await seed(bill("a", "Bar"), credit(20));
    await pickNora();
    await c.from("transactions").update({ owed_settled: true }).eq("entry_reference", "a");
    await press("Save payback");
    expect(await screen.findByText("Couldn't save")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(await screen.findByText(/Nora has no open bills/)).toBeTruthy();
  });
});

describe("Did they pay in full?", () => {
  it.each([
    ["Yes", 0],
    ["No", 0.4],
  ])("waits for an answer, then %s leaves %d open", async (answer, left) => {
    await seed(bill("usd", "Diner", { currency: "USD" }), credit(9.8));
    await pickNora();
    expect(screen.getByRole("dialog")).toHaveTextContent(/\$20\.00 open/);
    const save = screen.getByRole("button", { name: "Save payback" }) as HTMLButtonElement;
    const question = screen.getByRole("group", { name: "Did Nora pay in full?" });
    expect(save.disabled).toBe(true);
    await userEvent.click(within(question).getByRole("radio", { name: answer }));
    expect(save.disabled).toBe(false);
    await userEvent.click(save);
    await waitFor(async () => expect(await open("usd")).toBe(left));
  });

  it("does not ask in one currency, or when the difference is above 3%", async () => {
    await seed(bill("a", "Bar"), bill("usd", "Diner", { currency: "USD" }), credit(19.9));
    await pickNora();
    expect(screen.queryByRole("group", { name: /pay in full/ })).toBeNull();
  });
});

describe("The payment's details", () => {
  it("says why a payment can't be a payback", async () => {
    await seed(credit(20, { pending: true }));
    show();
    expect(await screen.findByText(/hasn't confirmed this payment yet/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "This is a payback" })).toBeNull();
  });

  it("says so when the payment can't load", async () => {
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load this payment");
  });

  // protects=a lasting Undo whose confirmation lists what changes
  it("undoes a saved payback after showing what changes", async () => {
    await seed(bill("a", "Bar"), credit(20));
    await c.rpc("apply_payback", {
      p_account: ACC,
      p_ref: "pay",
      p_contact: "Nora",
      p_shares: [{ account_uid: ACC, entry_reference: "a", amount: 20 }],
    });
    show();
    expect(await screen.findByText("Payback from Nora")).toBeTruthy();
    await press("Undo payback");
    const changes = await screen.findByRole("list", { name: "What changes" });
    expect(
      within(changes)
        .getAllByRole("listitem")
        .map((l) => l.textContent),
    ).toEqual([
      "Bar, 10 Oct: Nora owes you €20.00 again.",
      "The payment counts as income again.",
      // Undo keeps the payer that saving remembered.
      "Alopex still remembers that this sender is Nora.",
    ]);
    await press("Keep it");
    expect(await open("a")).toBe(0);
    await press("Undo payback");
    await screen.findByRole("list", { name: "What changes" });
    await press("Undo payback");
    await waitFor(async () => expect(await open("a")).toBe(20));
    expect(onClose).toHaveBeenCalled();
    expect(await payment()).toMatchObject({ payback_contact: null });
  });

  it.each([
    ["nobody", null],
    ["somebody else since", "Ben"],
  ])("does not say so when the sender is remembered as %s", async (_who, contact) => {
    await seed(credit(20, { payback_contact: "Nora", flow_type: "transfer" }));
    if (contact) await c.from("payer_links").insert({ payer_key: "nora verdi", contact } as never);
    show();
    await press("Undo payback");
    const changes = await screen.findByRole("list", { name: "What changes" });
    expect(changes).not.toHaveTextContent("remembers");
  });

  it("still undoes when a bill it paid was deleted since", async () => {
    await seed(
      bill("a", "Bar", { owed_settled: true, settled_by_account: ACC, settled_by_ref: "pay" }),
      credit(20, { payback_contact: "Nora", flow_type: "transfer" }),
    );
    const from = c.from.bind(c) as (table: string) => unknown;
    show();
    await screen.findByText("Payback from Nora");
    // The database hides deleted payments from this view.
    const none = {
      select: () => none,
      eq: () => none,
      maybeSingle: () => Promise.resolve({ data: null, error: null }),
    };
    c.from = ((table: string) => (table === "v_transactions_eur" ? none : from(table))) as never;
    await press("Undo payback");
    const changes = await screen.findByRole("list", { name: "What changes" });
    expect(changes).toHaveTextContent("A deleted bill no longer counts as paid.");
    expect(screen.getByRole("button", { name: "Undo payback" })).toBeEnabled();
  });

  it.each(["payback_uses", "payer_links"])("does not undo blindly without %s", async (missing) => {
    await seed(credit(20, { payback_contact: "Nora", flow_type: "transfer" }));
    const from = c.from.bind(c) as (table: string) => unknown;
    // The database answers with an error, like a refused read.
    const failed = Promise.resolve({ data: null, error: { message: "offline" } });
    const refused: Record<string, unknown> = {
      select: () => refused,
      eq: () => refused,
      order: () => failed,
      maybeSingle: () => failed,
    };
    c.from = ((table: string) => (table === missing ? refused : from(table))) as never;
    show();
    await press("Undo payback");
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load what this changes");
    expect(screen.getByRole("button", { name: "Undo payback" })).toBeDisabled();
  });

  it("lets you take back 'not a payback'", async () => {
    await seed(credit(20, { payback_contact: "" }));
    show();
    expect(await screen.findByText("You said this is not a payback.")).toBeTruthy();
    await press("Undo");
    await press("Undo");
    await waitFor(async () => expect((await payment()).payback_contact).toBeNull());
  });
});
