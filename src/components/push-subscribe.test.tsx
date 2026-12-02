import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const rpc = vi.fn();
const eq = vi.fn();
const del = vi.fn(() => ({ eq }));
const from = vi.fn(() => ({
  delete: del,
  select: () => ({
    eq: () => ({
      eq: () => ({ maybeSingle: async () => ({ data: null as { id: string } | null }) }),
    }),
  }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (...args: unknown[]) => rpc(...args),
    from: (...args: unknown[]) => from(...(args as [])),
    auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) },
  },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const demo = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/demo/mode", () => ({ isDemoMode: () => demo.on }));

import { PushSubscribeButton, forgetThisBrowserPush, pushSupport } from "./push-subscribe";

// A real P-256 public key shape (65 bytes, base64url); the value itself doesn't matter here.
const TEST_KEY =
  "BAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

const unsubscribe = vi.fn(async () => true);
const urlKey = () =>
  Uint8Array.from(atob(TEST_KEY.replace(/-/g, "+").replace(/_/g, "/") + "="), (c) =>
    c.charCodeAt(0),
  );
let current: {
  endpoint: string;
  unsubscribe: typeof unsubscribe;
  options?: { applicationServerKey: ArrayBuffer | null };
} | null = null;
const fresh = {
  endpoint: "https://push.example/abc",
  unsubscribe,
  toJSON: () => ({ endpoint: "https://push.example/abc", keys: { p256dh: "pk", auth: "ak" } }),
};
const registration = {
  pushManager: {
    getSubscription: async () => current,
    subscribe: async () => fresh,
  },
};

beforeEach(() => {
  rpc.mockReset();
  eq.mockReset();
  eq.mockResolvedValue({ error: null });
  unsubscribe.mockClear();
  current = null;
  demo.on = false;
  vi.stubEnv("VITE_VAPID_PUBLIC_KEY", TEST_KEY);
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      register: async () => registration,
      ready: Promise.resolve(registration),
      getRegistration: async () => registration,
    },
  });
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", {
    permission: "default",
    requestPermission: async () => "granted",
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("PushSubscribeButton", () => {
  it("H018 claims this browser's endpoint for the signed-in user", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    render(<PushSubscribeButton />);
    fireEvent.click(await screen.findByRole("button"));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("claim_push_subscription", {
        p_endpoint: "https://push.example/abc",
        p_p256dh: "pk",
        p_auth: "ak",
      }),
    );
    expect(await screen.findByText("Check-ins enabled")).toBeInTheDocument();
  });

  // WEB-5: an unset key fell back to the upstream author's key, so this copy's backend could
  // never deliver. fails_when=a fallback key comes back, or the toggle shows without a key
  it("hides the toggle when this copy has no VAPID key", async () => {
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", "");
    expect(pushSupport()).toBe("no-key");
    const { container } = render(<PushSubscribeButton />);
    await new Promise((r) => setTimeout(r, 20));
    expect(container).toBeEmptyDOMElement();
  });

  it("stays off when the claim fails", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "invalid push endpoint" } });
    render(<PushSubscribeButton />);
    fireEvent.click(await screen.findByRole("button"));
    await waitFor(() => expect(rpc).toHaveBeenCalled());
    expect(screen.queryByText("Check-ins enabled")).not.toBeInTheDocument();
  });

  it("replaces a subscription made with an old VAPID key", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    current = { ...fresh, options: { applicationServerKey: new Uint8Array([1, 2, 3]).buffer } };
    render(<PushSubscribeButton />);
    fireEvent.click(await screen.findByRole("button"));
    await waitFor(() => expect(rpc).toHaveBeenCalled());
    expect(unsubscribe).toHaveBeenCalled();
  });

  // H233: after the server's VAPID keys change, this browser's subscription (old key) can never
  // get a push, but its row stayed, so the page kept saying "Check-ins enabled".
  // fails_when=an old-key subscription shows as enabled, or isn't renewed when permission allows
  it("H233 renews an old-key subscription on load when notifications are already allowed", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    vi.stubGlobal("Notification", { permission: "granted", requestPermission: vi.fn() });
    current = {
      endpoint: "https://push.example/old",
      unsubscribe,
      options: { applicationServerKey: new Uint8Array([1, 2, 3]).buffer },
    };
    render(<PushSubscribeButton />);
    expect(await screen.findByText("Check-ins enabled")).toBeInTheDocument();
    expect(eq).toHaveBeenCalledWith("endpoint", "https://push.example/old");
    expect(unsubscribe).toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("claim_push_subscription", {
      p_endpoint: "https://push.example/abc",
      p_p256dh: "pk",
      p_auth: "ak",
    });
  });

  it("H233 offers to enable again, without asking, when an old-key subscription can't be renewed silently", async () => {
    current = {
      endpoint: "https://push.example/old",
      unsubscribe,
      options: { applicationServerKey: new Uint8Array([1, 2, 3]).buffer },
    };
    render(<PushSubscribeButton />);
    expect(
      await screen.findByRole("button", { name: "Enable purchase check-ins" }),
    ).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 20));
    expect(rpc).not.toHaveBeenCalled();
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(screen.queryByText("Check-ins enabled")).not.toBeInTheDocument();
  });

  it("H233 stays off and logs when renewing on load fails", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "offline" } });
    vi.stubGlobal("Notification", { permission: "granted", requestPermission: vi.fn() });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    current = {
      endpoint: "https://push.example/old",
      unsubscribe,
      options: { applicationServerKey: new Uint8Array([1, 2, 3]).buffer },
    };
    render(<PushSubscribeButton />);
    await waitFor(() => expect(log).toHaveBeenCalled());
    expect(screen.queryByText("Check-ins enabled")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enable purchase check-ins" })).toBeInTheDocument();
    log.mockRestore();
  });

  it("H233 shows enabled for a current-key subscription whose row exists, without renewing", async () => {
    from.mockImplementationOnce(() => ({
      delete: del,
      select: () => ({
        eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: "s1" } }) }) }),
      }),
    }));
    current = {
      endpoint: "https://push.example/abc",
      unsubscribe,
      options: { applicationServerKey: urlKey().buffer },
    };
    render(<PushSubscribeButton />);
    expect(await screen.findByText("Check-ins enabled")).toBeInTheDocument();
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("keeps the subscription when the browser hides its key", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    current = { ...fresh, options: { applicationServerKey: null } };
    render(<PushSubscribeButton />);
    fireEvent.click(await screen.findByRole("button"));
    await waitFor(() => expect(rpc).toHaveBeenCalled());
    expect(unsubscribe).not.toHaveBeenCalled();
  });
});

