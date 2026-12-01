import { isDemoMode } from "@/lib/demo/mode";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Bell, BellOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";

// Each copy's own VAPID public key, made by npx create-alopex. No fallback: a subscription made
// with another deployment's key can only be pushed to by that deployment, never by this backend.
const vapidPublicKey = (): string | undefined =>
  import.meta.env["VITE_VAPID_PUBLIC_KEY"] || undefined;

function isStandalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    // iOS Safari's own flag, not in the standard lib.dom types
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

/**
 * Whether push can work here: "ok", "install" (regular browser tab: needs the home-screen app),
 * "no-key" (this copy was built without VITE_VAPID_PUBLIC_KEY), or "unsupported" (demo, or
 * installed without serviceWorker/PushManager). Client-only.
 */
export function pushSupport(): "ok" | "install" | "no-key" | "unsupported" {
  // No push registration in the demo: it would talk to the browser vendor's push service.
  if (typeof window === "undefined" || isDemoMode()) return "unsupported";
  if (!vapidPublicKey()) return "no-key";
  if (!isStandalone()) return "install";
  return "serviceWorker" in navigator && "PushManager" in window ? "ok" : "unsupported";
}

function urlBase64ToUint8Array(base64: string) {
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
  const raw = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

/** True when the browser's subscription was made with another VAPID key; unknown (null) is kept. */
function madeWithOtherKey(sub: PushSubscription): boolean {
  const key = sub.options?.applicationServerKey;
  return (
    !!key && new Uint8Array(key).join() !== urlBase64ToUint8Array(vapidPublicKey() ?? "").join()
  );
}

/**
 * Subscribes this browser with this copy's key and saves it for the signed-in user. A
 * subscription made with an older VAPID key makes subscribe() throw, so it goes first, with its
 * row (H233: no push can ever reach it, and the backend keeps rows the push service refuses with
 * 403). Needs notification permission already granted.
 */
async function subscribeAndClaim(registration: ServiceWorkerRegistration) {
  const old = await registration.pushManager.getSubscription();
  if (old && madeWithOtherKey(old)) {
    await supabase.from("push_subscriptions").delete().eq("endpoint", old.endpoint);
    await old.unsubscribe();
  }
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(vapidPublicKey() ?? ""),
  });
  // H018: the endpoint is unique per browser, so a plain insert failed when another
  // account had subscribed here first. The RPC moves the endpoint to this user.
  const json = subscription.toJSON();
  // A subscription always has these; a missing one is refused by the function.
  const { error } = await supabase.rpc("claim_push_subscription", {
    p_endpoint: json.endpoint as string,
    p_p256dh: json.keys?.["p256dh"] as string,
    p_auth: json.keys?.["auth"] as string,
  });
  if (error) throw error;
}

/**
 * Sign-out (H018): drop this browser's subscription so the next account to sign in here
 * doesn't get the previous one's alerts. Runs while still signed in (RLS). Never throws.
 */
export async function forgetThisBrowserPush() {
  // The demo's fake client can't remove the real row, so it must not unsubscribe either.
  if (isDemoMode() || typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  const cleanup = async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    const { error } = await supabase
      .from("push_subscriptions")
      .delete()
      .eq("endpoint", sub.endpoint);
    // Row still there: keep the browser subscribed so the row stays deliverable.
    if (error) throw error;
    await sub.unsubscribe();
  };
  try {
    // A stalled network must not keep the user stuck on "Signing out".
    await Promise.race([cleanup(), new Promise((r) => setTimeout(r, 3000))]);
  } catch (err) {
    console.error("Push cleanup on sign-out failed:", err);
  }
}

// Only renders once installed to the home screen and notifications are supported --
// iOS Safari silently refuses permission requests from a regular browser tab.
export function PushSubscribeButton({ onSubscribed }: { onSubscribed?: () => void } = {}) {
  const [supported, setSupported] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission>("default");
  // Tracks an actual saved subscription, not just OS-level permission -- granting
  // permission can still be followed by a failed subscribe/insert, and permission
  // alone would then wrongly keep showing "enabled" with no way to retry.
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const ok = pushSupport() === "ok";
    setSupported(ok);
    if ("Notification" in window) setPermission(Notification.permission);
    if (!ok) return;
    navigator.serviceWorker.getRegistration().then(async (reg) => {
      const existing = await reg?.pushManager.getSubscription();
      if (!reg || !existing) return;
      // H233: the server's keys changed since this browser subscribed, so nothing reaches it.
      // Renew it quietly when notifications are already allowed; otherwise offer the button.
      if (madeWithOtherKey(existing)) {
        if (Notification.permission !== "granted") return;
        try {
          // subscribe() needs an active worker; the registration alone may not have one yet.
          await subscribeAndClaim(await navigator.serviceWorker.ready);
          setSubscribed(true);
        } catch (err) {
          console.error("Push renewal after a key change failed:", err);
        }
        return;
      }
      // A subscribed browser doesn't prove the DB row exists -- the insert
      // in subscribe() can fail after pushManager.subscribe() succeeds.
      const { data: userData } = await supabase.auth.getUser();
      if (!userData.user) return;
      const { data } = await supabase
        .from("push_subscriptions")
        .select("id")
        .eq("user_id", userData.user.id)
        .eq("endpoint", existing.endpoint)
        .maybeSingle();
      if (data) setSubscribed(true);
    });
  }, []);

  if (!supported) return null;

  async function subscribe() {
    setBusy(true);
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result !== "granted") {
        toast.error("Notification permission denied");
        return;
      }

      await navigator.serviceWorker.register("/sw.js");
      // register() can resolve before the worker is actually active -- pushManager.subscribe
      // needs an active worker, so wait for the ready promise rather than the raw registration.
      const registration = await navigator.serviceWorker.ready;
      await subscribeAndClaim(registration);

      setSubscribed(true);
      onSubscribed?.();
      toast.success("Purchase check-ins enabled");
    } catch (err) {
      // DOMException (what pushManager.subscribe/register actually throw) is not
      // `instanceof Error`, so that check alone was swallowing the real reason.
      console.error("Push subscribe failed:", err);
      const name = err && typeof err === "object" && "name" in err ? String(err.name) : null;
      const message =
        err instanceof Error
          ? err.message
          : err && typeof err === "object" && "message" in err
            ? String((err as { message: unknown }).message)
            : "Couldn't enable check-ins";
      toast.error(name ? `${name}: ${message}` : message);
    } finally {
      setBusy(false);
    }
  }

  if (subscribed) {
    return (
      <div className="flex min-h-11 items-center gap-3 rounded-sm px-3 py-2 text-sm font-medium text-muted-foreground">
        <Bell className="size-4" />
        Check-ins enabled
      </div>
    );
  }

  return (
    <Button
      variant="ghost"
      onClick={subscribe}
      disabled={busy}
      className="w-full justify-start gap-3 px-3 py-2"
    >
      {permission === "denied" ? <BellOff className="size-4" /> : <Bell className="size-4" />}
      {permission === "denied"
        ? "Notifications blocked"
        : busy
          ? "Enabling…"
          : "Enable purchase check-ins"}
    </Button>
  );
}
