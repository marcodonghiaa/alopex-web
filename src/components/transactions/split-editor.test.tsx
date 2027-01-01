import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  render as rtlRender,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { queryWrapper } from "@/test/query-wrapper";
import type { TransactionRow } from "@/lib/transactions";
import { setLocaleOverride } from "@/lib/locale";

const db = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/integrations/supabase/client", () => ({
  get supabase() {
    return db.client;
  },
}));

import { createFakeClient } from "@/lib/demo/fake-client";
import { useSplitMutation } from "./mutations";
import { SplitEditor } from "./split-editor";

let client: ReturnType<typeof createFakeClient>;
beforeEach(() => {
  client = createFakeClient(new Date("2026-11-08T12:00:00Z"));
  db.client = client;
});

const tx = (over: Partial<TransactionRow> = {}): TransactionRow => ({
  entry_reference: "r1",
  account_uid: "a1",
  booking_date: "2026-10-05",
  category: "Dine Out",
  transaction_type: "One-time",
  creditor_name: "Osteria",
  currency: "EUR",
  amount: 80,
  signed_amount_eur: -80,
  credit_debit_indicator: "DBIT",
  created_at: "2026-10-05T08:00:00Z",
  worth_it: null,
  personal_amount: null,
  owed_by: null,
  flow_type: "spend",
  refund_of: null,
  note: null,
  tags: [],
  ...over,
});
/** A payment that is already split, in the demo client too: its editor reads the saved amounts. */
const splitTx = async (
  over: { [K in keyof TransactionRow]?: TransactionRow[K] } & { import_batch_id?: string } = {},
) => {
  const { import_batch_id, ...rest } = over;
  const row = tx({ personal_amount: 20, owed_by: "Anna, Ben, Carla", ...rest });
  await client.from("transactions").insert({ ...row, import_batch_id } as never);
  return row;
};
const bill = { p_account: "a1", p_ref: "r1" };