describe("forgetThisBrowserPush", () => {
  it("H018 removes this browser's subscription on sign-out", async () => {
    current = fresh;
    await forgetThisBrowserPush();
    expect(from).toHaveBeenCalledWith("push_subscriptions");
    expect(eq).toHaveBeenCalledWith("endpoint", "https://push.example/abc");
    expect(unsubscribe).toHaveBeenCalled();
  });

  it("does nothing when this browser has no subscription", async () => {
    await forgetThisBrowserPush();
    expect(eq).not.toHaveBeenCalled();
  });

  it("keeps the browser subscribed when the row could not be removed", async () => {
    current = fresh;
    eq.mockResolvedValue({ error: { message: "offline" } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await forgetThisBrowserPush();
    expect(unsubscribe).not.toHaveBeenCalled();
  });

  it("leaves the real account's subscription alone when leaving the demo", async () => {
    current = fresh;
    demo.on = true;
    await forgetThisBrowserPush();
    expect(eq).not.toHaveBeenCalled();
    expect(unsubscribe).not.toHaveBeenCalled();
  });

  it("gives up after a few seconds so sign-out can't hang", async () => {
    vi.useFakeTimers();
    current = fresh;
    eq.mockReturnValue(new Promise(() => {}));
    const done = forgetThisBrowserPush();
    await vi.advanceTimersByTimeAsync(3000);
    await expect(done).resolves.toBeUndefined();
    vi.useRealTimers();
  });

  it("never blocks sign-out when the cleanup fails", async () => {
    current = fresh;
    eq.mockRejectedValue(new Error("offline"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(forgetThisBrowserPush()).resolves.toBeUndefined();
    log.mockRestore();
  });
});
