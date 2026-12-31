import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const db = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/integrations/supabase/client", () => ({
  get supabase() {
    return db.client;
  },
}));

import { toast } from "sonner";
import { createFakeClient } from "@/lib/demo/fake-client";
import { DEMO_USER_ID } from "@/lib/demo/generate";
import { Route } from "@/routes/_authenticated/splitwise";

const Page = Route.options.component as () => React.JSX.Element;
vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 5_000 });

const ACC = "place-acc";
const row = (ref: string, over: Record<string, unknown> = {}) => ({
  entry_reference: ref,
  account_uid: ACC,
  user_id: DEMO_USER_ID,
  amount: 40,
  personal_amount: null,
  owed_by: null,
  currency: "EUR",
  booking_date: "2026-10-10",
  credit_debit_indicator: "DBIT",
  creditor_name: ref,
  category: "Dine Out",
  flow_type: "spend",
  owed_settled: false,
  payback_contact: null,
  ...over,
});
const payback = (ref: string, contact: string, amount: number, over = {}) =>
  row(ref, {
    amount,
    credit_debit_indicator: "CRDT",
    creditor_name: null,
    debtor_name: `${contact.toUpperCase()} VERDI`,
    category: "Transfer",
    flow_type: "transfer",
    flow_source: "user",
    payback_contact: contact,
    booking_date: "2026-10-12",
    ...over,
  });
const splitwise = (person: string, group_name: string, open: number, currency = "EUR") => ({
  group_name,
  person,
  balance: -open,
  currency,
  is_me: false,
  basis: "api",
  updated_at: "2026-10-01T09:00:00Z",
  user_id: DEMO_USER_ID,
});

let c: ReturnType<typeof createFakeClient>;
let queries: QueryClient;
beforeEach(async () => {
  c = createFakeClient(new Date("2026-10-20T12:00:00Z"));
  db.client = c;
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // Only this test's payments and debts.
  await c.from("transactions").delete().neq("entry_reference", "");
  await c.from("payment_shares").delete().neq("person_key", "");
  await c.from("payback_uses").delete().neq("id", "");
  await c.from("splitwise_balances").delete().neq("person", "");
});
afterEach(cleanup);

const seed = (...rows: Array<Record<string, unknown>>) =>
  c.from("transactions").insert(rows as never);
const owes = (...rows: Array<Record<string, unknown>>) =>
  c.from("splitwise_balances").insert(rows as never);
/** Opens the page afresh, as after a reload. */
const visit = () => {
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  comeBack();
};
/** Leaves the page and opens it again, without a reload. */
const comeBack = () => {
  cleanup();
  render(
    <QueryClientProvider client={queries}>
      <Page />
    </QueryClientProvider>,
  );
};
const section = () => screen.findByRole("region", { name: /^Money to place/ });
const card = async (name: RegExp) =>
  within(await section())
    .getByText(name)
    .closest("li")!;
const press = async (el: HTMLElement, name: string | RegExp) =>
  userEvent.click(within(el).getByRole("button", { name }));
/** Two clicks before the screen draws again, as in a fast double click. */
const twice = (button: HTMLElement) =>
  act(() => {
    button.click();
    button.click();
  });
const uses = async () => (await c.from("payback_uses").select("kind, amount")).data!;
const bill = async (ref: string) =>
  (
    await c
      .from("transactions")
      .select("personal_amount, owed_by, owed_settled")
      .eq("entry_reference", ref)
      .single()
  ).data!;

