import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { createIsomorphicFn, getGlobalStartContext } from "@tanstack/react-start";
import { routeTree } from "./routeTree.gen";
import { onMfaRequired, retryUnlessRefused } from "@/lib/mfa";
import { backHereSearch } from "@/lib/next-url";
import { routerViewTransition } from "@/lib/page-motion";
import { isTabPath } from "./routes/_authenticated/route";

// The CSP nonce server.ts made for this response (WEB-3). Start writes it on its inline scripts and
// in a csp-nonce meta tag, which the browser side reads by itself.
const requestNonce = createIsomorphicFn()
  .server((): string | undefined => {
    try {
      return (getGlobalStartContext() as { nonce?: string } | undefined)?.nonce;
    } catch {
      return undefined; // outside a request
    }
  })
  .client((): string | undefined => undefined);

export const getRouter = () => {
  // The database refuses a session that skipped the authenticator code: send it to the code step,
  // then back to the page it was on.
  const handleRefusal = onMfaRequired(() =>
    router.navigate({ to: "/auth", search: backHereSearch(router.state.location) }),
  );
  // Already on sign-in (a request that failed after the redirect): it is already asking.
  const onError = (error: unknown) =>
    router.state.location.pathname === "/auth" ? undefined : handleRefusal(error);
  const queryClient = new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: { queries: { retry: retryUnlessRefused } },
  });

  const nonce = requestNonce();
  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    // Start loading a page's code when a finger lands on its link, not when it lifts.
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
    // iOS slide when a phone opens a page or goes Back (none between tabs).
    defaultViewTransition: routerViewTransition(isTabPath),
    ...(nonce ? { ssr: { nonce } } : {}),
  });

  return router;
};
