import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PHONE_BAR_ACTION_ID } from "@/components/phone-bar-action";
import { AddHoldingSheet } from "./add-holding-sheet";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: vi.fn() } } }));

const perf = { isPending: false, error: null, tradesByKey: new Map() } as never;

function renderWithBar(p = perf) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <div id={PHONE_BAR_ACTION_ID} data-testid="bar" />
      <AddHoldingSheet kind="stock" perf={p} />
    </QueryClientProvider>,
  );
}

// Portfolio audit P3: the page's main action sits in the phone top bar, as on iOS.
// fails_when=the "+" is not in the top bar or doesn't open the add and import sheet
describe("AddHoldingSheet", () => {
  it("puts a + in the top bar that opens adding and importing in one sheet", async () => {
    renderWithBar();
    const plus = await within(screen.getByTestId("bar")).findByRole("button", {
      name: "Add an investment",
    });
    await userEvent.click(plus);
    const sheet = await screen.findByRole("dialog", { name: "Add an investment" });
    expect(within(sheet).getByPlaceholderText("Name, ticker or ISIN")).toBeInTheDocument();
    expect(
      within(sheet).getByRole("button", { name: /Import trades from CSV/ }),
    ).toBeInTheDocument();
  });

  it("leaves the import out until returns have loaded", async () => {
    renderWithBar({ ...(perf as object), isPending: true } as never);
    await userEvent.click(
      await within(screen.getByTestId("bar")).findByRole("button", { name: "Add an investment" }),
    );
    const sheet = await screen.findByRole("dialog", { name: "Add an investment" });
    expect(within(sheet).queryByRole("button", { name: /Import trades/ })).toBeNull();
  });

  // Crypto audit C8: desktop had a bare import link and an accordion at the page's foot.
  // fails_when=desktop has no Add button beside the title, or it opens something else
  it("on desktop, an Add button where it sits opens the same sheet", async () => {
    renderWithBar();
    const bar = screen.getByTestId("bar");
    const add = screen
      .getAllByRole("button", { name: /Add an investment/ })
      .find((b) => !bar.contains(b));
    expect(add).toBeDefined();
    await userEvent.click(add!);
    const sheet = await screen.findByRole("dialog", { name: "Add an investment" });
    expect(within(sheet).getByPlaceholderText("Name, ticker or ISIN")).toBeInTheDocument();
  });
});
