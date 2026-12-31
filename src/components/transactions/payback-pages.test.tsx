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
