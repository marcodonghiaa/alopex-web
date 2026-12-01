import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PHONE_BAR_ACTION_ID } from "@/components/phone-bar-action";
import { Plus } from "lucide-react";
import { ActionMenu, AddMenu } from "./add-menu";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    hash,
    children,
    ...rest
  }: {
    to: string;
    hash?: string;
    children: React.ReactNode;
  }) => (
    <a href={hash ? `${to}#${hash}` : to} {...rest}>
      {children}
    </a>
  ),
}));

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

// Net Worth audit N5: Net Worth's "+" opens the same kind of sheet, with rows that lead to a page.
// fails_when=a link row doesn't lead where it says, or the desktop page has no way to the menu
describe("ActionMenu", () => {
  it("puts link rows in the sheet and offers the same menu from a desktop button", async () => {
    render(
      <>
        <div id={PHONE_BAR_ACTION_ID} data-testid="bar" />
        <ActionMenu
          label="Add to net worth"
          title="Add"
          desktop="Add"
          rows={[
            {
              label: "Import past months",
              hint: "h",
              icon: Plus,
              to: "/settings/import",
              hash: "net-worth",
            },
          ]}
        />
      </>,
    );
    expect(
      within(screen.getByTestId("bar")).getByRole("button", { name: "Add to net worth" }),
    ).toBeInTheDocument();
    const desktop = screen
      .getAllByRole("button", { name: "Add" })
      .find((b) => b.className.includes("max-md:hidden"));
    await userEvent.click(desktop!);
    const sheet = await screen.findByRole("dialog", { name: "Add" });
    const row = within(sheet).getByRole("link", { name: /Import past months/ });
    expect(row.getAttribute("href")).toBe("/settings/import#net-worth");
    await userEvent.click(row);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add" })).toBeNull());
  });

  // polish P2-6: the desktop menu slides in from the side. fails_when=wide screens get the phone sheet
  it("opens as a side sheet on a wide screen", async () => {
    const saved = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("min-width"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    try {
      render(
        <ActionMenu
          label="Add to net worth"
          title="Add"
          desktop="Add"
          rows={[{ label: "Import", hint: "h", icon: Plus, to: "/settings/import" }]}
        />,
      );
      await userEvent.click(screen.getByRole("button", { name: "Add" }));
      expect((await screen.findByRole("dialog", { name: "Add" })).className).toContain("right-0");
    } finally {
      window.matchMedia = saved;
    }
  });
});
