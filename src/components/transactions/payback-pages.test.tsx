import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, configure, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const db = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/integrations/supabase/client", () => ({
  get supabase() {
    return db.client;
  },
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useSearch: () => ({}),
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: React.ReactNode }) => <a href="/">{children}</a>,
}));

import { createFakeClient } from "@/lib/demo/fake-client";
import { DEMO_USER_ID } from "@/lib/demo/generate";
import { formatISODate } from "@/lib/date";
import { Route as IncomeRoute } from "@/routes/_authenticated/income";
import { Route as TransactionsRoute } from "@/routes/_authenticated/transactions";

const Income = IncomeRoute.options.component as () => React.JSX.Element;
const Transactions = TransactionsRoute.options.component as () => React.JSX.Element;
vi.spyOn(IncomeRoute, "useSearch").mockReturnValue({} as never);

const today = formatISODate(new Date());
const ACC = "acc";
const credit = (ref: string, over: Record<string, unknown> = {}) => ({
  entry_reference: ref,
  account_uid: ACC,
  user_id: DEMO_USER_ID,
  amount: 20,
  currency: "EUR",
  booking_date: today,
  credit_debit_indicator: "CRDT",
  category: "Income",
  creditor_name: "Nora Verdi",
  flow_type: "income",
  payback_contact: null,
  ...over,
});

let c: ReturnType<typeof createFakeClient>;
let queries: QueryClient;
beforeEach(async () => {
  c = createFakeClient(new Date());
  db.client = c;
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // Only this test's payments: the demo's long lists make the pages slow to draw here.
  await c.from("transactions").delete().neq("entry_reference", "");
  await c.from("transactions").insert([
    credit("bill", {
      amount: 40,
      personal_amount: 20,
      owed_by: "Nora",
      credit_debit_indicator: "DBIT",
      creditor_name: "Bar",
      flow_type: "spend",
      owed_settled: false,
    }),
  ] as never);
});
/** Goes to a page, keeping what the app already loaded: as in the app, stale lists would show. */
const visit = (page: React.JSX.Element) => {
  cleanup();
  render(<QueryClientProvider client={queries}>{page}</QueryClientProvider>);
};
const press = async (name: string | RegExp) =>
  userEvent.click(await screen.findByRole("button", { name }));
const record = async () => {
  await press("This is a payback");
  await press(/^Nora/);
  await press("Save payback");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
};
const transfers = async () => {
  visit(<Transactions />);
  await press(/^Show \d+ transfer/);
  return (await screen.findByRole("heading", { name: "Transfers" })).closest("section")!;
};
const undo = async () => {
  await press("Undo payback");
  await screen.findByRole("list", { name: "What changes" });
  await press("Undo payback");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
};

// Whole pages on the demo data: slow on a busy machine, as in the transactions page tests.
vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 5_000 });

describe("A payback by hand, from page to page", () => {
  it("leaves Income, shows under Transfers with its person, and Undo brings it back", async () => {
    await c.from("transactions").insert([credit("pay")] as never);
    visit(<Income />);
    const net = async () => {
      const text = (await screen.findByText(/Net after spending/)).textContent!;
      return Number(text.replace(/[^\d.−]/g, "").replace("−", "-"));
    };
    const before = await net();
    await press("Details of Nora Verdi");
    await record();
    // The 20 received no longer counts, in the net line too.
    await waitFor(async () => expect(await net()).toBeCloseTo(before - 20, 2));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Details of Nora Verdi" })).toBeNull(),
    );

    const section = await transfers();
    const row = (await within(section).findByText("Payback from Nora")).closest("li")!;
    // Undo is the way back: counting it as income here would leave the bill paid.
    expect(within(row).queryByRole("button", { name: /Count as/ })).toBeNull();
    await userEvent.click(within(row).getByRole("button", { name: /Payback from Nora/ }));
    await undo();
    await waitFor(() => expect(screen.queryByText("Payback from Nora")).toBeNull());

    visit(<Income />);
    expect(await screen.findByRole("button", { name: "Details of Nora Verdi" })).toBeTruthy();
  });

  it("takes a payment wrongly marked as a transfer, and Undo makes it a transfer again", async () => {
    await c
      .from("transactions")
      .insert([credit("pay", { flow_type: "transfer", flow_source: "user" })] as never);
    let section = await transfers();
    await press("Details of Nora Verdi");
    await record();
    expect(await within(section).findByText("Payback from Nora")).toBeTruthy();
    await press("Details of Payback from Nora");
    await undo();
    section = (await screen.findByRole("heading", { name: "Transfers" })).closest("section")!;
    const row = (await within(section).findByText("Nora Verdi")).closest("li")!;
    expect(await within(row).findByRole("button", { name: "Count as income" })).toBeTruthy();
  });

  it("opens details for money in only", async () => {
    await c.from("transactions").insert([
      credit("out", {
        credit_debit_indicator: "DBIT",
        creditor_name: "Savings Pot",
        flow_type: "transfer",
      }),
    ] as never);
    const section = await transfers();
    const row = (await within(section).findByText("Savings Pot")).closest("li")!;
    expect(within(row).queryByRole("button", { name: /Details/ })).toBeNull();
    expect(within(row).getByRole("button", { name: "Count as spend" })).toBeTruthy();
  });
});