const contacts = ["Anna", "Ben", "Carla"];
const show = async (row: TransactionRow, names = contacts) => {
  const onSave = vi.fn();
  rtlRender(<SplitEditor tx={row} onSave={onSave} saving={false} contacts={names} />, {
    wrapper: queryWrapper(),
  });
  await userEvent.click(screen.getByRole("button", { name: /^Split Osteria/ }));
  await screen.findByRole("button", { name: "Save" });
  return onSave;
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = (name: string | RegExp) => userEvent.click(button(name));
const box = (name: string) => screen.getByLabelText(name);
const type = async (name: string, text: string) => {
  await userEvent.clear(box(name));
  if (text) await userEvent.type(box(name), text);
};
const three = async () => {
  for (const name of contacts) await click(name);
};

describe("SplitEditor", () => {
  // protects=nobody's debt goes unnamed; fails_when=a split saves with no name on it
  it("can't be saved until someone is named", async () => {
    const onSave = await show(tx());
    expect(box("Your part")).toHaveValue("80");
    expect(button("Save")).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Add who owes the rest.");
    await click("Anna");
    expect(button("Save")).toBeEnabled();
    await click("Save");
    expect(onSave).toHaveBeenCalledWith({ mine: 40, shares: [{ person: "Anna", amount: 40 }] });
  });

  // protects=amounts always add up (the plan's Anna at €25); fails_when=a wrong total saves, or the
  // page doesn't say how much is off
  it("shares equally, and shows what to correct when the amounts don't add up", async () => {
    const onSave = await show(tx());
    await three();
    for (const name of ["Your part", ...contacts]) expect(box(name)).toHaveValue("20");
    await type("Anna", "25");
    expect(screen.getByRole("status")).toHaveTextContent("€5.00 too much");
    expect(button("Save")).toBeDisabled();
    // Nobody else's amount moved.
    expect(box("Ben")).toHaveValue("20");
    await type("Ben", "15");
    expect(screen.queryByRole("status")).toBeNull();
    await click("Save");
    expect(onSave).toHaveBeenCalledWith({
      mine: 20,
      shares: [
        { person: "Anna", amount: 25 },
        { person: "Ben", amount: 15 },
        { person: "Carla", amount: 20 },
      ],
    });
  });

  it("puts equal amounts back with Split equally", async () => {
    await show(tx({ amount: 10 }));
    expect(button("Split equally")).toBeDisabled();
    await click("Anna");
    await click("Ben");
    await type("Your part", "abc");
    await click("Split equally");
    expect(box("Your part")).toHaveValue("3.33");
    expect(box("Anna")).toHaveValue("3.34");
    expect(box("Ben")).toHaveValue("3.33");
    expect(button("Save")).toBeEnabled();
  });

  it("keeps amounts you typed when a person is added or taken off", async () => {
    await show(tx());
    await click("Anna");
    await type("Anna", "30");
    await click("Ben");
    expect(box("Anna")).toHaveValue("30");
    expect(box("Ben")).toHaveValue("10");
    await click("Ben");
    expect(button("Ben")).toHaveAttribute("aria-pressed", "false");
    expect(box("Anna")).toHaveValue("30");
  });

  it("replaces an amount when you step into its box and type", async () => {
    await show(tx());
    await click("Anna");
    box("Your part").focus();
    await userEvent.keyboard("25");
    expect(box("Your part")).toHaveValue("25");
  });

  it("lets your part be nothing", async () => {
    const onSave = await show(tx());
    await click("Anna");
    await type("Your part", "0");
    await type("Anna", "80");
    await click("Save");
    expect(onSave).toHaveBeenCalledWith({ mine: 0, shares: [{ person: "Anna", amount: 80 }] });
  });

  it("left-open #1 says why an unclear amount like 1,250 is refused, tied to its field", async () => {
    await show(tx());
    await click("Anna");
    await type("Anna", "1,250");
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent('"1,250" could mean 1250 or 1.25');
    expect(box("Anna")).toHaveAttribute("aria-invalid", "true");
    expect(box("Anna")).toHaveAttribute("aria-describedby", status.id);
    await type("Anna", "");
    expect(status).toHaveTextContent("Enter an amount for Anna.");
    expect(button("Save")).toBeDisabled();
  });

  it("polish-4 #2 speaks the chosen decimal mark, and reads both", async () => {
    setLocaleOverride("it-IT");
    try {
      const onSave = await show(tx({ amount: 23.78 }));
      await click("Anna");
      await click("Ben");
      expect(box("Your part")).toHaveValue("7,93");
      await type("Your part", "7.92");
      await type("Anna", "7,94");
      await click("Save");
      expect(onSave).toHaveBeenCalledWith({
        mine: 7.92,
        shares: [
          { person: "Anna", amount: 7.94 },
          { person: "Ben", amount: 7.92 },
        ],
      });
    } finally {
      setLocaleOverride("");
    }
  });

  it("polish-4 #2 keeps Latin digits in the boxes so they can be read back", async () => {
    setLocaleOverride("");
    Object.defineProperty(navigator, "language", { value: "ar-EG", configurable: true });
    try {
      await show(tx({ amount: 23.78 }));
      expect(box("Your part")).toHaveValue("23.78");
    } finally {
      Object.defineProperty(navigator, "language", { value: "en-GB", configurable: true });
    }
  });

  it("adds a new name once, refuses one the database can't keep, and Escape cancels", async () => {
    await show(tx(), ["Anna"]);
    const add = async (name: string) => {
      if (!screen.queryByLabelText("New name")) await click("+ New");
      await type("New name", name);
      await userEvent.keyboard("{Enter}");
    };
    await add("   ");
    await add("anna");
    expect(button("Anna")).toHaveAttribute("aria-pressed", "true");
    await add("Dora, Elio");
    expect(screen.getByRole("alert")).toHaveTextContent("One name at a time, without a comma.");
    await add("not assigned");
    expect(screen.getByRole("alert")).toHaveTextContent("Type the person's name.");
    await userEvent.clear(box("New name"));
    await userEvent.paste("x".repeat(101));
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("up to 100 characters");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByLabelText("New name")).toBeNull();
    await add(" Dora ");
    expect(box("Dora")).toHaveValue("26.66");
    expect(
      within(screen.getByRole("group", { name: "Who owes the rest" })).getAllByRole("button"),
    ).toHaveLength(3);
  });

  // protects=seeing the amounts: the box grows after opening, and never changes side by itself;
  // fails_when=it opens in the smaller space and most of it is cut off
  it("opens on the side with more room", async () => {
    // The box fits on both sides while it is still small, so only the choice made here decides.
    const root = document.documentElement;
    Object.defineProperty(root, "clientHeight", { value: window.innerHeight, configurable: true });
    Object.defineProperty(root, "clientWidth", { value: window.innerWidth, configurable: true });
    const spy = vi
      .spyOn(HTMLButtonElement.prototype, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(300, window.innerHeight * 0.6, 100, 44));
    try {
      await show(tx());
      await waitFor(() => expect(screen.getByRole("dialog")).toHaveAttribute("data-side", "top"));
    } finally {
      spy.mockRestore();
      Reflect.deleteProperty(root, "clientHeight");
      Reflect.deleteProperty(root, "clientWidth");
    }
  });

  it("polish-4 #12 gives every name and button a 44px tap target", async () => {
    await show(tx());
    for (const name of ["Anna", "+ New", "Split equally", "Save"])
      expect(button(name)).toHaveClass("min-h-11");
  });

  // Polish 4 #5: money in can't be owed to me. fails_when=the chip says "owed" on money in
  it("says 'not mine', not 'owed', on split money in", async () => {
    await show(await splitTx({ credit_debit_indicator: "CRDT" }));
    expect(screen.getByText(/Not mine €60\.00/)).toBeInTheDocument();
    expect(await screen.findByRole("group", { name: "Who gets the rest" })).toBeTruthy();
    expect(screen.queryByText(/owe/i)).toBeNull();
  });
});

