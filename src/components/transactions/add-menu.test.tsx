import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PHONE_BAR_ACTION_ID } from "@/components/phone-bar-action";
import { AddMenu } from "./add-menu";

// Activity audit A1: Import and "+" took a header row on the phone; "+" now sits in the top bar
// and its sheet holds both ways in.
// fails_when=the "+" is not in the top bar, or a pick doesn't open its own dialog
describe("AddMenu", () => {
  const renderWithBar = (onAdd = vi.fn(), onImport = vi.fn()) =>
    render(
      <>
        <div id={PHONE_BAR_ACTION_ID} data-testid="bar" />
        <AddMenu onAdd={onAdd} onImport={onImport} />
      </>,
    );

  it("puts a + in the top bar that offers adding and importing", async () => {
    renderWithBar();
    await userEvent.click(
      await within(screen.getByTestId("bar")).findByRole("button", { name: "Add or import" }),
    );
    const sheet = await screen.findByRole("dialog", { name: "Add" });
    expect(within(sheet).getByRole("button", { name: /Add a transaction/ })).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: /Import a statement/ })).toBeInTheDocument();
  });

  it.each([
    ["Add a transaction", "add"],
    ["Import a statement", "import"],
  ] as const)("closes the sheet, then opens %s", async (label, which) => {
    const onAdd = vi.fn();
    const onImport = vi.fn();
    renderWithBar(onAdd, onImport);
    await userEvent.click(
      await within(screen.getByTestId("bar")).findByRole("button", { name: "Add or import" }),
    );
    await userEvent.click(await screen.findByRole("button", { name: new RegExp(label) }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add" })).toBeNull());
    await waitFor(() => expect(which === "add" ? onAdd : onImport).toHaveBeenCalledTimes(1));
    expect(which === "add" ? onImport : onAdd).not.toHaveBeenCalled();
  });
});
