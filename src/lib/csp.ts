// connect-src must name the Supabase this dashboard was built for: hosted (<ref>.supabase.co),
// self-hosted on a custom domain, or local (http://127.0.0.1:54321). A fixed *.supabase.co would
// block sign-in for every self-hoster. ws(s):// is the same origin for Supabase Realtime.
// Public exchange rates for days older than the ones the sync stored, read when a wallet export
// is priced in dollars (src/lib/brokers/rates.ts). The same source the backend sync uses.
export const FX_HISTORY = "https://api.frankfurter.dev";

// Brand images Enable Banking lists for banks without a file in /public/banks: the only remote
// images the app shows (WEB-6), so they come from this one origin and path, never any https host.
export const BANK_LOGOS = "https://enablebanking.com";
export const isBankLogoUrl = (url: string | null | undefined): url is string =>
  typeof url === "string" && url.startsWith(`${BANK_LOGOS}/brands/`);

export function connectSrc(supabaseUrl: string | undefined): string {
  let url: URL;
  try {
    url = new URL(supabaseUrl ?? "");
  } catch {
    return `'self' ${FX_HISTORY}`;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return `'self' ${FX_HISTORY}`;
  const ws = url.protocol === "https:" ? "wss:" : "ws:";
  return `'self' ${url.origin} ${ws}//${url.host} ${FX_HISTORY}`;
}

// script-src: the app's own files, plus the inline scripts TanStack Start writes into each page
// (hydration data, the entry import), which carry this response's nonce (server.ts -> router.tsx).
// An injected <script> has no nonce, so it doesn't run. style-src keeps 'unsafe-inline' for
// React's style attributes. Fonts are bundled (@fontsource; Vite inlines the smallest as data:
// URIs). The only remote images are bank logos (BANK_LOGOS). form-action 'self': every form is
// handled in script; none posts elsewhere.
export function contentSecurityPolicy(supabaseUrl: string | undefined, nonce: string): string {
  return (
    `default-src 'self'; script-src 'self' 'nonce-${nonce}'; ` +
    "style-src 'self' 'unsafe-inline'; font-src 'self' data:; " +
    `img-src 'self' data: ${BANK_LOGOS}; connect-src ${connectSrc(supabaseUrl)}; ` +
    "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'"
  );
}
