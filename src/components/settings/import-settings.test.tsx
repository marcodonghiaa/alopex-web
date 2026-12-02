import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/integrations/supabase/client", async () => {
  const { createFakeClient } = await import("@/lib/demo/fake-client");
  return { supabase: createFakeClient(new Date("2026-11-08T12:00:00Z")) };
});
const hash = vi.hoisted(() => ({ current: "" }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
  useRouterState: ({ select }: { select: (s: { location: { hash: string } }) => string }) =>
    select({ location: { hash: hash.current } }),
}));

import { ImportSettingsPage } from "./settings-page";
import { IMPORT_HISTORY_KEY } from "@/components/import/import-wizard";

const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ImportSettingsPage />
    </QueryClientProvider>,
  );

// Settings regroup M10: one iOS list of sources; each opens its import or the page that has it.
describe("Settings › Import", () => {
  // protects=a bank statement PDF can be imported here; fails_when=the page offers only the CSV
  // history wizard
  it("opens the statement import from its row, which takes CSV and PDF", () => {
    hash.current = "";
    renderPage();
    expect(screen.queryByLabelText("Statement file")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Bank statement" }));
    const input = screen.getByLabelText("Statement file") as HTMLInputElement;
    expect(input.accept).toContain(".pdf");
    expect(input.accept).toContain(".csv");
  });

  it("lists the sources as one group, history closed until asked for", () => {
    hash.current = "";
    renderPage();
    const region = screen.getByRole("region", { name: "Import from" });
    expect(region).toHaveAttribute("id", "import-sources");
    expect(screen.queryByRole("dialog")).toBeNull();
    // The statement dialog's own trigger stays hidden: the row opens it.
    expect(screen.getByRole("button", { name: "Import statement" })).toHaveClass("hidden");
    expect(screen.getByText(/Trades import from the \+ on Portfolio and Crypto/)).toHaveClass(
      "text-muted-foreground",
    );
  });

  it("opens the history import on net worth from its row", () => {
    hash.current = "";
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Net worth history" }));
    expect(screen.getByRole("dialog", { name: "Import history" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Net worth by month" })).toBeChecked();
  });

  it("opens the history import on spending from its row", () => {
    hash.current = "";
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Spending history" }));
    expect(screen.getByRole("radio", { name: "Spending by month" })).toBeChecked();
  });

  // protects=Spending's "Import past months" link lands on spending; fails_when=it opens on net worth
  it("opens on spending when linked with #spending", () => {
    hash.current = "spending";
    renderPage();
    expect(screen.getByRole("dialog", { name: "Import history" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Spending by month" })).toBeChecked();
  });

  // protects=Net worth's "Import past months" link (#net-worth) lands on the history import
  it("opens on net worth when linked with #net-worth", () => {
    hash.current = "net-worth";
    renderPage();
    expect(screen.getByRole("radio", { name: "Net worth by month" })).toBeChecked();
  });

  it("points to the trades imports and Splitwise", () => {
    hash.current = "";
    renderPage();
    expect(screen.getByRole("link", { name: "Stock trades" })).toHaveAttribute(
      "href",
      "/portfolio",
    );
    expect(screen.getByRole("link", { name: "Crypto trades" })).toHaveAttribute("href", "/crypto");
    expect(screen.getByRole("link", { name: "Splitwise" })).toHaveAttribute("href", "/splitwise");
  });
});

// polish F1: closing the history sheet mid-import unmounted the wizard; reopening could start a
// second import of the same months. fails_when=the sheet closes while an import or undo runs
describe("Import history sheet while importing", () => {
  const open = (client: QueryClient) => {
    hash.current = "";
    render(
      <QueryClientProvider client={client}>
        <ImportSettingsPage />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Net worth history" }));
  };

  it("stays open while an import runs", async () => {
    const client = new QueryClient();
    open(client);
    await act(async () => {
      void client
        .getMutationCache()
        .build(client, { mutationKey: IMPORT_HISTORY_KEY, mutationFn: () => new Promise(() => {}) })
        .execute(undefined)
        .catch(() => {});
    });
    expect(client.isMutating({ mutationKey: IMPORT_HISTORY_KEY })).toBe(1);
    // useIsMutating hears of it on the next tick, as in the app.
    await act(() => new Promise((r) => setTimeout(r, 10)));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Import history" })).toBeInTheDocument();
    // Its X says so instead of doing nothing (polish re-audit).
    expect(screen.getByRole("button", { name: "Close" })).toHaveAttribute("aria-disabled", "true");
  });

  it("closes when nothing runs", () => {
    open(new QueryClient());
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Import history" })).toBeNull();
  });
});