// fails_when=a part-paid bill still says the full amount is owed
describe("What is still owed on a split bill", () => {
  const settle = (amount: number) =>
    c.rpc("settle_share", { p_account: ACC, p_ref: "bill", p_person: "Nora", p_amount: amount });

  it("leaves out what was already paid, in the list and in the details", async () => {
    await settle(8);
    visit(<Transactions />);
    // The phone card and the table row.
    await waitFor(() => expect(screen.getAllByText(/split, owed €12\.00/)).toHaveLength(2));
    await userEvent.click(screen.getAllByText("Bar")[0]!);
    expect(await screen.findByRole("button", { name: "Split Bar" })).toHaveTextContent(
      "Owed €12.00",
    );
  });

  it("says paid back once nothing is left", async () => {
    await settle(20);
    visit(<Transactions />);
    await waitFor(() => expect(screen.getAllByText(/split, paid back/)).toHaveLength(2));
    expect(screen.queryByText(/owed/)).toBeNull();
  });

  // Linked to Splitwise: nobody is named here, and it has no amounts per person.
  const splitwiseBill = (owed_settled: boolean) =>
    c
      .from("transactions")
      .update({ owed_by: null, import_batch_id: "batch", owed_settled } as never)
      .eq("entry_reference", "bill");

  it("says paid back on a settled Splitwise bill, in the list and in the details", async () => {
    await splitwiseBill(true);
    visit(<Transactions />);
    await waitFor(() => expect(screen.getAllByText(/split, paid back/)).toHaveLength(2));
    await userEvent.click(screen.getAllByText("Bar")[0]!);
    expect(await screen.findByRole("button", { name: "Split Bar" })).toHaveTextContent("Paid back");
  });

  it("keeps saying owed on a Splitwise bill that is not settled", async () => {
    await splitwiseBill(false);
    visit(<Transactions />);
    await waitFor(() => expect(screen.getAllByText(/split, owed €20\.00/)).toHaveLength(2));
    await waitFor(() => expect(queries.isFetching()).toBe(0));
    expect(screen.queryByText(/paid back/)).toBeNull();
  });

  it("says so when the paid amounts can't be loaded, instead of a wrong amount unnoticed", async () => {
    const from = c.from.bind(c);
    c.from = ((table: string) => {
      if (table === "person_shares") throw new Error("offline");
      return (from as (t: string) => unknown)(table);
    }) as never;
    visit(<Transactions />);
    expect(await screen.findByText(/List may be incomplete: offline/)).toBeTruthy();
  });
});

// fails_when=a payback can't be found by the name it is shown with
describe("Searching for a payback", () => {
  const search = async (text: string) => {
    visit(<Transactions />);
    await userEvent.type(await screen.findByRole("searchbox"), text);
    await screen.findByText("All months");
  };
  const nothing = () => screen.queryByText(/Nothing matches/);
  beforeEach(async () => {
    await c.from("transactions").insert([
      credit("old", {
        // The bank's name is not the person's, and the month is not the one on screen.
        creditor_name: "Sent by phone",
        booking_date: "2026-03-05",
        flow_type: "transfer",
        payback_contact: "Nora",
      }),
    ] as never);
  });

  it.each(["payback", "Payback from Nora", "nora"])("finds it with “%s”", async (text) => {
    await search(text);
    expect((await screen.findAllByText(`Only transfers match “${text}”.`)).length).toBeGreaterThan(
      0,
    );
    expect(nothing()).toBeNull();
    await press("Show 1 transfer");
    expect(await screen.findByText("Payback from Nora")).toBeTruthy();
  });

  it("lists it once when the bank's name matches too", async () => {
    await c
      .from("transactions")
      .update({ creditor_name: "Nora Verdi" } as never)
      .eq("entry_reference", "old");
    await search("nora");
    await press("Show 1 transfer");
    expect(await screen.findAllByText("Payback from Nora")).toHaveLength(1);
  });

  it("keeps a payment with the same reference in another account out", async () => {
    await c.from("transactions").insert([
      credit("old", {
        account_uid: "other",
        creditor_name: "Savings Pot",
        flow_type: "transfer",
      }),
    ] as never);
    await search("payback");
    await press("Show 1 transfer");
    expect(await screen.findByText("Payback from Nora")).toBeTruthy();
    expect(screen.queryByText("Savings Pot")).toBeNull();
  });

  // fails_when=the search still reads the names from before the Undo
  it("drops a payback from the results once it is undone, and keeps the others", async () => {
    await c
      .from("transactions")
      .insert([credit("pay", { flow_type: "transfer", flow_source: "user" })] as never);
    await transfers();
    await press("Details of Nora Verdi");
    await record();
    await userEvent.type(screen.getByRole("searchbox"), "payback");
    await screen.findByRole("button", { name: "Hide 2 transfers" });
    // Newest first: the one just recorded.
    await userEvent.click(
      screen.getAllByRole("button", { name: "Details of Payback from Nora" })[0]!,
    );
    await undo();
    await screen.findByRole("button", { name: "Hide 1 transfer" });
    expect(screen.queryByText("Nora Verdi")).toBeNull();
    expect(screen.getByText("Payback from Nora")).toBeTruthy();
  });

  it("still says nothing matches when nothing does", async () => {
    await search("zzz");
    expect(
      (await screen.findAllByText("Nothing matches “zzz” in any month.")).length,
    ).toBeGreaterThan(0);
  });

  it("doesn't say nothing matches before the search has looked", async () => {
    visit(<Transactions />);
    await screen.findAllByText("Bar");
    await userEvent.type(screen.getByRole("searchbox"), "payback");
    expect(nothing()).toBeNull();
  });
});