describe("SplitEditor on a payment that is already split", () => {
  it("opens with each person's saved amount, and Clear makes it all yours", async () => {
    const row = await splitTx();
    await client.rpc("save_split", {
      ...bill,
      p_mine: 20,
      p_shares: [
        { person: "Anna", amount: 45 },
        { person: "Ben", amount: 15 },
      ],
    });
    const onSave = await show({ ...row, owed_by: "Anna, Ben" });
    expect(button(/^Split Osteria/)).toHaveTextContent("Owed €60.00");
    expect(box("Anna")).toHaveValue("45");
    expect(box("Ben")).toHaveValue("15");
    expect(screen.queryByLabelText("Carla")).toBeNull();
    await click("Clear");
    expect(onSave).toHaveBeenCalledWith(null);
  });

  it("offers no Clear when there is nothing to clear", async () => {
    await show(tx());
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });

  // protects=old splits with no name; fails_when=your part changes by itself when you name someone
  it("asks an old split for a name, and keeps your part", async () => {
    await show(await splitTx({ owed_by: null }));
    expect(box("Your part")).toHaveValue("20");
    expect(button("Save")).toBeDisabled();
    await click("Anna");
    expect(box("Your part")).toHaveValue("20");
    expect(box("Anna")).toHaveValue("60");
    expect(button("Save")).toBeEnabled();
  });

  // protects=what was already paid; fails_when=a paid person can be removed or go under it
  it("keeps who already paid, for at least what they paid", async () => {
    const row = await splitTx();
    await client.rpc("settle_share", { ...bill, p_person: "Anna", p_amount: 15 });
    await show(row);
    expect(button("Anna")).toBeDisabled();
    expect(button("Ben")).toBeEnabled();
    expect(button("Clear")).toBeDisabled();
    expect(screen.getByText("Anna €15.00").closest("p")).toHaveTextContent(
      "To clear this split, first reopen it on Who owes you.",
    );
    await type("Anna", "10");
    expect(screen.getByRole("status")).toHaveTextContent("Anna already paid €15.00");
  });

  it("says when a payback holds the split, saved or old", async () => {
    const row = await splitTx({ owed_by: "Nora" });
    await client.rpc("save_split", {
      ...bill,
      p_mine: 20,
      p_shares: [{ person: "Nora", amount: 60 }],
    });
    await client.from("payback_uses").insert({
      id: "u1",
      kind: "share",
      bill_account: "a1",
      bill_ref: "r1",
      person_key: "nora",
      amount: 60,
    } as never);
    await show(row);
    expect(screen.getByText(/can't be cleared while a payback counts on it/)).toBeTruthy();
    expect(button("Clear")).toBeDisabled();
  });

  it("doesn't offer to reopen an old split that a payback settled", async () => {
    const row = await splitTx({ owed_by: "Nora" });
    await client
      .from("transactions")
      .update({ owed_settled: true, settled_by_account: "a1", settled_by_ref: "p1" } as never)
      .eq("entry_reference", "r1");
    rtlRender(<SplitEditor tx={row} onSave={vi.fn()} saving={false} />, {
      wrapper: queryWrapper(),
    });
    await userEvent.click(button(/^Split Osteria/));
    expect(await screen.findByText(/A payback settled this split/)).toBeTruthy();
    expect(screen.queryByText(/Reopen/)).toBeNull();
  });

  // "Already paid" makes the box taller than the screen: below its edge, the reason was never seen.
  // fails_when=Save is grey and the reason scrolls out of view
  it("keeps the reason Save is off next to Save, in the row that never scrolls away", async () => {
    const row = await splitTx({ owed_by: "Nora" });
    await client.rpc("settle_share", { ...bill, p_person: "Nora", p_amount: 15 });
    await show(row);
    await type("Nora", "10");
    expect(button("Save")).toBeDisabled();
    const pinned = button("Save").closest<HTMLElement>(".sticky")!;
    expect(within(pinned).getByRole("status")).toHaveTextContent(/Nora already paid €15\.00/);
  });

  // The database gives each written name a part, then adds up the same person's.
  // fails_when=saving an untouched old split changes what people owe
  it("shows a name written twice on an old split once, with both parts", async () => {
    await show(await splitTx({ owed_by: "Anna, anna, Ben" }));
    expect(box("Anna")).toHaveValue("40");
    expect(box("Ben")).toHaveValue("20");
    expect(button("Save")).toBeEnabled();
  });

  it("asks who gets the rest of money in", async () => {
    await show(tx({ credit_debit_indicator: "CRDT" }));
    expect(screen.getByRole("status")).toHaveTextContent("Add who gets the rest.");
  });

  // protects=changing a refund someone already took part of; fails_when=it is saved on the payment,
  // which the database refuses once something is paid
  it("saves a part-settled refund as shares", async () => {
    const row = await splitTx({ owed_by: "Nora", credit_debit_indicator: "CRDT" });
    await client.rpc("settle_share", { ...bill, p_person: "Nora", p_amount: 15 });
    const save = renderHook(() => useSplitMutation(new QueryClient(), "2026-10"), {
      wrapper: queryWrapper(),
    }).result;
    const onSave = await show(row);
    await type("Your part", "10");
    await type("Nora", "70");
    await click("Save");
    await act(() => save.current.mutateAsync({ tx: row, split: onSave.mock.calls[0]![0] }));
    const { data } = await client.from("person_shares").select("*").eq("entry_reference", "r1");
    expect(data).toMatchObject([{ person: "Nora", owed: 70, paid: 15, open: 55 }]);
  });

  it("sends a settled old split and a Splitwise one elsewhere", async () => {
    const settled = await splitTx();
    await client.from("transactions").update({ owed_settled: true }).eq("entry_reference", "r1");
    const first = rtlRender(<SplitEditor tx={settled} onSave={vi.fn()} saving={false} />, {
      wrapper: queryWrapper(),
    });
    await userEvent.click(button(/^Split Osteria/));
    expect(await screen.findByText(/Reopen it on Who owes you to change it/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    first.unmount();

    const linked = await splitTx({ entry_reference: "r2", import_batch_id: "batch" });
    rtlRender(<SplitEditor tx={linked} onSave={vi.fn()} saving={false} />, {
      wrapper: queryWrapper(),
    });
    await userEvent.click(button(/^Split Osteria/));
    expect(await screen.findByText(/comes from Splitwise/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("offers a retry when the saved amounts can't be loaded, instead of guessing them", async () => {
    const row = await splitTx();
    const from = client.from.bind(client);
    let fail = true;
    client.from = ((table: string) => {
      if (fail && table === "payment_shares") throw new Error("offline");
      return (from as (t: string) => unknown)(table);
    }) as never;
    rtlRender(<SplitEditor tx={row} onSave={vi.fn()} saving={false} />, {
      wrapper: queryWrapper(),
    });
    await userEvent.click(button(/^Split Osteria/));
    expect(await screen.findByText(/Couldn't load this split/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    fail = false;
    await click("Try again");
    await waitFor(() => expect(box("Anna")).toHaveValue("20"));
  });
});
