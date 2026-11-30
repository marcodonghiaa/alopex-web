import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DetailRow, HoldingRow } from "./holding-row";

const renderRow = () =>
  render(
    <HoldingRow
      name="World ETF"
      title="iShares Core MSCI World UCITS ETF USD (Acc)"
      amount="12 shares"
      value="€1,234.00"
      returnText="+4.00%"
    >
      <DetailRow label="Price">€102.83</DetailRow>
    </HoldingRow>,
  );

describe("HoldingRow", () => {
  it("shows name and amount, value and return, with the details closed", () => {
    renderRow();
    const row = screen.getByRole("button", { name: /World ETF/ });
    expect(row).toHaveTextContent("12 shares");
    expect(row).toHaveTextContent("€1,234.00");
    expect(row).toHaveTextContent("+4.00%");
    expect(row).toHaveAttribute("aria-haspopup", "dialog");
    expect(screen.getByTitle(/MSCI World/)).toBeInTheDocument();
    expect(screen.queryByText("Price")).not.toBeInTheDocument();
  });

  // Portfolio audit P1: a holding drills into a sheet instead of unfolding inside its group.
  // fails_when=the details open inline under the row again
  it("opens its details in a sheet titled with the full name, and closes it", async () => {
    renderRow();
    await userEvent.click(screen.getByRole("button", { name: /World ETF/ }));
    const sheet = await screen.findByRole("dialog", {
      name: "iShares Core MSCI World UCITS ETF USD (Acc)",
    });
    expect(within(sheet).getByText("Price")).toBeInTheDocument();
    expect(within(sheet).getByText("€102.83")).toBeInTheDocument();
    expect(within(sheet).getByText("€1,234.00")).toBeInTheDocument();
    // Crypto audit C2: the return shows once, on its own line, not also under the value.
    expect(within(sheet).queryByText("+4.00%")).not.toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
