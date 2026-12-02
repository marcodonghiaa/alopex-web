import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let accountsResult: { data: unknown; error: unknown } = { data: [], error: null };
let aiCounts: { ai: number; none: number } | null = null;
let support: "ok" | "install" | "unsupported" = "unsupported";
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => {
      let filter = "";
      const q: Record<string, unknown> = {
        select: () => q,
        order: () => q,
        gte: () => q,
        lt: () => q,
        eq: () => ((filter = "ai"), q),
        is: (col: string) => (col === "category" && (filter = "none"), q),
      };
      q["then"] = (resolve: (v: unknown) => void) => {
        if (table === "v_bank_accounts_latest") return resolve(accountsResult);
        if (table === "transactions" && aiCounts) {
          return resolve({ count: filter === "ai" ? aiCounts.ai : aiCounts.none, error: null });
        }
        return resolve({ data: null, count: null, error: {} });
      };
      return q;
    },
  },
}));
vi.mock("@/components/push-subscribe", () => ({
  pushSupport: () => support,
  PushSubscribeButton: () => <button type="button">Enable purchase check-ins</button>,
}));
vi.mock("@/lib/demo/mode", () => ({ isDemoMode: () => false }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

import { GetTheAppSection, HealthSection, NotificationsSection } from "./health-section";

const renderWith = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>,
  );

const staleAccount = {
  uid: "a1",
  label: "Main",
  currency: "EUR",
  bank_name: "Revolut",
  consent_valid_until: "2999-01-01T00:00:00Z",
  snapshot_date: "2000-01-01",
};

describe("HealthSection", () => {
  beforeEach(() => {
    accountsResult = { data: [], error: null };
    support = "unsupported";
    aiCounts = null;
  });
  afterEach(() => vi.unstubAllEnvs());

  // protects=a skipped Gemini key is visible in the app; fails_when=the row or its link is lost
  it("says AI categories are stuck and links to the project's secrets", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://abcdefghijklmnopqrst.supabase.co");
    aiCounts = { ai: 0, none: 7 };
    renderWith(<HealthSection />);
    expect(await screen.findByText("AI categories")).toBeInTheDocument();
    expect(screen.getByText(/7 transactions still have no category/)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /Open Supabase secrets/ });
    expect(link).toHaveAttribute(
      "href",
      "https://supabase.com/dashboard/project/abcdefghijklmnopqrst/functions/secrets",
    );
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("shows AI categories as healthy once Gemini sorted something", async () => {
    aiCounts = { ai: 3, none: 0 };
    renderWith(<HealthSection />);
    expect(
      await screen.findByText("Gemini sorted 3 transactions in the last 30 days."),
    ).toBeInTheDocument();
    // iOS view board: a healthy check is green, not grey.
    expect(screen.getByRole("img", { name: "Healthy" })).toHaveClass("bg-positive");
  });

  // iOS view board: a visible title, and only the count under it (no "can fail" preamble).
  it("titles the section like the rest of the app and states only the count", async () => {
    accountsResult = { data: [staleAccount], error: null };
    renderWith(<HealthSection />);
    expect(await screen.findByText("1 needs attention.")).toBeInTheDocument();
    expect(screen.queryByText(/can fail/)).toBeNull();
    // Regression: #health scrolled its title under the phone's sticky top bar.
    expect(screen.getByRole("region", { name: "Health" })).toHaveClass("scroll-mt-20");
    expect(screen.getByRole("heading", { level: 2 })).toHaveClass(
      "font-semibold",
      "text-foreground",
    );
  });

  // protects=Health output is unchanged by the move; fails_when=sync rows or the count are lost
  it("lists a stale sync as needing attention", async () => {
    accountsResult = { data: [staleAccount], error: null };
    renderWith(<HealthSection />);
    // Inside the bank's group the row drops the bank name it already sits under.
    expect(await screen.findByText("EUR sync")).toBeInTheDocument();
    expect(screen.getByText("1 needs attention.")).toBeInTheDocument();
  });

  // protects=linked accounts fold under their bank (whiteboard: the list was too long);
  // fails_when=rows render flat again, or a bank that needs a look starts closed
  it("groups a bank's checks under one row, open only when something needs attention", async () => {
    const ok = { ...staleAccount, snapshot_date: new Date().toISOString().slice(0, 10) };
    accountsResult = {
      data: [
        { ...ok, uid: "r1" },
        { ...ok, uid: "r2", currency: "USD" },
        { ...staleAccount, uid: "f1", bank_name: "Fineco" },
      ],
      error: null,
    };
    const { container } = renderWith(<HealthSection />);
    expect(await screen.findByText("Revolut")).toBeInTheDocument();
    expect(screen.getByText("2 accounts · all fine")).toBeInTheDocument();
    expect(screen.getByText("1 account · 1 needs attention")).toBeInTheDocument();
    const [fineco, revolut] = [...container.querySelectorAll("details")];
    // Worst bank first.
    expect(fineco).toHaveTextContent("Fineco");
    expect(fineco).toHaveAttribute("open");
    expect(revolut).not.toHaveAttribute("open");
    // polish-4 V8: rows inside a bank read as its children: 14px regular under the 15px bank name.
    expect(screen.getByText("Revolut")).toHaveClass("font-medium");
    expect(screen.getByText("USD sync")).toHaveClass("text-sm", "font-normal");
    // polish-4 A4: the chevron holds still under reduced motion.
    expect(fineco!.querySelector("summary svg")).toHaveClass("motion-reduce:transition-none");
    // Settings regroup M4: a disclosure, not a drill-in: a down chevron that flips when open.
    for (const details of [fineco!, revolut!]) {
      const chevron = details.querySelector("summary svg")!;
      expect(chevron).toHaveClass("lucide-chevron-down", "group-open:rotate-180");
      expect(chevron).not.toHaveClass("lucide-chevron-right");
    }
    // Press feedback runs to the list's edge (the list has px-5).
    expect(fineco!.querySelector("summary")).toHaveClass(
      "-mx-5",
      "px-5",
      "active:bg-accent",
      "hover:bg-accent",
    );
  });

  // Settings regroup M4: the count is a muted footnote under the list, in both forms.
  it("says all connections are fine under the list when nothing needs attention", async () => {
    accountsResult = {
      data: [{ ...staleAccount, snapshot_date: new Date().toISOString().slice(0, 10) }],
      error: null,
    };
    renderWith(<HealthSection />);
    const note = await screen.findByText("All connections fine.");
    expect(note).toHaveClass("text-xs", "text-muted-foreground");
    expect(screen.queryByText(/need(s)? attention\./)).toBeNull();
  });

  it("counts several checks in the footnote", async () => {
    accountsResult = {
      data: [staleAccount, { ...staleAccount, uid: "a2", currency: "USD" }],
      error: null,
    };
    renderWith(<HealthSection />);
    expect(await screen.findByText("2 need attention.")).toHaveClass("text-muted-foreground");
    expect(screen.getByRole("region", { name: "Health" })).toHaveAttribute("id", "health");
  });

  // polish-5 audit #9B: the plural form of the group's count.
  it("counts several checks that need attention in one bank", async () => {
    accountsResult = {
      data: [staleAccount, { ...staleAccount, uid: "a2", currency: "USD" }],
      error: null,
    };
    renderWith(<HealthSection />);
    expect(await screen.findByText("2 accounts · 2 need attention")).toBeInTheDocument();
  });

  it("keeps the push row out of Health", async () => {
    support = "install";
    renderWith(<HealthSection />);
    expect(await screen.findByText(/Nothing to check yet/)).toBeInTheDocument();
    expect(screen.queryByText("Push notifications")).not.toBeInTheDocument();
    // Nothing checked is not "all fine".
    expect(screen.queryByText("All connections fine.")).toBeNull();
  });

  it("shows why the accounts failed to load", async () => {
    accountsResult = { data: null, error: new Error("boom") };
    renderWith(<HealthSection />);
    expect(await screen.findByRole("alert")).toHaveTextContent("boom");
  });
});

describe("NotificationsSection", () => {
  beforeEach(() => {
    accountsResult = { data: [], error: null };
  });

  it("renders nothing where push can't work", () => {
    support = "unsupported";
    const { container } = renderWith(<NotificationsSection />);
    expect(container).toBeEmptyDOMElement();
  });

  // protects=the install hint reaches users in a plain browser tab, with no enable button
  it("shows the install hint in a plain browser tab", async () => {
    support = "install";
    renderWith(<NotificationsSection />);
    expect(await screen.findByText(/Add to Home Screen/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("offers the enable button once installed and not subscribed", async () => {
    support = "ok";
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { getRegistration: async () => undefined },
    });
    renderWith(<NotificationsSection />);
    expect(
      await screen.findByRole("button", { name: /Enable purchase check-ins/ }),
    ).toBeInTheDocument();
  });
});

// protects=desktop shows the way to the phone app instead of the push row (whiteboard note)
describe("GetTheAppSection", () => {
  it("names this dashboard's address and is desktop-only", () => {
    renderWith(<GetTheAppSection origin="https://app.example.org" />);
    expect(screen.getByText("app.example.org")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Get the phone app" })).toHaveClass(
      "hidden",
      "md:block",
    );
  });
});

// protects=Notifications stay off desktop; fails_when=md:hidden is dropped
it("NotificationsSection is phone-only", async () => {
  support = "install";
  renderWith(<NotificationsSection />);
  const region = await screen.findByRole("region", { name: "Notifications" });
  expect(region).toHaveClass("scroll-mt-20", "md:hidden");
  expect(region).toHaveAttribute("id", "notifications");
});