describe("Money to place", () => {
  it("applies nothing without a tap, and a skipped card is still there after a reload", async () => {
    await owes(splitwise("Anna", "Casa", 30));
    await seed(
      row("Osteria", { personal_amount: 20, owed_by: "Ben" }),
      payback("ben", "Ben", 8),
      payback("anna", "Anna", 12),
      payback("carla", "Carla", 5),
    );
    visit();
    expect(within(await section()).getAllByRole("listitem")).toHaveLength(3);
    expect(await card(/from Ben/)).toHaveTextContent("€8.00 from Ben");
    visit();
    expect(within(await section()).getAllByRole("listitem")).toHaveLength(3);
    expect(await uses()).toEqual([]);
    expect(await bill("Osteria")).toMatchObject({ personal_amount: 20, owed_settled: false });
  });

  it("puts the money on the suggested bill, never on your own part", async () => {
    await seed(row("Osteria", { personal_amount: 34, owed_by: "Ben" }), payback("ben", "Ben", 8));
    visit();
    const ben = await card(/from Ben/);
    // Said before the tap: what goes there, and what does not.
    expect(ben).toHaveTextContent("Ben owes €6.00 on Osteria");
    expect(ben).toHaveTextContent("€2.00 is left to place after that.");
    await press(ben, "Put €6.00 on Osteria");
    await waitFor(async () => expect(await card(/from Ben/)).toHaveTextContent("€2.00 from Ben"));
    expect(await card(/from Ben/)).toHaveTextContent("part of €8.00");
    expect(await bill("Osteria")).toMatchObject({ personal_amount: 34, owed_settled: true });
    expect(await uses()).toMatchObject([{ kind: "share", amount: 6 }]);
  });

  it("dismisses only after a second yes, and the card does not come back", async () => {
    await seed(payback("carla", "Carla", 5), payback("dora", "Dora", 7));
    visit();
    await press(await card(/from Carla/), /^Stop asking/);
    const question = { name: "Stop asking about this €5.00?" };
    await press(screen.getByRole("group", question), "Keep it");
    expect(await uses()).toEqual([]);
    await press(await card(/from Carla/), /^Stop asking/);
    await press(screen.getByRole("group", question), "Dismiss");
    await waitFor(() => expect(screen.queryByText(/from Carla/)).toBeNull());
    visit();
    await card(/from Dora/);
    expect(screen.queryByText(/from Carla/)).toBeNull();
  });

  it("reminds you to record it in Splitwise only when a part went there, until Done", async () => {
    await owes(splitwise("Anna", "Casa", 5), splitwise("Anna", "Lisbona", 18, "USD"));
    await seed(
      row("Osteria", { personal_amount: 20, owed_by: "Ben" }),
      payback("anna", "Anna", 5),
      payback("ben", "Ben", 20),
    );
    visit();
    await press(await card(/from Ben/), "Put €20.00 on Osteria");
    await waitFor(() => expect(screen.queryByText(/from Ben/)).toBeNull());
    expect(screen.queryByRole("region", { name: "Record in Splitwise" })).toBeNull();
    await press(await card(/from Anna/), "Send €5.00 to Splitwise");
    // The last card: the list goes, the reminder stays.
    const reminder = await screen.findByRole("region", { name: "Record in Splitwise" });
    expect(reminder).toHaveTextContent("Anna paid you €5.00 in Casa");
    await waitFor(() => expect(screen.queryByText(/from Anna/)).toBeNull());
    // With many cards it would be out of sight: focus brings it on screen.
    await waitFor(() => expect(within(reminder).getByRole("listitem")).toHaveFocus());
    await press(reminder, /^Done/);
    expect(screen.queryByRole("region", { name: "Record in Splitwise" })).toBeNull();
    await waitFor(() => expect(document.getElementById("split-bills")).toHaveFocus());
  });

  const choose = async (contact: RegExp, name: "Change" | "Choose a payment") => {
    await press(await card(contact), name);
    return screen.findByRole("dialog");
  };

  it("puts the money on a payment you choose, and says first what that lowers", async () => {
    await seed(
      row("Cinema", { amount: 30 }),
      row("Osteria"),
      row("Waiting", { pending: true }),
      row("Refunded", { flow_type: "refunded" }),
      row("Moved", { flow_type: "transfer" }),
      row("FromSplitwise", { import_batch_id: "b" }),
      payback("carla", "Carla", 12),
    );
    visit();
    const sheet = await choose(/from Carla/, "Choose a payment");
    expect(sheet).toHaveTextContent("Where does this €12.00 go?");
    const list = await within(sheet).findByRole("list", { name: "Payments" });
    // Only what the database accepts: booked spending of your own.
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    await press(list, /^Cinema/);
    expect(sheet).toHaveTextContent("Your part goes from €30.00 to €18.00");
    await press(sheet, "Put €12.00 here");
    await waitFor(() => expect(screen.queryByText(/from Carla/)).toBeNull());
    expect(await bill("Cinema")).toMatchObject({
      personal_amount: 18,
      owed_by: "Carla",
      owed_settled: true,
    });
  });

  it("splits a choice that pays a debt and lowers your part, and takes a smaller amount", async () => {
    await seed(row("Osteria", { personal_amount: 35, owed_by: "Ben" }), payback("ben", "Ben", 12));
    visit();
    const sheet = await choose(/from Ben/, "Change");
    await press(await within(sheet).findByRole("list", { name: "Payments" }), /^Osteria/);
    expect(sheet).toHaveTextContent("€5.00 pays what Ben owes here");
    expect(sheet).toHaveTextContent("Your part goes from €35.00 to €28.00");
    const amount = within(sheet).getByRole("textbox", { name: /^Amount/ });
    await userEvent.clear(amount);
    expect(within(sheet).getByRole("button", { name: /^Put/ })).toBeDisabled();
    await userEvent.type(amount, "13");
    expect(sheet).toHaveTextContent("Up to €12.00 fits here.");
    expect(within(sheet).getByRole("button", { name: /^Put/ })).toBeDisabled();
    await userEvent.clear(amount);
    await userEvent.type(amount, "6");
    expect(sheet).toHaveTextContent("Your part goes from €35.00 to €34.00");
    expect(sheet).toHaveTextContent("€6.00 is left to place after that.");
    await press(sheet, "Put €6.00 here");
    await waitFor(async () => expect(await card(/from Ben/)).toHaveTextContent("€6.00 from Ben"));
    expect(await bill("Osteria")).toMatchObject({ personal_amount: 34 });
  });

  // protects=money moves only on a tap meant for it; fails_when=focus lands on the next "Put" button
  // after a save, so the second half of a double Return places the rest too
  it("a double Return saves once, and focus lands on the card, not on a button", async () => {
    await seed(
      row("Osteria", { personal_amount: 20, owed_by: "Ben" }),
      row("Cinema"),
      payback("ben", "Ben", 8),
    );
    visit();
    const sheet = await choose(/from Ben/, "Change");
    await press(await within(sheet).findByRole("list", { name: "Payments" }), /^Cinema/);
    const amount = within(sheet).getByRole("textbox", { name: /^Amount/ });
    await userEvent.clear(amount);
    await userEvent.type(amount, "3{Enter}");
    await waitFor(async () => {
      expect(await card(/from Ben/)).toHaveTextContent("€5.00 from Ben");
      expect(await card(/from Ben/)).toHaveFocus();
    });
    await userEvent.keyboard("{Enter}");
    await new Promise((r) => setTimeout(r, 200));
    expect(await uses()).toMatchObject([{ kind: "extra", amount: 3 }]);
  });

  // protects=one tap meant, one save; fails_when=a second click before the screen draws again waits
  // in line and places the same amount once more, as a double click did on a real database
  it("a double click on Put saves once, in the sheet and on the card", async () => {
    await seed(
      row("Osteria", { personal_amount: 37, owed_by: "Ada" }),
      row("Cinema"),
      payback("ben", "Ben", 8),
      payback("ada", "Ada", 9),
    );
    visit();
    const sheet = await choose(/from Ben/, "Choose a payment");
    await press(await within(sheet).findByRole("list", { name: "Payments" }), /^Cinema/);
    const amount = within(sheet).getByRole("textbox", { name: /^Amount/ });
    await userEvent.clear(amount);
    await userEvent.type(amount, "3");
    twice(within(sheet).getByRole("button", { name: "Put €3.00 here" }));
    await waitFor(async () => expect(await card(/from Ben/)).toHaveTextContent("€5.00 from Ben"));
    await new Promise((r) => setTimeout(r, 200));
    expect(await uses()).toMatchObject([{ kind: "extra", amount: 3 }]);
    expect(await card(/from Ben/)).toHaveTextContent("€5.00 from Ben");

    // The guard lets go: the next answer is saved, also once.
    const calls = vi.spyOn(c, "rpc");
    twice(within(await card(/from Ada/)).getByRole("button", { name: /^Put €3\.00/ }));
    await waitFor(async () => expect(await card(/from Ada/)).toHaveTextContent("€6.00 from Ada"));
    await new Promise((r) => setTimeout(r, 200));
    expect(calls.mock.calls.filter(([fn]) => (fn as string) === "place_payback")).toHaveLength(1);
  });

  // protects=no false error after a good dismiss; fails_when=the second click dismisses it again
  it("a double click on Dismiss asks the database once", async () => {
    await seed(payback("ben", "Ben", 8));
    visit();
    await press(await card(/from Ben/), /^Stop asking/);
    const calls = vi.spyOn(c, "rpc");
    twice(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: /^Money to place/ })).toBeNull(),
    );
    await new Promise((r) => setTimeout(r, 200));
    expect(calls.mock.calls.filter(([fn]) => (fn as string) === "dismiss_payback")).toHaveLength(1);
  });

  it("keeps the old amount's button off until the list is read again", async () => {
    await seed(row("Osteria", { personal_amount: 34, owed_by: "Ben" }), payback("ben", "Ben", 8));
    // As over a network: the demo client alone answers before the screen can draw.
    const rpc = c.rpc.bind(c) as unknown as (f: string, a?: unknown) => Promise<unknown>;
    db.client = Object.assign(c, {
      rpc: async (fn: string, args?: unknown) => {
        await new Promise((r) => setTimeout(r, 40));
        return rpc(fn, args);
      },
    });
    visit();
    const put = within(await card(/from Ben/)).getByRole("button", { name: /^Put €6\.00/ });
    const seen: Array<string> = [];
    let saving = false;
    const watch = new MutationObserver(() => {
      const now = put.isConnected && /€6\.00/.test(put.textContent ?? "");
      if (now && put.hasAttribute("disabled")) saving = true;
      if (saving && now && !put.hasAttribute("disabled")) seen.push("on again");
    });
    watch.observe(document.body, { subtree: true, childList: true, attributes: true });
    await userEvent.click(put);
    await waitFor(async () => expect(await card(/from Ben/)).toHaveTextContent("€2.00 from Ben"));
    watch.disconnect();
    expect(saving).toBe(true);
    expect(seen).toEqual([]);
  });

  it("finds an older payment by name, and says when nothing matches", async () => {
    await seed(row("Cinema"), row("Osteria"), payback("carla", "Carla", 12));
    visit();
    const sheet = await choose(/from Carla/, "Choose a payment");
    const search = within(sheet).getByRole("searchbox", { name: "Search your payments" });
    await userEvent.type(search, "cine");
    await waitFor(() =>
      expect(within(sheet).queryByRole("button", { name: /^Osteria/ })).toBeNull(),
    );
    expect(within(sheet).getByRole("button", { name: /^Cinema/ })).toBeTruthy();
    await userEvent.type(search, "zzz");
    expect(await within(sheet).findByText("No payment of yours matches.")).toBeTruthy();
  });

  it("lists the bills the person owes on first, however old", async () => {
    const recent = Array.from({ length: 55 }, (_, i) => row(`Shop ${i}`));
    await seed(
      ...recent,
      row("Old dinner", { personal_amount: 30, owed_by: "Ben", booking_date: "2025-03-01" }),
      payback("ben", "Ben", 12),
    );
    visit();
    const sheet = await choose(/from Ben/, "Change");
    const list = await within(sheet).findByRole("list", { name: "Payments" });
    expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("Old dinner");
    expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("Ben owes €10.00");
    expect(sheet).toHaveTextContent("Search to find an older one.");
  });

  it("says there are older payments also when some of the newest can't take money", async () => {
    await seed(
      row("Older", { booking_date: "2025-03-01" }),
      ...Array.from({ length: 50 }, (_, i) =>
        row(`Shop ${i}`, i < 3 ? { personal_amount: 0, flow_type: "spend" } : {}),
      ),
      payback("carla", "Carla", 12),
    );
    visit();
    const sheet = await choose(/from Carla/, "Choose a payment");
    const list = await within(sheet).findByRole("list", { name: "Payments" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(47);
    expect(sheet).toHaveTextContent("Search to find an older one.");
    await userEvent.type(within(sheet).getByRole("searchbox"), "shop");
    expect(await within(sheet).findByText(/newest that match/)).toBeTruthy();
  });

  it("doesn't suggest a bill the bank hasn't confirmed", async () => {
    await seed(
      row("Osteria", { personal_amount: 20, owed_by: "Ben", pending: true }),
      payback("ben", "Ben", 8),
    );
    visit();
    const ben = await card(/from Ben/);
    expect(ben).toHaveTextContent("your bank hasn't confirmed that payment yet");
    expect(within(ben).queryByRole("button", { name: /^Put/ })).toBeNull();
    expect(within(ben).getByRole("button", { name: "Choose a payment" })).toBeTruthy();
  });

  it("suggests the bill of exactly this amount before an older one", async () => {
    await seed(
      row("Old", { personal_amount: 10, owed_by: "Ben", booking_date: "2026-09-01" }),
      row("Exact", { personal_amount: 32, owed_by: "Ben" }),
      payback("ben", "Ben", 8),
    );
    visit();
    expect(
      within(await card(/from Ben/)).getByRole("button", { name: "Put €8.00 on Exact" }),
    ).toBeTruthy();
  });

  it("uses the rate of the day the money came for a bill in another currency", async () => {
    await c.from("fx_rates").delete().eq("currency", "USD");
    await c.from("fx_rates").insert([
      { currency: "USD", date: "2026-10-01", rate_to_eur: 0.5 },
      { currency: "USD", date: "2026-10-15", rate_to_eur: 0.9 },
    ] as never);
    await seed(
      row("Diner", { currency: "USD", personal_amount: 20, owed_by: "Ben" }),
      payback("ben", "Ben", 30),
    );
    visit();
    const ben = await card(/from Ben/);
    expect(ben).toHaveTextContent("Ben owes US$20.00 on Diner");
    await press(ben, "Put €10.00 on Diner");
    await waitFor(async () => expect(await card(/from Ben/)).toHaveTextContent("€20.00 from Ben"));
    expect(await bill("Diner")).toMatchObject({ personal_amount: 20, owed_settled: true });
  });

  it("names every Splitwise group the money went to, in its own currency", async () => {
    await c.from("fx_rates").delete().eq("currency", "USD");
    await c
      .from("fx_rates")
      .insert([{ currency: "USD", date: "2026-10-01", rate_to_eur: 0.5 }] as never);
    await owes(splitwise("Anna", "Casa", 5), splitwise("Anna", "Lisbona", 18, "USD"));
    await seed(payback("anna", "Anna", 9));
    visit();
    await press(await card(/from Anna/), "Send €9.00 to Splitwise");
    const reminder = await screen.findByRole("region", { name: "Record in Splitwise" });
    expect(reminder).toHaveTextContent("Anna paid you €5.00 in Casa");
    expect(reminder).toHaveTextContent("Anna paid you US$8.00 in Lisbona");
  });

  it("offers Dismiss behind a swipe too, and asks there as well", async () => {
    await seed(payback("carla", "Carla", 5));
    visit();
    const li = await card(/from Carla/);
    expect(within(li).queryByRole("button", { name: "Stop asking" })).toBeNull();
    const pt = (x: number) => ({ touches: [{ clientX: x, clientY: 100 }] });
    fireEvent.touchStart(li, pt(300));
    fireEvent.touchMove(li, pt(250));
    fireEvent.touchMove(li, pt(180));
    fireEvent.touchEnd(li, { touches: [], changedTouches: [{ clientX: 180, clientY: 100 }] });
    fireEvent.click(li);
    await press(li, "Stop asking");
    expect(screen.getByRole("group", { name: "Stop asking about this €5.00?" })).toBeTruthy();
    expect(await uses()).toEqual([]);
  });

  it("says why when the money was already placed elsewhere, and reads the list again", async () => {
    const failed = vi.spyOn(toast, "error");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await seed(payback("carla", "Carla", 5));
    visit();
    await press(await card(/from Carla/), /^Stop asking/);
    // Another tab was first.
    await c.rpc("dismiss_payback", { p_account: ACC, p_ref: "carla" });
    await press(screen.getByRole("group", { name: /^Stop asking/ }), "Dismiss");
    await waitFor(() => expect(screen.queryByText(/from Carla/)).toBeNull());
    expect(failed).toHaveBeenCalledWith("Couldn't dismiss this", {
      description: "Nothing is left of this payback",
    });
    vi.restoreAllMocks();
  });

  const answerUnplaced = (error: { code: string; message: string }) => {
    const rpc = c.rpc.bind(c) as unknown as (f: string, a?: unknown) => unknown;
    db.client = Object.assign(c, {
      rpc: (fn: string, args?: unknown) =>
        fn === "unplaced_paybacks" ? Promise.resolve({ data: null, error }) : rpc(fn, args),
    });
  };
  it("leaves the page as it was on a database without these functions", async () => {
    answerUnplaced({ code: "PGRST202", message: "Could not find the function" });
    await seed(row("Osteria", { personal_amount: 20, owed_by: "Ben" }), payback("ben", "Ben", 8));
    visit();
    expect(await screen.findByText("Ben", { selector: "summary span span" })).toBeTruthy();
    expect(screen.queryByText(/money to place/i)).toBeNull();
  });
  it("says so when the list can't be read, and still shows who owes you", async () => {
    answerUnplaced({ code: "500", message: "down" });
    await seed(row("Osteria", { personal_amount: 20, owed_by: "Ben" }), payback("ben", "Ben", 8));
    visit();
    expect(await screen.findByText("Ben", { selector: "summary span span" })).toBeTruthy();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your money to place");
  });

  it("opens the payment's details, where Undo takes the whole payback back", async () => {
    await seed(row("Osteria"), payback("carla", "Carla", 5));
    visit();
    await press(await card(/from Carla/), /€5\.00 from Carla 12 Oct|^C?€5\.00 from Carla/);
    const sheet = await screen.findByRole("dialog");
    await userEvent.click(await within(sheet).findByRole("button", { name: "Undo payback" }));
    await within(sheet).findByRole("list", { name: "What changes" });
    await press(sheet, "Undo payback");
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: /^Money to place/ })).toBeNull(),
    );
  });

  it("takes the Splitwise reminder away when that payback is undone", async () => {
    await owes(splitwise("Anna", "Casa", 5));
    await seed(payback("anna", "Anna", 8));
    visit();
    await press(await card(/from Anna/), "Send €5.00 to Splitwise");
    await screen.findByRole("region", { name: "Record in Splitwise" });
    await waitFor(async () => expect(await card(/from Anna/)).toHaveTextContent("€3.00 from Anna"));
    await press(await card(/from Anna/), /^A?€3\.00 from Anna/);
    const sheet = await screen.findByRole("dialog");
    await userEvent.click(await within(sheet).findByRole("button", { name: "Undo payback" }));
    expect(await within(sheet).findByRole("list", { name: "What changes" })).toHaveTextContent(
      "If you recorded this in Splitwise, remove it there too.",
    );
    await press(sheet, "Undo payback");
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Record in Splitwise" })).toBeNull(),
    );
    // The app forgets a finished undo after some minutes: the reminder must not come back then.
    act(() => queries.getMutationCache().clear());
    expect(screen.queryByRole("region", { name: "Record in Splitwise" })).toBeNull();
    comeBack();
    await screen.findByRole("heading", { name: /^Split bills/ });
    expect(screen.queryByRole("region", { name: "Record in Splitwise" })).toBeNull();
  });

  it("keeps the Splitwise reminder when you look at another page and come back", async () => {
    await owes(splitwise("Anna", "Casa", 5));
    await seed(payback("anna", "Anna", 5));
    visit();
    await press(await card(/from Anna/), "Send €5.00 to Splitwise");
    await screen.findByRole("region", { name: "Record in Splitwise" });
    comeBack();
    const reminder = await screen.findByRole("region", { name: "Record in Splitwise" });
    expect(reminder).toHaveTextContent("Anna paid you €5.00 in Casa");
    await press(reminder, "Done");
    comeBack();
    await screen.findByRole("heading", { name: /^Split bills/ });
    expect(screen.queryByRole("region", { name: "Record in Splitwise" })).toBeNull();
  });

  it("shows for a part in another currency exactly what is saved", async () => {
    await c.from("fx_rates").delete().eq("currency", "HUF");
    await c
      .from("fx_rates")
      .insert([{ currency: "HUF", date: "2026-10-01", rate_to_eur: 0.002534 }] as never);
    await seed(row("Etterem", { amount: 1000, currency: "HUF" }), payback("carla", "Carla", 2));
    visit();
    const sheet = await choose(/from Carla/, "Choose a payment");
    await press(await within(sheet).findByRole("list", { name: "Payments" }), /^Etterem/);
    const amount = within(sheet).getByRole("textbox", { name: /^Amount/ });
    await userEvent.clear(amount);
    await userEvent.type(amount, "1");
    // 1 / 0.002534 = 394.63. Forints show without decimals.
    expect(sheet).toHaveTextContent(/from HUF\s1,000 to HUF\s605\./);
    await press(sheet, "Put €1.00 here");
    await waitFor(async () =>
      expect(await bill("Etterem")).toMatchObject({ personal_amount: 605.37 }),
    );
  });

  it("never says someone owes nothing when only the exchange rate is missing", async () => {
    await c.from("fx_rates").delete().eq("currency", "USD");
    await seed(
      row("Diner", { currency: "USD", personal_amount: 20, owed_by: "Ben" }),
      payback("ben", "Ben", 8),
    );
    visit();
    const ben = await card(/from Ben/);
    expect(ben).toHaveTextContent("Ben owes US$20.00 on Diner, but there is no exchange rate");
    expect(ben).not.toHaveTextContent("owes you nothing");
    const sheet = await choose(/from Ben/, "Choose a payment");
    await press(await within(sheet).findByRole("list", { name: "Payments" }), /^Diner/);
    expect(sheet).toHaveTextContent("There is no exchange rate for the day this money came");
    expect(within(sheet).getByRole("button", { name: "Put it here" })).toBeDisabled();
  });

  it("says when a part of a debt is paid, and asks again about an unclear number", async () => {
    await seed(row("Osteria", { personal_amount: 20, owed_by: "Ben" }), payback("ben", "Ben", 8));
    visit();
    const sheet = await choose(/from Ben/, "Change");
    await press(await within(sheet).findByRole("list", { name: "Payments" }), /^Osteria/);
    expect(sheet).toHaveTextContent("€8.00 pays part of the €20.00 Ben owes here.");
    const amount = within(sheet).getByRole("textbox", { name: /^Amount/ });
    await userEvent.clear(amount);
    await userEvent.type(amount, "1,250");
    expect(within(sheet).getByRole("button", { name: /^Put/ })).toBeDisabled();
    expect(sheet).toHaveTextContent('"1,250" could mean 1250 or 1.25');
  });

  it("says so when you have no payment to put it on", async () => {
    await seed(payback("carla", "Carla", 5));
    visit();
    const sheet = await choose(/from Carla/, "Choose a payment");
    expect(await within(sheet).findByText("You have no payment this can go on.")).toBeTruthy();
  });

  it("offers to try again when your payments can't be read", async () => {
    await seed(row("Cinema"), payback("carla", "Carla", 5));
    visit();
    await card(/from Carla/);
    const read = vi.spyOn(c, "from").mockImplementation(() => {
      throw new Error("down");
    });
    const sheet = await choose(/from Carla/, "Choose a payment");
    expect(await within(sheet).findByText("Couldn't load your payments.")).toBeTruthy();
    read.mockRestore();
    await press(sheet, "Try again");
    expect(await within(sheet).findByRole("button", { name: /^Cinema/ })).toBeTruthy();
  });

  it("says why when the money can't be placed, and keeps the card", async () => {
    const failed = vi.spyOn(toast, "error");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await seed(row("Osteria", { personal_amount: 20, owed_by: "Ben" }), payback("ben", "Ben", 8));
    visit();
    const ben = await card(/from Ben/);
    // Since the page was read, the payment turned out to be a transfer.
    await c.from("transactions").update({ flow_type: "transfer" }).eq("entry_reference", "Osteria");
    await press(ben, "Put €8.00 on Osteria");
    await waitFor(() =>
      expect(failed).toHaveBeenCalledWith("Couldn't place this money", {
        description: "This payment cannot take money from a payback",
      }),
    );
    expect(await card(/from Ben/)).toHaveTextContent("€8.00 from Ben");
    expect(await uses()).toEqual([]);
    vi.restoreAllMocks();
  });
});
