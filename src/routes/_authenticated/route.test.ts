import { describe, it, expect, vi, beforeEach } from "vitest";

const { getSession, getUser, aal } = vi.hoisted(() => ({
  getSession: vi.fn(),
  getUser: vi.fn(),
  aal: vi.fn(),
}));
const recovery = vi.hoisted(() => ({ on: false }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession, getUser, mfa: { getAuthenticatorAssuranceLevel: aal } } },
  loadDemoClient: async () => {},
  recoverySignIn: async () => recovery.on,
}));
const demo = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/demo/mode", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/demo/mode")>()),
  isDemoMode: () => demo.on,
}));

import { QueryClient } from "@tanstack/react-query";
import { Route } from "./route";
import { withSavedHash } from "@/lib/next-url";
import { DEVICE_KEY, NET_WORTH_KEY } from "@/lib/net-worth-queries";

let queryClient = new QueryClient();

const beforeLoad = (
  location: { pathname: string; searchStr: string; hash?: string } = {
    pathname: "/",
    searchStr: "",
  },
) =>
  (
    Route.options.beforeLoad as (args: {
      location: typeof location;
      context: { queryClient: QueryClient };
    }) => Promise<unknown>
  )({
    location,
    context: { queryClient },
  });

describe("authenticated layout guard", () => {
  beforeEach(() => {
    queryClient = new QueryClient();
    getSession.mockReset();
    getUser.mockReset();
    aal.mockReset().mockResolvedValue({
      data: { currentLevel: "aal1", nextLevel: "aal1" },
      error: null,
    });
  });

  // protects=a password alone never opens the dashboard of a user with an authenticator;
  // fails_when=the guard skips the assurance-level check
  it("sends a session still missing its authenticator code back to sign-in", async () => {
    getSession.mockResolvedValue({ data: { session: { user: { id: "u1" } } }, error: null });
    aal.mockResolvedValue({ data: { currentLevel: "aal1", nextLevel: "aal2" }, error: null });
    await expect(beforeLoad()).rejects.toMatchObject({ options: { to: "/auth" } });
  });

  // fails_when=the demo's fake client is asked for an assurance level it doesn't have
  it("skips the code check in the demo", async () => {
    demo.on = true;
    getSession.mockResolvedValue({ data: { session: { user: { id: "demo" } } }, error: null });
    await expect(beforeLoad()).resolves.toEqual({ user: { id: "demo" } });
    expect(aal).not.toHaveBeenCalled();
    demo.on = false;
  });

  it("lets a signed-in user through using the local session, with no server round trip", async () => {
    getSession.mockResolvedValue({ data: { session: { user: { id: "u1" } } }, error: null });
    await expect(beforeLoad()).resolves.toEqual({ user: { id: "u1" } });
    expect(getUser).not.toHaveBeenCalled();
  });

  // protects=a reopened app shows the last net worth at once; fails_when=the shell stops priming
  // the query cache from what this device saved for the signed-in user
  it("shows the net worth this device saved for the signed-in user", async () => {
    const series = {
      live: [{ snapshot_date: "2026-11-30", total_eur: 5 }],
      history: [],
      reconstructed: [],
    };
    localStorage.setItem(DEVICE_KEY, JSON.stringify({ user: "u1", at: 1, series }));
    getSession.mockResolvedValue({ data: { session: { user: { id: "u1" } } }, error: null });
    await beforeLoad();
    expect(queryClient.getQueryData(NET_WORTH_KEY)).toEqual(series);
    localStorage.removeItem(DEVICE_KEY);
  });

  // H114: a recovery link that lands on the dashboard (Supabase falls back to the Site URL) must
  // still open the new-password form, before the authenticator check (that page asks for it).
  it("sends a password-recovery sign-in to the new-password form", async () => {
    getSession.mockResolvedValue({ data: { session: { user: { id: "u1" } } }, error: null });
    aal.mockResolvedValue({ data: { currentLevel: "aal1", nextLevel: "aal2" }, error: null });
    recovery.on = true;
    try {
      await expect(beforeLoad()).rejects.toMatchObject({ options: { to: "/reset-password" } });
    } finally {
      recovery.on = false;
    }
  });

  it("sends a visitor without a session to the sign-in page", async () => {
    getSession.mockResolvedValue({ data: { session: null }, error: null });
    await expect(beforeLoad()).rejects.toMatchObject({ options: { to: "/auth" } });
  });

  it("sends the visitor to sign-in when the session lookup fails", async () => {
    getSession.mockRejectedValue(new Error("storage unavailable"));
    await expect(beforeLoad()).rejects.toMatchObject({ options: { to: "/auth" } });
  });

  it("keeps the bank redirect as next, so sign-in returns to it", async () => {
    getSession.mockResolvedValue({ data: { session: null }, error: null });
    const location = { pathname: "/accounts", searchStr: "?bank_code=x&bank_state=y" };
    await expect(beforeLoad(location)).rejects.toMatchObject({
      options: { to: "/auth", search: { next: "/accounts?bank_code=x&bank_state=y" } },
    });
  });

  // H316: the fragment waits in sessionStorage, so /auth's URL never carries the code.
  it("keeps the fragment out of next, and gives it back after sign-in", async () => {
    getSession.mockResolvedValue({ data: { session: null }, error: null });
    const location = { pathname: "/accounts", searchStr: "", hash: "bank_code=x&bank_state=y" };
    await expect(beforeLoad(location)).rejects.toMatchObject({
      options: { to: "/auth", search: { next: "/accounts" } },
    });
    expect(withSavedHash("/accounts")).toBe("/accounts#bank_code=x&bank_state=y");
  });

  it("adds no next for the home page", async () => {
    getSession.mockResolvedValue({ data: { session: null }, error: null });
    await expect(beforeLoad()).rejects.toMatchObject({ options: { to: "/auth", search: {} } });
  });
});
